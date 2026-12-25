import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { and, desc, eq, gte, inArray, lte, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import { getDbContext } from "@/db";
import { accounts, attachments, messages, type AccountRow, type MessageRow } from "@/db/schema";
import { deleteMessageFts, searchMessageIdsFts, upsertMessageFts } from "@/db/search";
import { getPresetById, type AccountBadgeColorKey } from "@/lib/presets";
import { INLINE_RASTER_MIMES } from "@/lib/security/attachments";
import { getStoragePaths } from "@/lib/security/config-isolation";
import {
  buildInlineImageUrl,
  buildSandboxedEmailDocument,
  plainTextToHtml,
  sanitizeEmailHtml,
} from "@/lib/security/email-sanitizer";
import type { IcsEventSummary, ThreadParticipant, ThreadSummary } from "@/lib/v2-types";
import { buildSnippet, type EmailAddressEntry } from "./parser";
import { touchAttachmentLastAccessed } from "./storage-service";
import {
  computeDeterministicThreadId,
  normalizeThreadSubject,
  resolveThreadIdForInsert,
} from "./threading";

export interface MessageSummaryDto {
  id: string;
  accountId: string;
  accountEmail: string;
  accountDisplayName: string;
  accountProvider: string;
  accountBadgeColor: AccountBadgeColorKey;
  folderRole: string;
  remoteFolder: string;
  threadId: string | null;
  customFolder: string | null;
  hasIcs: boolean;
  threadCount?: number;
  threadUnreadCount?: number;
  subject: string;
  fromName: string;
  fromAddress: string;
  to: EmailAddressEntry[];
  snippet: string;
  isRead: boolean;
  isStarred: boolean;
  isArchived: boolean;
  hasAttachments: boolean;
  dateMs: number;
}

export interface AttachmentDto {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  contentId: string | null;
  isInline: boolean;
  isBlocked: boolean;
  blockReason: string | null;
  isCached: boolean;
}

export interface MessageDetailDto extends MessageSummaryDto {
  messageId: string | null;
  inReplyTo: string | null;
  referencesHeader: string | null;
  cc: EmailAddressEntry[];
  textBody: string;
  sanitizedHtml: string;
  sandboxedHtml: string;
  blockedRemoteCount: number;
  allowRemoteImages: boolean;
  ics: IcsEventSummary | null;
  icsAttachmentId: string | null;
  attachments: AttachmentDto[];
}

export type MessageGroupBy = "message" | "thread";

export interface ListMessagesParams {
  query?: string;
  accountId?: string;
  folder?: string; // inbox | sent | drafts | archive | trash | junk | starred | all
  unreadOnly?: boolean;
  starredOnly?: boolean;
  hasAttachments?: boolean;
  from?: string;
  dateFrom?: number;
  dateTo?: number;
  customFolder?: string;
  groupBy?: MessageGroupBy;
  limit?: number;
  offset?: number;
}

export interface FolderCountsDto {
  inboxUnread: number;
  starred: number;
  drafts: number;
  sent: number;
  archive: number;
  trash: number;
}

export interface ListMessagesResult {
  total: number;
  unreadInboxCount: number;
  folderCounts: FolderCountsDto;
  groupBy: MessageGroupBy;
  messages: MessageSummaryDto[];
  threads?: ThreadSummary[];
}

export interface ThreadDetailResult {
  thread: ThreadSummary;
  messages: MessageDetailDto[];
}

function safeParseAddresses(rawJson: string): EmailAddressEntry[] {
  try {
    const parsed = JSON.parse(rawJson);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function safeParseIcsJson(rawJson: string | null): IcsEventSummary | null {
  if (!rawJson) return null;
  try {
    const parsed = JSON.parse(rawJson) as IcsEventSummary;
    if (parsed && typeof parsed === "object" && typeof parsed.summary === "string") {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function buildSqlFilterConditions(params: ListMessagesParams): SQL[] {
  const isStarredView = params.folder === "starred" || Boolean(params.starredOnly);
  const effectiveFolder = params.folder === "starred" ? undefined : params.folder;
  const conditions: SQL[] = [];

  if (params.accountId) {
    conditions.push(eq(messages.accountId, params.accountId));
  }
  if (effectiveFolder && effectiveFolder !== "all") {
    conditions.push(eq(messages.folderRole, effectiveFolder));
  } else if (!effectiveFolder) {
    if (isStarredView) {
      conditions.push(notInArray(messages.folderRole, ["trash", "junk"]));
    } else {
      conditions.push(eq(messages.folderRole, "inbox"));
    }
  } else if (effectiveFolder === "all") {
    conditions.push(notInArray(messages.folderRole, ["trash", "junk"]));
  }
  if (params.unreadOnly) {
    conditions.push(eq(messages.isRead, false));
  }
  if (isStarredView) {
    conditions.push(eq(messages.isStarred, true));
  }
  if (params.hasAttachments) {
    conditions.push(eq(messages.hasAttachments, true));
  }
  if (params.from && params.from.trim()) {
    const escaped = params.from.trim().toLowerCase().replace(/[\\%_]/g, "\\$&");
    const likePattern = `%${escaped}%`;
    const fromCond = or(
      sql`LOWER(${messages.fromAddress}) LIKE ${likePattern} ESCAPE '\\'`,
      sql`LOWER(${messages.fromName}) LIKE ${likePattern} ESCAPE '\\'`
    );
    if (fromCond) conditions.push(fromCond);
  }
  if (typeof params.dateFrom === "number" && Number.isFinite(params.dateFrom)) {
    conditions.push(gte(messages.dateMs, params.dateFrom));
  }
  if (typeof params.dateTo === "number" && Number.isFinite(params.dateTo)) {
    conditions.push(lte(messages.dateMs, params.dateTo));
  }
  if (params.customFolder && params.customFolder.trim()) {
    conditions.push(eq(messages.customFolder, params.customFolder.trim()));
  }

  return conditions;
}

function toSummaryDto(
  row: MessageRow,
  account: AccountRow | undefined,
  extra?: {
    effectiveThreadId?: string;
    threadCount?: number;
    threadUnreadCount?: number;
    hasAttachments?: boolean;
    isStarred?: boolean;
  }
): MessageSummaryDto {
  const defaultColor = getPresetById(account?.provider ?? "custom").defaultColorKey;
  const badgeColor = (account?.badgeColor || defaultColor) as AccountBadgeColorKey;
  return {
    id: row.id,
    accountId: row.accountId,
    accountEmail: account?.email ?? "",
    accountDisplayName: account?.displayName ?? "",
    accountProvider: account?.provider ?? "custom",
    accountBadgeColor: badgeColor,
    folderRole: row.folderRole,
    remoteFolder: row.remoteFolder,
    threadId: extra?.effectiveThreadId ?? row.threadId ?? computeDeterministicThreadId(row),
    customFolder: row.customFolder ?? null,
    hasIcs: Boolean(row.icsJson),
    ...(extra?.threadCount !== undefined ? { threadCount: extra.threadCount } : {}),
    ...(extra?.threadUnreadCount !== undefined
      ? { threadUnreadCount: extra.threadUnreadCount }
      : {}),
    subject: row.subject,
    fromName: row.fromName,
    fromAddress: row.fromAddress,
    to: safeParseAddresses(row.toJson),
    snippet: row.snippet,
    isRead: row.isRead,
    isStarred: extra?.isStarred ?? row.isStarred,
    isArchived: row.isArchived,
    hasAttachments: extra?.hasAttachments ?? row.hasAttachments,
    dateMs: row.dateMs,
  };
}

function buildThreadSummary(threadId: string, threadRows: MessageRow[]): ThreadSummary {
  const chronological = threadRows
    .slice()
    .sort((a, b) => a.dateMs - b.dateMs || a.createdAt - b.createdAt);
  const earliest = chronological[0]!;
  const latest = chronological[chronological.length - 1]!;

  const participants: ThreadParticipant[] = [];
  const seenAddrs = new Set<string>();
  for (const r of chronological) {
    const addr = (r.fromAddress || "").trim();
    const key = addr.toLowerCase() || `name:${r.fromName}`;
    if (!seenAddrs.has(key) && (addr || r.fromName)) {
      seenAddrs.add(key);
      participants.push({ name: r.fromName || addr, address: addr });
    }
  }

  const normalizedSubj = normalizeThreadSubject(latest.subject);
  return {
    threadId,
    subject: normalizedSubj || latest.subject,
    messageCount: chronological.length,
    unreadCount: chronological.filter((r) => !r.isRead).length,
    hasAttachments: chronological.some((r) => r.hasAttachments),
    isStarred: chronological.some((r) => r.isStarred),
    latestDateMs: latest.dateMs,
    earliestDateMs: earliest.dateMs,
    participants,
    messageIds: chronological.map((r) => r.id),
    snippet: latest.snippet,
  };
}

export function listMessages(params: ListMessagesParams): ListMessagesResult {
  const ctx = getDbContext();
  const limit = Math.min(Math.max(params.limit ?? 50, 1), 100);
  const offset = Math.max(params.offset ?? 0, 0);
  const groupBy: MessageGroupBy = params.groupBy === "thread" ? "thread" : "message";

  const countStats = ctx.sqlite
    .prepare(
      `SELECT
        SUM(CASE WHEN folder_role = 'inbox' AND is_read = 0 THEN 1 ELSE 0 END) AS inboxUnread,
        SUM(CASE WHEN is_starred = 1 AND folder_role NOT IN ('trash', 'junk') THEN 1 ELSE 0 END) AS starred,
        SUM(CASE WHEN folder_role = 'drafts' THEN 1 ELSE 0 END) AS drafts,
        SUM(CASE WHEN folder_role = 'sent' THEN 1 ELSE 0 END) AS sent,
        SUM(CASE WHEN folder_role = 'archive' THEN 1 ELSE 0 END) AS archive,
        SUM(CASE WHEN folder_role = 'trash' THEN 1 ELSE 0 END) AS trash
       FROM messages`
    )
    .get() as Record<string, number | null> | undefined;

  const folderCounts: FolderCountsDto = {
    inboxUnread: Number(countStats?.inboxUnread ?? 0),
    starred: Number(countStats?.starred ?? 0),
    drafts: Number(countStats?.drafts ?? 0),
    sent: Number(countStats?.sent ?? 0),
    archive: Number(countStats?.archive ?? 0),
    trash: Number(countStats?.trash ?? 0),
  };

  const unreadInboxCount = folderCounts.inboxUnread;

  const accountRows = ctx.db.select().from(accounts).all();
  const accountMap = new Map(accountRows.map((a) => [a.id, a]));

  const isStarredView = params.folder === "starred" || Boolean(params.starredOnly);
  const effectiveFolder = params.folder === "starred" ? undefined : params.folder;

  let matchedRows: MessageRow[] = [];
  let flatTotal = 0;

  if (params.query && params.query.trim()) {
    const ftsLimit = groupBy === "thread" ? 500 : limit;
    const ftsOffset = groupBy === "thread" ? 0 : offset;
    const ftsResult = searchMessageIdsFts(ctx, {
      query: params.query,
      accountId: params.accountId,
      folderRole: effectiveFolder,
      unreadOnly: params.unreadOnly,
      starredOnly: isStarredView,
      hasAttachments: params.hasAttachments,
      from: params.from,
      dateFrom: params.dateFrom,
      dateTo: params.dateTo,
      customFolder: params.customFolder,
      limit: ftsLimit,
      offset: ftsOffset,
    });

    if (ftsResult.hits.length === 0) {
      return {
        total: 0,
        unreadInboxCount,
        folderCounts,
        groupBy,
        messages: [],
        ...(groupBy === "thread" ? { threads: [] } : {}),
      };
    }

    const ids = ftsResult.hits.map((h) => h.id);
    const fetched = ctx.db.select().from(messages).where(inArray(messages.id, ids)).all();
    const byId = new Map(fetched.map((m) => [m.id, m]));
    matchedRows = ids
      .map((id) => byId.get(id))
      .filter((m): m is NonNullable<typeof m> => Boolean(m));
    flatTotal = ftsResult.total;
  } else {
    const conditions = buildSqlFilterConditions(params);
    const whereExpr = conditions.length > 0 ? and(...conditions) : ne(messages.id, "");

    if (groupBy === "message") {
      const countRow = ctx.db
        .select({ cnt: sql<number>`COUNT(*)` })
        .from(messages)
        .where(whereExpr)
        .get();

      matchedRows = ctx.db
        .select()
        .from(messages)
        .where(whereExpr)
        .orderBy(desc(messages.dateMs), desc(messages.createdAt))
        .limit(limit)
        .offset(offset)
        .all();
      flatTotal = Number(countRow?.cnt ?? 0);
    } else {
      matchedRows = ctx.db
        .select()
        .from(messages)
        .where(whereExpr)
        .orderBy(desc(messages.dateMs), desc(messages.createdAt))
        .all();
      flatTotal = matchedRows.length;
    }
  }

  if (groupBy === "message") {
    return {
      total: flatTotal,
      unreadInboxCount,
      folderCounts,
      groupBy: "message",
      messages: matchedRows.map((m) => toSummaryDto(m, accountMap.get(m.accountId))),
    };
  }

  // Group matched rows by canonical threadId (smooth fallback for legacy rows with thread_id IS NULL)
  const threadBuckets = new Map<string, MessageRow[]>();
  for (const row of matchedRows) {
    const tId = computeDeterministicThreadId(row);
    const bucket = threadBuckets.get(tId);
    if (bucket) {
      bucket.push(row);
    } else {
      threadBuckets.set(tId, [row]);
    }
  }

  const allThreads: Array<{ summary: ThreadSummary; latestRow: MessageRow }> = [];
  for (const [tId, bucket] of threadBuckets.entries()) {
    const sortedDesc = bucket
      .slice()
      .sort((a, b) => b.dateMs - a.dateMs || b.createdAt - a.createdAt);
    const summary = buildThreadSummary(tId, bucket);
    allThreads.push({ summary, latestRow: sortedDesc[0]! });
  }

  allThreads.sort((a, b) => b.summary.latestDateMs - a.summary.latestDateMs);
  const paged = allThreads.slice(offset, offset + limit);

  return {
    total: allThreads.length,
    unreadInboxCount,
    folderCounts,
    groupBy: "thread",
    threads: paged.map((p) => p.summary),
    messages: paged.map((p) =>
      toSummaryDto(p.latestRow, accountMap.get(p.latestRow.accountId), {
        effectiveThreadId: p.summary.threadId,
        threadCount: p.summary.messageCount,
        threadUnreadCount: p.summary.unreadCount,
        hasAttachments: p.summary.hasAttachments,
        isStarred: p.summary.isStarred,
      })
    ),
  };
}

function buildMessageDetailFromRow(
  row: MessageRow,
  account: AccountRow | undefined,
  attRows: Array<typeof attachments.$inferSelect>,
  options: { allowRemoteImages?: boolean; theme?: unknown }
): MessageDetailDto {
  const inlineCidMap = new Map<string, string>();
  let icsAttachmentId: string | null = null;

  for (const att of attRows) {
    if (
      att.isInline &&
      !att.isBlocked &&
      att.contentId &&
      att.storageKey &&
      INLINE_RASTER_MIMES.has(att.mimeType.toLowerCase())
    ) {
      inlineCidMap.set(att.contentId, buildInlineImageUrl(row.id, att.contentId));
    }

    if (
      !icsAttachmentId &&
      !att.isBlocked &&
      att.storageKey &&
      (att.mimeType.toLowerCase() === "text/calendar" ||
        att.mimeType.toLowerCase() === "application/ics" ||
        att.filename.toLowerCase().endsWith(".ics"))
    ) {
      icsAttachmentId = att.id;
    }
  }

  const allowRemoteImages = Boolean(options.allowRemoteImages);
  const rawHtml = row.rawHtmlBody ? row.rawHtmlBody : plainTextToHtml(row.textBody);
  const sanitized = sanitizeEmailHtml(rawHtml, {
    allowRemoteImages,
    inlineCidMap,
    messageId: row.id,
  });
  const sandboxedHtml = buildSandboxedEmailDocument(sanitized.html, {
    allowRemoteImages,
    theme: options.theme,
  });

  return {
    ...toSummaryDto(row, account),
    messageId: row.messageId,
    inReplyTo: row.inReplyTo,
    referencesHeader: row.referencesHeader,
    cc: safeParseAddresses(row.ccJson),
    textBody: row.textBody,
    sanitizedHtml: sanitized.html,
    sandboxedHtml,
    blockedRemoteCount: sanitized.blockedRemoteCount,
    allowRemoteImages,
    ics: safeParseIcsJson(row.icsJson),
    icsAttachmentId,
    attachments: attRows.map((a) => ({
      id: a.id,
      filename: a.filename,
      mimeType: a.mimeType,
      size: a.size,
      contentId: a.contentId ?? null,
      isInline: a.isInline,
      isBlocked: a.isBlocked,
      blockReason: a.blockReason,
      isCached: Boolean(a.storageKey),
    })),
  };
}

export function getMessageDetail(
  messageId: string,
  options: { allowRemoteImages?: boolean; theme?: unknown } = {}
): MessageDetailDto | null {
  const ctx = getDbContext();
  const row = ctx.db.select().from(messages).where(eq(messages.id, messageId)).get();
  if (!row) return null;

  const account = ctx.db.select().from(accounts).where(eq(accounts.id, row.accountId)).get();
  const attRows = ctx.db
    .select()
    .from(attachments)
    .where(eq(attachments.messageId, row.id))
    .all();

  return buildMessageDetailFromRow(row, account, attRows, options);
}

export function getThreadDetail(
  threadId: string,
  options: { allowRemoteImages?: boolean; theme?: unknown; includeTrash?: boolean } = {}
): ThreadDetailResult | null {
  const cleanThreadId = threadId.trim();
  if (!cleanThreadId) return null;

  const ctx = getDbContext();
  const directRows = ctx.db
    .select()
    .from(messages)
    .where(eq(messages.threadId, cleanThreadId))
    .all();

  // Compatibility fallback for legacy rows created before thread_id backfill
  const legacyRows = ctx.db
    .select()
    .from(messages)
    .where(sql`${messages.threadId} IS NULL`)
    .all()
    .filter((r) => computeDeterministicThreadId(r) === cleanThreadId);

  const combinedById = new Map<string, MessageRow>();
  for (const r of directRows) combinedById.set(r.id, r);
  for (const r of legacyRows) combinedById.set(r.id, r);

  let threadRows = Array.from(combinedById.values());
  if (threadRows.length === 0) return null;

  if (!options.includeTrash) {
    const activeRows = threadRows.filter(
      (r) => r.folderRole !== "trash" && r.folderRole !== "junk"
    );
    if (activeRows.length > 0) {
      threadRows = activeRows;
    }
  }

  threadRows.sort((a, b) => a.dateMs - b.dateMs || a.createdAt - b.createdAt);

  const accountIds = Array.from(new Set(threadRows.map((r) => r.accountId)));
  const accountRows =
    accountIds.length > 0
      ? ctx.db.select().from(accounts).where(inArray(accounts.id, accountIds)).all()
      : [];
  const accountMap = new Map(accountRows.map((a) => [a.id, a]));

  const msgIds = threadRows.map((r) => r.id);
  const allAtts =
    msgIds.length > 0
      ? ctx.db.select().from(attachments).where(inArray(attachments.messageId, msgIds)).all()
      : [];
  const attsByMsgId = new Map<string, Array<typeof attachments.$inferSelect>>();
  for (const att of allAtts) {
    const arr = attsByMsgId.get(att.messageId);
    if (arr) arr.push(att);
    else attsByMsgId.set(att.messageId, [att]);
  }

  const threadSummary = buildThreadSummary(cleanThreadId, threadRows);
  const details = threadRows.map((r) =>
    buildMessageDetailFromRow(r, accountMap.get(r.accountId), attsByMsgId.get(r.id) ?? [], options)
  );

  return {
    thread: threadSummary,
    messages: details,
  };
}

function resolveValidatedAttachmentPath(storageKey: string): string {
  const { attachmentsDir } = getStoragePaths();
  const resolvedDir = path.resolve(attachmentsDir);
  const baseKey = path.basename(storageKey);
  if (
    !baseKey ||
    baseKey !== storageKey ||
    storageKey.includes("..") ||
    storageKey.includes("/") ||
    storageKey.includes("\\")
  ) {
    throw new AttachmentAccessError(403, "非法的附件存储路径。");
  }
  const resolvedFile = path.resolve(resolvedDir, baseKey);
  if (!resolvedFile.startsWith(`${resolvedDir}${path.sep}`)) {
    throw new AttachmentAccessError(403, "非法的附件存储路径。");
  }
  if (!fs.existsSync(resolvedFile)) {
    throw new AttachmentAccessError(404, "附件实体文件缺失或已被清理。");
  }
  return resolvedFile;
}

export function getDownloadableAttachment(
  messageId: string,
  attachmentId: string
): {
  filename: string;
  mimeType: string;
  size: number;
  filePath: string;
} {
  const ctx = getDbContext();
  const row = ctx.db
    .select()
    .from(attachments)
    .where(and(eq(attachments.id, attachmentId), eq(attachments.messageId, messageId)))
    .get();

  if (!row) {
    throw new AttachmentAccessError(404, "附件不存在");
  }
  if (row.isBlocked || !row.storageKey) {
    throw new AttachmentAccessError(403, row.blockReason || "该附件已被安全策略拦截，禁止下载。");
  }

  const resolvedFile = resolveValidatedAttachmentPath(row.storageKey);
  touchAttachmentLastAccessed(row.id);

  return {
    filename: row.filename,
    mimeType: row.mimeType,
    size: row.size,
    filePath: resolvedFile,
  };
}

export function getInlineAttachment(
  messageId: string,
  rawCid: string
): {
  filename: string;
  mimeType: string;
  size: number;
  filePath: string;
} {
  const cleanCid = rawCid.replace(/^<|>$/g, "").trim();
  if (!cleanCid || cleanCid.length > 500 || /[\r\n\0]/.test(cleanCid)) {
    throw new AttachmentAccessError(400, "无效的内联资源标识。");
  }

  const ctx = getDbContext();
  const msg = ctx.db.select({ id: messages.id }).from(messages).where(eq(messages.id, messageId)).get();
  if (!msg) {
    throw new AttachmentAccessError(404, "邮件不存在");
  }

  const inlineRows = ctx.db
    .select()
    .from(attachments)
    .where(and(eq(attachments.messageId, messageId), eq(attachments.isInline, true)))
    .all();

  const lowerTarget = cleanCid.toLowerCase();
  const matched =
    inlineRows.find((r) => (r.contentId || "").replace(/^<|>$/g, "").trim() === cleanCid) ??
    inlineRows.find(
      (r) => (r.contentId || "").replace(/^<|>$/g, "").trim().toLowerCase() === lowerTarget
    );

  if (!matched) {
    throw new AttachmentAccessError(404, "内联图片不存在");
  }
  if (matched.isBlocked) {
    throw new AttachmentAccessError(403, matched.blockReason || "该内联资源已被安全策略拦截。");
  }

  const normalizedMime = matched.mimeType.split(";")[0]!.trim().toLowerCase();
  if (!INLINE_RASTER_MIMES.has(normalizedMime)) {
    throw new AttachmentAccessError(403, "内联资源仅允许安全栅格图片类型。");
  }
  if (!matched.storageKey) {
    throw new AttachmentAccessError(404, "内联图片缓存不存在或已被清理。");
  }

  const resolvedFile = resolveValidatedAttachmentPath(matched.storageKey);
  touchAttachmentLastAccessed(matched.id);

  return {
    filename: matched.filename,
    mimeType: normalizedMime,
    size: matched.size,
    filePath: resolvedFile,
  };
}

export class AttachmentAccessError extends Error {
  public readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "AttachmentAccessError";
    this.status = status;
  }
}

export function saveLocalDraft(input: {
  draftId?: string;
  accountId: string;
  to: string[];
  cc?: string[];
  subject: string;
  textBody: string;
  inReplyTo?: string;
  references?: string;
}): { id: string; updatedAt: number } {
  const ctx = getDbContext();
  const account = ctx.db.select().from(accounts).where(eq(accounts.id, input.accountId)).get();
  if (!account) {
    throw new Error("草稿所属账号不存在");
  }

  const now = Date.now();
  const toEntries = input.to.map((address) => ({ name: "", address }));
  const ccEntries = (input.cc ?? []).map((address) => ({ name: "", address }));
  const cleanSubject = input.subject.trim() || "(草稿无主题)";
  const snippet = buildSnippet(input.textBody, null);

  const existing = input.draftId
    ? ctx.db
        .select()
        .from(messages)
        .where(and(eq(messages.id, input.draftId), eq(messages.folderRole, "drafts")))
        .get()
    : undefined;

  const id = existing?.id ?? crypto.randomUUID();

  ctx.sqlite.transaction(() => {
    const threadId = resolveThreadIdForInsert(ctx, {
      accountId: account.id,
      inReplyTo: input.inReplyTo ?? null,
      referencesHeader: input.references ?? null,
      subject: cleanSubject,
      fallbackId: id,
    });

    if (existing) {
      ctx.db
        .update(messages)
        .set({
          accountId: account.id,
          fromName: account.displayName,
          fromAddress: account.email,
          toJson: JSON.stringify(toEntries),
          ccJson: JSON.stringify(ccEntries),
          subject: cleanSubject,
          textBody: input.textBody,
          snippet,
          inReplyTo: input.inReplyTo ?? null,
          referencesHeader: input.references ?? null,
          threadId: existing.threadId || threadId,
          dateMs: now,
          updatedAt: now,
        })
        .where(eq(messages.id, id))
        .run();
    } else {
      ctx.db
        .insert(messages)
        .values({
          id,
          accountId: account.id,
          folderRole: "drafts",
          remoteFolder: "LocalDrafts",
          imapUid: null,
          messageId: null,
          inReplyTo: input.inReplyTo ?? null,
          referencesHeader: input.references ?? null,
          threadId,
          subject: cleanSubject,
          fromName: account.displayName,
          fromAddress: account.email,
          toJson: JSON.stringify(toEntries),
          ccJson: JSON.stringify(ccEntries),
          snippet,
          textBody: input.textBody,
          rawHtmlBody: null,
          isRead: true,
          isStarred: false,
          isArchived: false,
          hasAttachments: false,
          dateMs: now,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }

    upsertMessageFts(ctx, {
      messageId: id,
      accountId: account.id,
      folderRole: "drafts",
      subject: cleanSubject,
      sender: `${account.displayName} ${account.email}`,
      recipients: [...input.to, ...(input.cc ?? [])].join(" "),
      bodyText: input.textBody,
      attachmentNames: "",
    });
  })();

  return { id, updatedAt: now };
}

export function permanentlyDeleteMessage(
  messageId: string,
  options: { requireDraft?: boolean } = {}
): { deleted: boolean } {
  const ctx = getDbContext();
  const row = options.requireDraft
    ? ctx.db
        .select()
        .from(messages)
        .where(and(eq(messages.id, messageId), eq(messages.folderRole, "drafts")))
        .get()
    : ctx.db.select().from(messages).where(eq(messages.id, messageId)).get();
  if (!row) return { deleted: false };

  const attRows = ctx.db
    .select({ storageKey: attachments.storageKey })
    .from(attachments)
    .where(eq(attachments.messageId, messageId))
    .all();

  ctx.sqlite.transaction(() => {
    deleteMessageFts(ctx, messageId);
    ctx.db.delete(messages).where(eq(messages.id, messageId)).run();
  })();

  const { attachmentsDir } = getStoragePaths();
  for (const att of attRows) {
    if (!att.storageKey) continue;
    const p = path.join(attachmentsDir, path.basename(att.storageKey));
    if (fs.existsSync(p)) {
      try {
        fs.unlinkSync(p);
      } catch {
        // Ignore cleanup failure
      }
    }
  }

  return { deleted: true };
}
