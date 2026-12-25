import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { and, desc, eq, gt, inArray, isNotNull, isNull, lte, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import { getDbContext } from "@/db";
import { accounts, appSettings, attachments, messages } from "@/db/schema";
import { deleteMessageFts, searchMessageIdsFts, upsertMessageFts } from "@/db/search";
import { getPresetById, type AccountBadgeColorKey } from "@/lib/presets";
import { INLINE_RASTER_MIMES, resolveSafePreviewMime } from "@/lib/security/attachments";
import { getStoragePaths } from "@/lib/security/config-isolation";
import {
  buildSandboxedEmailDocument,
  plainTextToHtml,
  sanitizeEmailHtml,
} from "@/lib/security/email-sanitizer";
import { validateCustomFolderName } from "./custom-folder";
import { buildSnippet, type EmailAddressEntry } from "./parser";

export interface MessageSummaryDto {
  id: string;
  accountId: string;
  accountEmail: string;
  accountDisplayName: string;
  accountProvider: string;
  accountBadgeColor: AccountBadgeColorKey;
  folderRole: string;
  remoteFolder: string;
  subject: string;
  fromName: string;
  fromAddress: string;
  to: EmailAddressEntry[];
  snippet: string;
  isRead: boolean;
  isStarred: boolean;
  isArchived: boolean;
  hasAttachments: boolean;
  snoozedUntil: number | null;
  customFolder: string | null;
  listUnsubscribeUrl: string | null;
  dateMs: number;
}

export interface AttachmentDto {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  isInline: boolean;
  isBlocked: boolean;
  blockReason: string | null;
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
  attachments: AttachmentDto[];
}

function safeParseAddresses(rawJson: string): EmailAddressEntry[] {
  try {
    const parsed = JSON.parse(rawJson);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export interface ListMessagesParams {
  query?: string;
  accountId?: string;
  folder?: string; // inbox | sent | drafts | archive | trash | junk | starred | snoozed | all
  customFolder?: string;
  unreadOnly?: boolean;
  starredOnly?: boolean;
  hasAttachments?: boolean;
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
  snoozed: number;
}

export interface CustomFolderSummaryDto {
  name: string;
  count: number;
}

const CUSTOM_FOLDERS_SETTING_KEY = "custom_folders";

function readStoredCustomFolderNames(): string[] {
  const ctx = getDbContext();
  const row = ctx.db
    .select()
    .from(appSettings)
    .where(eq(appSettings.key, CUSTOM_FOLDERS_SETTING_KEY))
    .get();
  if (!row) return [];
  try {
    const parsed = JSON.parse(row.valueJson);
    if (!Array.isArray(parsed)) return [];
    const valid: string[] = [];
    for (const item of parsed) {
      if (typeof item !== "string") continue;
      try {
        valid.push(validateCustomFolderName(item));
      } catch {
        // Ignore invalid entries
      }
    }
    return valid;
  } catch {
    return [];
  }
}

function writeStoredCustomFolderNames(names: string[]): void {
  const ctx = getDbContext();
  const deduped = Array.from(new Set(names));
  const now = Date.now();
  ctx.sqlite
    .prepare(
      `INSERT INTO app_settings (key, value_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
    )
    .run(CUSTOM_FOLDERS_SETTING_KEY, JSON.stringify(deduped), now);
}

export function listCustomFolders(): CustomFolderSummaryDto[] {
  const ctx = getDbContext();
  const stored = readStoredCustomFolderNames();
  const dbRows = ctx.sqlite
    .prepare(
      `SELECT custom_folder AS name, COUNT(*) AS cnt
       FROM messages
       WHERE custom_folder IS NOT NULL AND custom_folder != '' AND folder_role NOT IN ('trash', 'junk')
       GROUP BY custom_folder`
    )
    .all() as Array<{ name: string; cnt: number }>;

  const countsMap = new Map<string, number>();
  for (const name of stored) {
    countsMap.set(name, 0);
  }
  for (const r of dbRows) {
    countsMap.set(r.name, Number(r.cnt));
  }

  return Array.from(countsMap.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
}

export function createCustomFolder(rawName: string): CustomFolderSummaryDto[] {
  const name = validateCustomFolderName(rawName);
  const existing = readStoredCustomFolderNames();
  if (!existing.includes(name)) {
    writeStoredCustomFolderNames([...existing, name]);
  }
  return listCustomFolders();
}

export function deleteCustomFolder(rawName: string): CustomFolderSummaryDto[] {
  const name = validateCustomFolderName(rawName);
  const ctx = getDbContext();
  const existing = readStoredCustomFolderNames();
  ctx.sqlite.transaction(() => {
    ctx.db
      .update(messages)
      .set({ customFolder: null, updatedAt: Date.now() })
      .where(eq(messages.customFolder, name))
      .run();
    writeStoredCustomFolderNames(existing.filter((item) => item !== name));
  })();
  return listCustomFolders();
}

export function listMessages(params: ListMessagesParams): {
  total: number;
  unreadInboxCount: number;
  folderCounts: FolderCountsDto;
  customFolders: CustomFolderSummaryDto[];
  messages: MessageSummaryDto[];
} {
  const ctx = getDbContext();
  const limit = Math.min(Math.max(params.limit ?? 50, 1), 100);
  const offset = Math.max(params.offset ?? 0, 0);
  const nowMs = Date.now();

  const countStats = ctx.sqlite
    .prepare(
      `SELECT
        SUM(CASE WHEN folder_role = 'inbox' AND is_read = 0 AND (custom_folder IS NULL OR custom_folder = '') AND (snoozed_until IS NULL OR snoozed_until <= @nowMs) THEN 1 ELSE 0 END) AS inboxUnread,
        SUM(CASE WHEN is_starred = 1 AND folder_role NOT IN ('trash', 'junk') THEN 1 ELSE 0 END) AS starred,
        SUM(CASE WHEN folder_role = 'drafts' THEN 1 ELSE 0 END) AS drafts,
        SUM(CASE WHEN folder_role = 'sent' THEN 1 ELSE 0 END) AS sent,
        SUM(CASE WHEN folder_role = 'archive' THEN 1 ELSE 0 END) AS archive,
        SUM(CASE WHEN folder_role = 'trash' THEN 1 ELSE 0 END) AS trash,
        SUM(CASE WHEN snoozed_until IS NOT NULL AND snoozed_until > @nowMs AND folder_role NOT IN ('trash', 'junk') THEN 1 ELSE 0 END) AS snoozed
       FROM messages`
    )
    .get({ nowMs }) as Record<string, number | null> | undefined;

  const folderCounts: FolderCountsDto = {
    inboxUnread: Number(countStats?.inboxUnread ?? 0),
    starred: Number(countStats?.starred ?? 0),
    drafts: Number(countStats?.drafts ?? 0),
    sent: Number(countStats?.sent ?? 0),
    archive: Number(countStats?.archive ?? 0),
    trash: Number(countStats?.trash ?? 0),
    snoozed: Number(countStats?.snoozed ?? 0),
  };

  const unreadInboxCount = folderCounts.inboxUnread;
  const customFolders = listCustomFolders();

  const accountRows = ctx.db.select().from(accounts).all();
  const accountMap = new Map(accountRows.map((a) => [a.id, a]));

  const isStarredView = params.folder === "starred" || Boolean(params.starredOnly);
  const isSnoozedView = params.folder === "snoozed";
  const effectiveFolder =
    params.folder === "starred" || params.folder === "snoozed" ? undefined : params.folder;
  const validatedCustomFolder = params.customFolder
    ? validateCustomFolderName(params.customFolder)
    : undefined;

  if (params.query && params.query.trim()) {
    const ftsResult = searchMessageIdsFts(ctx, {
      query: params.query,
      accountId: params.accountId,
      folderRole: effectiveFolder,
      unreadOnly: params.unreadOnly,
      starredOnly: isStarredView,
      hasAttachments: params.hasAttachments,
      limit,
      offset,
    });

    if (ftsResult.hits.length === 0) {
      return { total: ftsResult.total, unreadInboxCount, folderCounts, customFolders, messages: [] };
    }

    const ids = ftsResult.hits.map((h) => h.id);
    const fetched = ctx.db.select().from(messages).where(inArray(messages.id, ids)).all();
    const byId = new Map(fetched.map((m) => [m.id, m]));
    const ordered = ids
      .map((id) => byId.get(id))
      .filter((m): m is NonNullable<typeof m> => Boolean(m));

    return {
      total: ftsResult.total,
      unreadInboxCount,
      folderCounts,
      customFolders,
      messages: ordered.map((m) => toSummaryDto(m, accountMap.get(m.accountId))),
    };
  }

  const conditions: SQL[] = [];
  if (params.accountId) {
    conditions.push(eq(messages.accountId, params.accountId));
  }

  if (validatedCustomFolder) {
    conditions.push(eq(messages.customFolder, validatedCustomFolder));
    conditions.push(notInArray(messages.folderRole, ["trash", "junk"]));
  } else if (isSnoozedView) {
    conditions.push(isNotNull(messages.snoozedUntil));
    conditions.push(gt(messages.snoozedUntil, nowMs));
    conditions.push(notInArray(messages.folderRole, ["trash", "junk"]));
  } else if (effectiveFolder && effectiveFolder !== "all") {
    conditions.push(eq(messages.folderRole, effectiveFolder));
    if (effectiveFolder === "inbox") {
      conditions.push(or(isNull(messages.customFolder), eq(messages.customFolder, ""))!);
      conditions.push(or(isNull(messages.snoozedUntil), lte(messages.snoozedUntil, nowMs))!);
    }
  } else if (!effectiveFolder) {
    if (isStarredView) {
      conditions.push(notInArray(messages.folderRole, ["trash", "junk"]));
    } else {
      conditions.push(eq(messages.folderRole, "inbox"));
      conditions.push(or(isNull(messages.customFolder), eq(messages.customFolder, ""))!);
      conditions.push(or(isNull(messages.snoozedUntil), lte(messages.snoozedUntil, nowMs))!);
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

  const whereExpr = conditions.length > 0 ? and(...conditions) : ne(messages.id, "");

  const countRow = ctx.db
    .select({ cnt: sql<number>`COUNT(*)` })
    .from(messages)
    .where(whereExpr)
    .get();

  const rows = ctx.db
    .select()
    .from(messages)
    .where(whereExpr)
    .orderBy(desc(messages.dateMs))
    .limit(limit)
    .offset(offset)
    .all();

  return {
    total: Number(countRow?.cnt ?? 0),
    unreadInboxCount,
    folderCounts,
    customFolders,
    messages: rows.map((m) => toSummaryDto(m, accountMap.get(m.accountId))),
  };
}

function toSummaryDto(
  row: typeof messages.$inferSelect,
  account: typeof accounts.$inferSelect | undefined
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
    subject: row.subject,
    fromName: row.fromName,
    fromAddress: row.fromAddress,
    to: safeParseAddresses(row.toJson),
    snippet: row.snippet,
    isRead: row.isRead,
    isStarred: row.isStarred,
    isArchived: row.isArchived,
    hasAttachments: row.hasAttachments,
    snoozedUntil: row.snoozedUntil ?? null,
    customFolder: row.customFolder ?? null,
    listUnsubscribeUrl: row.listUnsubscribeUrl ?? null,
    dateMs: row.dateMs,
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

  const inlineCidMap = new Map<string, string>();
  const { attachmentsDir } = getStoragePaths();

  for (const att of attRows) {
    if (
      att.isInline &&
      !att.isBlocked &&
      att.contentId &&
      att.storageKey &&
      INLINE_RASTER_MIMES.has(att.mimeType) &&
      att.size <= 2 * 1024 * 1024
    ) {
      const safePath = path.join(attachmentsDir, path.basename(att.storageKey));
      if (fs.existsSync(safePath)) {
        const b64 = fs.readFileSync(safePath).toString("base64");
        inlineCidMap.set(att.contentId, `data:${att.mimeType};base64,${b64}`);
      }
    }
  }

  const allowRemoteImages = Boolean(options.allowRemoteImages);
  const rawHtml = row.rawHtmlBody ? row.rawHtmlBody : plainTextToHtml(row.textBody);
  const sanitized = sanitizeEmailHtml(rawHtml, {
    allowRemoteImages,
    inlineCidMap,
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
    attachments: attRows.map((a) => ({
      id: a.id,
      filename: a.filename,
      mimeType: a.mimeType,
      size: a.size,
      isInline: a.isInline,
      isBlocked: a.isBlocked,
      blockReason: a.blockReason,
    })),
  };
}

export function getDownloadableAttachment(messageId: string, attachmentId: string): {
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

  const { attachmentsDir } = getStoragePaths();
  const resolvedDir = path.resolve(attachmentsDir);
  const resolvedFile = path.resolve(resolvedDir, path.basename(row.storageKey));
  if (!resolvedFile.startsWith(`${resolvedDir}${path.sep}`)) {
    throw new AttachmentAccessError(403, "非法的附件存储路径。");
  }
  if (!fs.existsSync(resolvedFile)) {
    throw new AttachmentAccessError(404, "附件实体文件缺失或已被清理。");
  }

  return {
    filename: row.filename,
    mimeType: row.mimeType,
    size: row.size,
    filePath: resolvedFile,
  };
}

export function getPreviewableAttachment(messageId: string, attachmentId: string): {
  filename: string;
  mimeType: string;
  bytes: Buffer;
} {
  const fileInfo = getDownloadableAttachment(messageId, attachmentId);
  const bytes = fs.readFileSync(fileInfo.filePath);
  const safeMime = resolveSafePreviewMime(fileInfo.mimeType, fileInfo.filename, bytes);
  if (!safeMime) {
    throw new AttachmentAccessError(
      403,
      `安全策略禁止在线预览该类型附件（${fileInfo.mimeType}），请下载后在本地查验。`
    );
  }

  const ctx = getDbContext();
  ctx.db
    .update(attachments)
    .set({ lastAccessedAt: Date.now() })
    .where(eq(attachments.id, attachmentId))
    .run();

  return {
    filename: fileInfo.filename,
    mimeType: safeMime,
    bytes,
  };
}

export function snoozeMessage(
  messageId: string,
  snoozedUntil: number | null
): { ok: boolean; snoozedUntil: number | null } {
  const ctx = getDbContext();
  const existing = ctx.db
    .select({ id: messages.id })
    .from(messages)
    .where(eq(messages.id, messageId))
    .get();
  if (!existing) {
    throw new AttachmentAccessError(404, "邮件不存在");
  }

  const now = Date.now();
  if (snoozedUntil !== null) {
    if (!Number.isInteger(snoozedUntil) || snoozedUntil <= now) {
      throw new Error("稍后提醒时间必须晚于当前时间。");
    }
    if (snoozedUntil > now + 365 * 24 * 60 * 60 * 1000) {
      throw new Error("稍后提醒时间不能超过未来 365 天。");
    }
  }

  ctx.db
    .update(messages)
    .set({ snoozedUntil, updatedAt: now })
    .where(eq(messages.id, messageId))
    .run();

  return { ok: true, snoozedUntil };
}

export function moveMessageToCustomFolder(
  messageId: string,
  rawCustomFolder: string | null
): { ok: boolean; customFolder: string | null } {
  const ctx = getDbContext();
  const existing = ctx.db
    .select({ id: messages.id })
    .from(messages)
    .where(eq(messages.id, messageId))
    .get();
  if (!existing) {
    throw new AttachmentAccessError(404, "邮件不存在");
  }

  const nextFolder =
    rawCustomFolder === null || rawCustomFolder.trim() === ""
      ? null
      : validateCustomFolderName(rawCustomFolder);

  ctx.sqlite.transaction(() => {
    ctx.db
      .update(messages)
      .set({ customFolder: nextFolder, updatedAt: Date.now() })
      .where(eq(messages.id, messageId))
      .run();

    if (nextFolder) {
      const stored = readStoredCustomFolderNames();
      if (!stored.includes(nextFolder)) {
        writeStoredCustomFolderNames([...stored, nextFolder]);
      }
    }
  })();

  return { ok: true, customFolder: nextFolder };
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
