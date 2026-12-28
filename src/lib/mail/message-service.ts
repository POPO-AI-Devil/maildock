import crypto from "node:crypto";
import fs from "node:fs";
import { and, desc, eq, gt, gte, inArray, isNotNull, isNull, lte, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import { getDbContext } from "@/db";
import { accounts, appSettings, attachments, messages, type AccountRow, type MessageRow } from "@/db/schema";
import { deleteMessageFts, searchMessageIdsFts, upsertMessageFts } from "@/db/search";
import { isDemoMode } from "@/lib/demo-mode";
import { logger } from "@/lib/logger";
import { getPresetById, type AccountBadgeColorKey } from "@/lib/presets";
import {
  INLINE_RASTER_MIMES,
  isValidRasterImageMagicBytes,
  normalizeAttachmentMime,
  resolveSafePreviewMime,
} from "@/lib/security/attachments";
import { getStoragePaths } from "@/lib/security/config-isolation";
import {
  buildSandboxedEmailDocument,
  plainTextToHtml,
  sanitizeEmailHtml,
} from "@/lib/security/email-sanitizer";
import type { IcsEventSummary, ThreadParticipant, ThreadSummary } from "@/lib/v2-types";
import { validateCustomFolderName } from "./custom-folder";
import {
  appendDraftMessageToImap,
  deleteDraftMessageFromImap,
  formatSafeImapError,
  type createConfiguredImapClient,
} from "./imap-sync";
import { buildSnippet, type EmailAddressEntry } from "./parser";
import { resolveSafeAttachmentPath, touchAttachmentLastAccessed } from "./storage-service";
import {
  computeDeterministicThreadId,
  normalizeThreadSubject,
  resolveThreadIdForInsert,
} from "./threading";

export {
  batchUpdateMessageState,
  type BatchMessageAction,
  type BatchUpdateError,
  type BatchUpdateMessageStateResult,
  type BatchUpdateOptions,
} from "./imap-sync";

export const MAX_INLINE_IMAGE_BYTES = Math.floor(1.5 * 1024 * 1024); // 1.5 MiB per inline image
export const MAX_TOTAL_INLINE_IMAGES_BYTES = 4 * 1024 * 1024; // 4 MiB total inline images per message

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
  snoozedUntil: number | null;
  listUnsubscribeUrl: string | null;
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
  folder?: string; // inbox | sent | drafts | archive | trash | junk | starred | snoozed | all
  unreadOnly?: boolean;
  starredOnly?: boolean;
  hasAttachments?: boolean;
  from?: string;
  to?: string;
  dateFrom?: number;
  dateTo?: number;
  customFolder?: string;
  remoteFolder?: string;
  groupBy?: MessageGroupBy;
  limit?: number;
  offset?: number;
}

export function validateRemoteFolderParam(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("远程文件夹路径不能为空。");
  }
  if (trimmed.length > 255) {
    throw new Error("远程文件夹路径长度不能超过 255 字符。");
  }
  if (/[\r\n\0]/.test(trimmed)) {
    throw new Error("远程文件夹路径包含非法控制字符。");
  }
  return trimmed;
}

export interface FolderCountsDto {
  inboxUnread: number;
  starred: number;
  drafts: number;
  sent: number;
  archive: number;
  trash: number;
  junk: number;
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

export interface ListMessagesResult {
  total: number;
  unreadInboxCount: number;
  folderCounts: FolderCountsDto;
  customFolders: CustomFolderSummaryDto[];
  groupBy: MessageGroupBy;
  messages: MessageSummaryDto[];
  threads?: ThreadSummary[];
}

export interface ThreadDetailResult {
  thread: ThreadSummary;
  messages: MessageDetailDto[];
}

interface LightweightMessageSummaryRow {
  id: string;
  accountId: string;
  folderRole: string;
  remoteFolder: string;
  threadId: string | null;
  customFolder: string | null;
  hasIcs: boolean;
  messageId: string | null;
  inReplyTo: string | null;
  referencesHeader: string | null;
  subject: string;
  fromName: string;
  fromAddress: string;
  toJson: string;
  snippet: string;
  isRead: boolean;
  isStarred: boolean;
  isArchived: boolean;
  hasAttachments: boolean;
  snoozedUntil: number | null;
  listUnsubscribeUrl: string | null;
  dateMs: number;
  createdAt: number;
}

const SUMMARY_SELECT_FIELDS = {
  id: messages.id,
  accountId: messages.accountId,
  folderRole: messages.folderRole,
  remoteFolder: messages.remoteFolder,
  threadId: messages.threadId,
  customFolder: messages.customFolder,
  hasIcs: sql<boolean>`CASE WHEN ${messages.icsJson} IS NOT NULL THEN 1 ELSE 0 END`,
  messageId: messages.messageId,
  inReplyTo: messages.inReplyTo,
  referencesHeader: messages.referencesHeader,
  subject: messages.subject,
  fromName: messages.fromName,
  fromAddress: messages.fromAddress,
  toJson: messages.toJson,
  snippet: messages.snippet,
  isRead: messages.isRead,
  isStarred: messages.isStarred,
  isArchived: messages.isArchived,
  hasAttachments: messages.hasAttachments,
  snoozedUntil: messages.snoozedUntil,
  listUnsubscribeUrl: messages.listUnsubscribeUrl,
  dateMs: messages.dateMs,
  createdAt: messages.createdAt,
};

function safeParseAddresses(rawJson: string): EmailAddressEntry[] {
  try {
    const parsed = JSON.parse(rawJson);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function matchesRecipientFilter(toJson: string, toFilter: string): boolean {
  const needle = toFilter.trim().toLowerCase();
  if (!needle) return true;
  const entries = safeParseAddresses(toJson);
  if (entries.length === 0) {
    return toJson.toLowerCase().includes(needle);
  }
  return entries.some(
    (entry) =>
      (entry.address || "").toLowerCase().includes(needle) ||
      (entry.name || "").toLowerCase().includes(needle)
  );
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

function buildSqlFilterConditions(
  params: ListMessagesParams,
  nowMs = Date.now()
): SQL[] {
  const isStarredView = params.folder === "starred" || Boolean(params.starredOnly);
  const isSnoozedView = params.folder === "snoozed";
  const effectiveFolder =
    params.folder === "starred" || params.folder === "snoozed" ? undefined : params.folder;
  const validatedRemoteFolder = params.remoteFolder?.trim()
    ? validateRemoteFolderParam(params.remoteFolder)
    : undefined;
  const validatedCustomFolder =
    !validatedRemoteFolder && params.customFolder?.trim()
      ? validateCustomFolderName(params.customFolder)
      : undefined;
  const conditions: SQL[] = [];

  if (params.accountId) {
    conditions.push(eq(messages.accountId, params.accountId));
  }
  if (validatedRemoteFolder) {
    conditions.push(eq(messages.folderRole, "custom"));
    conditions.push(eq(messages.remoteFolder, validatedRemoteFolder));
  } else if (validatedCustomFolder) {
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
  if (params.from && params.from.trim()) {
    const escaped = params.from.trim().toLowerCase().replace(/[\\%_]/g, "\\$&");
    const likePattern = `%${escaped}%`;
    const fromCond = or(
      sql`LOWER(${messages.fromAddress}) LIKE ${likePattern} ESCAPE '\\'`,
      sql`LOWER(${messages.fromName}) LIKE ${likePattern} ESCAPE '\\'`
    );
    if (fromCond) conditions.push(fromCond);
  }
  if (params.to && params.to.trim()) {
    const escaped = params.to.trim().toLowerCase().replace(/[\\%_]/g, "\\$&");
    const likePattern = `%${escaped}%`;
    conditions.push(
      sql`(CASE WHEN json_valid(${messages.toJson}) THEN EXISTS (
        SELECT 1 FROM json_each(${messages.toJson}) je
        WHERE LOWER(COALESCE(json_extract(je.value, '$.address'), '')) LIKE ${likePattern} ESCAPE '\\'
           OR LOWER(COALESCE(json_extract(je.value, '$.name'), '')) LIKE ${likePattern} ESCAPE '\\'
      ) ELSE LOWER(${messages.toJson}) LIKE ${likePattern} ESCAPE '\\' END)`
    );
  }
  if (typeof params.dateFrom === "number" && Number.isFinite(params.dateFrom)) {
    conditions.push(gte(messages.dateMs, params.dateFrom));
  }
  if (typeof params.dateTo === "number" && Number.isFinite(params.dateTo)) {
    conditions.push(lte(messages.dateMs, params.dateTo));
  }

  return conditions;
}

function buildRawSqlWhere(
  params: ListMessagesParams,
  nowMs = Date.now()
): {
  whereSql: string;
  bindParams: Record<string, string | number>;
} {
  const isStarredView = params.folder === "starred" || Boolean(params.starredOnly);
  const isSnoozedView = params.folder === "snoozed";
  const effectiveFolder =
    params.folder === "starred" || params.folder === "snoozed" ? undefined : params.folder;
  const validatedRemoteFolder = params.remoteFolder?.trim()
    ? validateRemoteFolderParam(params.remoteFolder)
    : undefined;
  const validatedCustomFolder =
    !validatedRemoteFolder && params.customFolder?.trim()
      ? validateCustomFolderName(params.customFolder)
      : undefined;
  const clauses: string[] = ["1=1"];
  const bindParams: Record<string, string | number> = {};

  if (params.accountId) {
    clauses.push("m.account_id = @accountId");
    bindParams.accountId = params.accountId;
  }
  if (validatedRemoteFolder) {
    clauses.push("m.folder_role = 'custom'");
    clauses.push("m.remote_folder = @remoteFolder");
    bindParams.remoteFolder = validatedRemoteFolder;
  } else if (validatedCustomFolder) {
    clauses.push("m.custom_folder = @customFolder");
    clauses.push("m.folder_role NOT IN ('trash', 'junk')");
    bindParams.customFolder = validatedCustomFolder;
  } else if (isSnoozedView) {
    clauses.push("m.snoozed_until IS NOT NULL");
    clauses.push("m.snoozed_until > @nowMs");
    clauses.push("m.folder_role NOT IN ('trash', 'junk')");
    bindParams.nowMs = nowMs;
  } else if (effectiveFolder && effectiveFolder !== "all") {
    clauses.push("m.folder_role = @folderRole");
    bindParams.folderRole = effectiveFolder;
    if (effectiveFolder === "inbox") {
      clauses.push("(m.custom_folder IS NULL OR m.custom_folder = '')");
      clauses.push("(m.snoozed_until IS NULL OR m.snoozed_until <= @nowMs)");
      bindParams.nowMs = nowMs;
    }
  } else if (!effectiveFolder) {
    if (isStarredView) {
      clauses.push("m.folder_role NOT IN ('trash', 'junk')");
    } else {
      clauses.push("m.folder_role = 'inbox'");
      clauses.push("(m.custom_folder IS NULL OR m.custom_folder = '')");
      clauses.push("(m.snoozed_until IS NULL OR m.snoozed_until <= @nowMs)");
      bindParams.nowMs = nowMs;
    }
  } else if (effectiveFolder === "all") {
    clauses.push("m.folder_role NOT IN ('trash', 'junk')");
  }
  if (params.unreadOnly) {
    clauses.push("m.is_read = 0");
  }
  if (isStarredView) {
    clauses.push("m.is_starred = 1");
  }
  if (params.hasAttachments) {
    clauses.push("m.has_attachments = 1");
  }
  if (params.from && params.from.trim()) {
    const escaped = params.from.trim().toLowerCase().replace(/[\\%_]/g, "\\$&");
    clauses.push(
      "(LOWER(m.from_address) LIKE @fromLike ESCAPE '\\' OR LOWER(m.from_name) LIKE @fromLike ESCAPE '\\')"
    );
    bindParams.fromLike = `%${escaped}%`;
  }
  if (params.to && params.to.trim()) {
    const escaped = params.to.trim().toLowerCase().replace(/[\\%_]/g, "\\$&");
    clauses.push(
      `(CASE WHEN json_valid(m.to_json) THEN EXISTS (
        SELECT 1 FROM json_each(m.to_json) je
        WHERE LOWER(COALESCE(json_extract(je.value, '$.address'), '')) LIKE @toLike ESCAPE '\\'
           OR LOWER(COALESCE(json_extract(je.value, '$.name'), '')) LIKE @toLike ESCAPE '\\'
      ) ELSE LOWER(m.to_json) LIKE @toLike ESCAPE '\\' END)`
    );
    bindParams.toLike = `%${escaped}%`;
  }
  if (typeof params.dateFrom === "number" && Number.isFinite(params.dateFrom)) {
    clauses.push("m.date_ms >= @dateFrom");
    bindParams.dateFrom = params.dateFrom;
  }
  if (typeof params.dateTo === "number" && Number.isFinite(params.dateTo)) {
    clauses.push("m.date_ms <= @dateTo");
    bindParams.dateTo = params.dateTo;
  }

  return { whereSql: clauses.join(" AND "), bindParams };
}

function toSummaryDto(
  row: LightweightMessageSummaryRow | MessageRow,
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
  const hasIcs = "hasIcs" in row ? Boolean(row.hasIcs) : Boolean(row.icsJson);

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
    hasIcs,
    ...(extra?.threadCount !== undefined ? { threadCount: extra.threadCount } : {}),
    ...(extra?.threadUnreadCount !== undefined
      ? { threadUnreadCount: extra.threadUnreadCount }
      : {}),
    subject: row.subject,
    fromName: row.fromName,
    fromAddress: row.fromAddress,
    to: safeParseAddresses(row.toJson),
    snippet: row.snippet,
    isRead: Boolean(row.isRead),
    isStarred: extra?.isStarred ?? Boolean(row.isStarred),
    isArchived: Boolean(row.isArchived),
    hasAttachments: extra?.hasAttachments ?? Boolean(row.hasAttachments),
    snoozedUntil: row.snoozedUntil ?? null,
    listUnsubscribeUrl: row.listUnsubscribeUrl ?? null,
    dateMs: row.dateMs,
  };
}

function buildThreadSummary(
  threadId: string,
  threadRows: Array<LightweightMessageSummaryRow | MessageRow>
): ThreadSummary {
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
    hasAttachments: chronological.some((r) => Boolean(r.hasAttachments)),
    isStarred: chronological.some((r) => Boolean(r.isStarred)),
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
  const nowMs = Date.now();
  const groupBy: MessageGroupBy = params.groupBy === "thread" ? "thread" : "message";

  const countStats = ctx.sqlite
    .prepare(
      `SELECT
        SUM(CASE WHEN folder_role = 'inbox' AND is_read = 0 AND (custom_folder IS NULL OR custom_folder = '') AND (snoozed_until IS NULL OR snoozed_until <= @nowMs) THEN 1 ELSE 0 END) AS inboxUnread,
        SUM(CASE WHEN is_starred = 1 AND folder_role NOT IN ('trash', 'junk') THEN 1 ELSE 0 END) AS starred,
        SUM(CASE WHEN folder_role = 'drafts' THEN 1 ELSE 0 END) AS drafts,
        SUM(CASE WHEN folder_role = 'sent' THEN 1 ELSE 0 END) AS sent,
        SUM(CASE WHEN folder_role = 'archive' THEN 1 ELSE 0 END) AS archive,
        SUM(CASE WHEN folder_role = 'trash' THEN 1 ELSE 0 END) AS trash,
        SUM(CASE WHEN folder_role = 'junk' THEN 1 ELSE 0 END) AS junk,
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
    junk: Number(countStats?.junk ?? 0),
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
  const validatedRemoteFolder = params.remoteFolder?.trim()
    ? validateRemoteFolderParam(params.remoteFolder)
    : undefined;
  const validatedCustomFolder =
    !validatedRemoteFolder && params.customFolder?.trim()
      ? validateCustomFolderName(params.customFolder)
      : undefined;

  // FTS5 search path (both flat and thread mode fetch bounded hit IDs and lightweight columns only)
  if (params.query && params.query.trim()) {
    const needsPostFilter = isSnoozedView || Boolean(params.to && params.to.trim());
    const ftsLimit = groupBy === "thread" || needsPostFilter ? 500 : limit;
    const ftsOffset = groupBy === "thread" || needsPostFilter ? 0 : offset;
    const ftsResult = searchMessageIdsFts(ctx, {
      query: params.query,
      accountId: params.accountId,
      folderRole: validatedRemoteFolder ? "custom" : effectiveFolder,
      unreadOnly: params.unreadOnly,
      starredOnly: isStarredView,
      hasAttachments: params.hasAttachments,
      from: params.from,
      dateFrom: params.dateFrom,
      dateTo: params.dateTo,
      customFolder: validatedCustomFolder,
      remoteFolder: validatedRemoteFolder,
      limit: ftsLimit,
      offset: ftsOffset,
    });

    if (ftsResult.hits.length === 0) {
      return {
        total: 0,
        unreadInboxCount,
        folderCounts,
        customFolders,
        groupBy,
        messages: [],
        ...(groupBy === "thread" ? { threads: [] } : {}),
      };
    }

    const ids = ftsResult.hits.map((h) => h.id);
    const fetched = ctx.db
      .select(SUMMARY_SELECT_FIELDS)
      .from(messages)
      .where(inArray(messages.id, ids))
      .all() as LightweightMessageSummaryRow[];
    const byId = new Map(fetched.map((m) => [m.id, m]));
    let orderedRows = ids
      .map((id) => byId.get(id))
      .filter((m): m is LightweightMessageSummaryRow => Boolean(m));
    if (isSnoozedView) {
      orderedRows = orderedRows.filter(
        (m) =>
          m.snoozedUntil !== null &&
          m.snoozedUntil > nowMs &&
          m.folderRole !== "trash" &&
          m.folderRole !== "junk"
      );
    }
    if (params.to && params.to.trim()) {
      const toFilter = params.to;
      orderedRows = orderedRows.filter((m) => matchesRecipientFilter(m.toJson, toFilter));
    }

    if (groupBy === "message") {
      const pagedRows = needsPostFilter ? orderedRows.slice(offset, offset + limit) : orderedRows;
      return {
        total: needsPostFilter ? orderedRows.length : ftsResult.total,
        unreadInboxCount,
        folderCounts,
        customFolders,
        groupBy: "message",
        messages: pagedRows.map((m) => toSummaryDto(m, accountMap.get(m.accountId))),
      };
    }

    const buckets = new Map<string, LightweightMessageSummaryRow[]>();
    for (const row of orderedRows) {
      const tid = row.threadId || computeDeterministicThreadId(row);
      const list = buckets.get(tid);
      if (list) list.push(row);
      else buckets.set(tid, [row]);
    }

    const groupedThreads = Array.from(buckets.entries())
      .map(([tid, bucket]) => {
        const sortedDesc = bucket
          .slice()
          .sort((a, b) => b.dateMs - a.dateMs || b.createdAt - a.createdAt);
        return { summary: buildThreadSummary(tid, bucket), latestRow: sortedDesc[0]! };
      })
      .sort((a, b) => b.summary.latestDateMs - a.summary.latestDateMs);

    const paged = groupedThreads.slice(offset, offset + limit);
    return {
      total: groupedThreads.length,
      unreadInboxCount,
      folderCounts,
      customFolders,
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

  // Non-FTS flat mode: SQL pagination with lightweight columns only
  if (groupBy === "message") {
    const conditions = buildSqlFilterConditions(params, nowMs);
    const whereExpr = conditions.length > 0 ? and(...conditions) : ne(messages.id, "");

    const countRow = ctx.db
      .select({ cnt: sql<number>`COUNT(*)` })
      .from(messages)
      .where(whereExpr)
      .get();

    const rows = ctx.db
      .select(SUMMARY_SELECT_FIELDS)
      .from(messages)
      .where(whereExpr)
      .orderBy(desc(messages.dateMs), desc(messages.createdAt))
      .limit(limit)
      .offset(offset)
      .all() as LightweightMessageSummaryRow[];

    return {
      total: Number(countRow?.cnt ?? 0),
      unreadInboxCount,
      folderCounts,
      customFolders,
      groupBy: "message",
      messages: rows.map((m) => toSummaryDto(m, accountMap.get(m.accountId))),
    };
  }

  // Non-FTS thread mode (H2): SQL-level GROUP BY COALESCE(NULLIF(thread_id, ''), id) + LIMIT/OFFSET
  const { whereSql, bindParams } = buildRawSqlWhere(params, nowMs);

  const countRow = ctx.sqlite
    .prepare(
      `SELECT COUNT(*) AS cnt FROM (
         SELECT 1 FROM messages m
         WHERE ${whereSql}
         GROUP BY COALESCE(NULLIF(m.thread_id, ''), m.id)
       )`
    )
    .get(bindParams) as { cnt: number } | undefined;

  const totalThreads = Number(countRow?.cnt ?? 0);
  if (totalThreads === 0) {
    return {
      total: 0,
      unreadInboxCount,
      folderCounts,
      customFolders,
      groupBy: "thread",
      messages: [],
      threads: [],
    };
  }

  const pagedGroups = ctx.sqlite
    .prepare(
      `WITH filtered AS (
         SELECT
           m.id,
           COALESCE(NULLIF(m.thread_id, ''), m.id) AS tid,
           m.is_read,
           m.has_attachments,
           m.is_starred,
           m.date_ms,
           m.created_at,
           ROW_NUMBER() OVER (
             PARTITION BY COALESCE(NULLIF(m.thread_id, ''), m.id)
             ORDER BY m.date_ms DESC, m.created_at DESC, m.id DESC
           ) AS rn_desc
         FROM messages m
         WHERE ${whereSql}
       ),
       grouped AS (
         SELECT
           tid,
           COUNT(*) AS messageCount,
           SUM(CASE WHEN is_read = 0 THEN 1 ELSE 0 END) AS unreadCount,
           MAX(has_attachments) AS hasAttachments,
           MAX(is_starred) AS isStarred,
           MAX(date_ms) AS latestDateMs,
           MIN(date_ms) AS earliestDateMs,
           MAX(CASE WHEN rn_desc = 1 THEN id END) AS latestId
         FROM filtered
         GROUP BY tid
       )
       SELECT tid, messageCount, unreadCount, hasAttachments, isStarred, latestDateMs, earliestDateMs, latestId
       FROM grouped
       ORDER BY latestDateMs DESC, latestId DESC
       LIMIT @limit OFFSET @offset`
    )
    .all({ ...bindParams, limit, offset }) as Array<{
    tid: string;
    messageCount: number;
    unreadCount: number;
    hasAttachments: number;
    isStarred: number;
    latestDateMs: number;
    earliestDateMs: number;
    latestId: string;
  }>;

  if (pagedGroups.length === 0) {
    return {
      total: totalThreads,
      unreadInboxCount,
      folderCounts,
      customFolders,
      groupBy: "thread",
      messages: [],
      threads: [],
    };
  }

  // Fetch ONLY lightweight summary columns for rows belonging to the current page's threads
  const pageTids = pagedGroups.map((g) => g.tid);
  const tidExpr = sql`COALESCE(NULLIF(${messages.threadId}, ''), ${messages.id})`;
  const conditions = buildSqlFilterConditions(params, nowMs);
  const pageRows = ctx.db
    .select(SUMMARY_SELECT_FIELDS)
    .from(messages)
    .where(and(...conditions, inArray(tidExpr, pageTids)))
    .all() as LightweightMessageSummaryRow[];

  const rowsByTid = new Map<string, LightweightMessageSummaryRow[]>();
  const rowById = new Map<string, LightweightMessageSummaryRow>();
  for (const r of pageRows) {
    rowById.set(r.id, r);
    const key = r.threadId && r.threadId.trim() ? r.threadId : r.id;
    const arr = rowsByTid.get(key);
    if (arr) arr.push(r);
    else rowsByTid.set(key, [r]);
  }

  const summaries: ThreadSummary[] = [];
  const messageDtos: MessageSummaryDto[] = [];

  for (const grp of pagedGroups) {
    const latestRow = rowById.get(grp.latestId);
    if (!latestRow) continue;
    const bucket = rowsByTid.get(grp.tid) ?? [latestRow];
    const effectiveThreadId = latestRow.threadId || computeDeterministicThreadId(latestRow);
    const summary = buildThreadSummary(effectiveThreadId, bucket);
    summaries.push(summary);
    messageDtos.push(
      toSummaryDto(latestRow, accountMap.get(latestRow.accountId), {
        effectiveThreadId,
        threadCount: Number(grp.messageCount),
        threadUnreadCount: Number(grp.unreadCount),
        hasAttachments: Boolean(grp.hasAttachments),
        isStarred: Boolean(grp.isStarred),
      })
    );
  }

  return {
    total: totalThreads,
    unreadInboxCount,
    folderCounts,
    customFolders,
    groupBy: "thread",
    threads: summaries,
    messages: messageDtos,
  };
}

function buildMessageDetailFromRow(
  row: MessageRow,
  account: AccountRow | undefined,
  attRows: Array<typeof attachments.$inferSelect>,
  options: { allowRemoteImages?: boolean; theme?: unknown }
): MessageDetailDto {
  const inlineCidMap = new Map<string, string>();
  const { attachmentsDir } = getStoragePaths();
  let totalInlineBytes = 0;
  let icsAttachmentId: string | null = null;

  for (const att of attRows) {
    if (
      att.isInline &&
      !att.isBlocked &&
      att.contentId &&
      att.storageKey &&
      att.size > 0 &&
      att.size <= MAX_INLINE_IMAGE_BYTES
    ) {
      const normalizedMime = normalizeAttachmentMime(att.mimeType);
      if (INLINE_RASTER_MIMES.has(normalizedMime)) {
        const resolved = resolveSafeAttachmentPath(attachmentsDir, att.storageKey);
        if (resolved.ok) {
          try {
            const bytes = fs.readFileSync(/*turbopackIgnore: true*/ resolved.filePath);
            if (
              bytes.length > 0 &&
              bytes.length <= MAX_INLINE_IMAGE_BYTES &&
              totalInlineBytes + bytes.length <= MAX_TOTAL_INLINE_IMAGES_BYTES &&
              isValidRasterImageMagicBytes(normalizedMime, bytes)
            ) {
              totalInlineBytes += bytes.length;
              inlineCidMap.set(att.contentId, `data:${normalizedMime};base64,${bytes.toString("base64")}`);
            }
          } catch {
            // Unreadable inline cache falls back safely to placeholder
          }
        }
      }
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

  // H2: Compatibility fallback for legacy rows with thread_id IS NULL queries ONLY lightweight metadata columns
  const legacyMetaRows = ctx.db
    .select({
      id: messages.id,
      threadId: messages.threadId,
      messageId: messages.messageId,
      inReplyTo: messages.inReplyTo,
      referencesHeader: messages.referencesHeader,
      subject: messages.subject,
    })
    .from(messages)
    .where(sql`${messages.threadId} IS NULL`)
    .all()
    .filter((r) => computeDeterministicThreadId(r) === cleanThreadId);

  const matchedLegacyIds = legacyMetaRows.map((r) => r.id);
  const legacyRows =
    matchedLegacyIds.length > 0
      ? ctx.db.select().from(messages).where(inArray(messages.id, matchedLegacyIds)).all()
      : [];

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

function resolveValidatedAttachmentPathOrThrow(storageKey: string): string {
  const { attachmentsDir } = getStoragePaths();
  const resolved = resolveSafeAttachmentPath(attachmentsDir, storageKey);
  if (!resolved.ok) {
    if (resolved.reason === "missing") {
      throw new AttachmentAccessError(404, "附件实体文件缺失或已被清理。");
    }
    throw new AttachmentAccessError(403, "非法的附件存储路径或检测到不安全符号链接。");
  }
  return resolved.filePath;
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

  const resolvedFile = resolveValidatedAttachmentPathOrThrow(row.storageKey);
  touchAttachmentLastAccessed(row.id);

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

  touchAttachmentLastAccessed(attachmentId);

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

  const normalizedMime = normalizeAttachmentMime(matched.mimeType);
  if (!INLINE_RASTER_MIMES.has(normalizedMime)) {
    throw new AttachmentAccessError(403, "内联资源仅允许安全栅格图片类型。");
  }
  if (!matched.storageKey) {
    throw new AttachmentAccessError(404, "内联图片缓存不存在或已被清理。");
  }

  const resolvedFile = resolveValidatedAttachmentPathOrThrow(matched.storageKey);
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
    const resolved = resolveSafeAttachmentPath(attachmentsDir, att.storageKey);
    if (resolved.ok) {
      try {
        fs.unlinkSync(/*turbopackIgnore: true*/ resolved.filePath);
      } catch {
        // Ignore cleanup failure
      }
    }
  }

  return { deleted: true };
}

export interface SyncDraftToRemoteImapOptions {
  action?: "save" | "delete";
  allowLoopbackMock?: boolean;
  tlsExtraCa?: string;
  createImapClient?: typeof createConfiguredImapClient;
  /** Optional metadata when deleting a draft whose local row has already been removed. */
  accountId?: string;
  remoteFolder?: string | null;
  imapUid?: number | null;
}

export interface SyncDraftToRemoteImapResult {
  ok: boolean;
  synced: boolean;
  skippedReason?: string;
  remoteFolder?: string;
  imapUid?: number | null;
  error?: string;
}

function isDemoAccountRow(account: AccountRow): boolean {
  return (
    account.id.startsWith("demo-") ||
    !account.encryptedSecret ||
    account.imapHost.toLowerCase().endsWith(".invalid")
  );
}

function sanitizeHeaderValue(raw: string): string {
  return raw.replace(/[\r\n\0]+/g, " ").trim();
}

function encodeRfc2047Utf8(raw: string): string {
  const clean = sanitizeHeaderValue(raw);
  if (!clean) return "";
  if (/^[\x20-\x7e]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, "utf8").toString("base64")}?=`;
}

function buildDraftRawMime(params: {
  fromName: string;
  fromAddress: string;
  to: EmailAddressEntry[];
  cc: EmailAddressEntry[];
  subject: string;
  textBody: string;
  messageId: string;
  inReplyTo?: string | null;
  references?: string | null;
  dateMs: number;
}): Buffer {
  const fromAddr = sanitizeHeaderValue(params.fromAddress);
  const fromHeader = params.fromName.trim()
    ? `${encodeRfc2047Utf8(params.fromName)} <${fromAddr}>`
    : `<${fromAddr}>`;
  const formatAddrList = (list: EmailAddressEntry[]) =>
    list
      .map((e) => sanitizeHeaderValue(e.address))
      .filter(Boolean)
      .join(", ");

  const headers: string[] = [
    `From: ${fromHeader}`,
    `Date: ${new Date(params.dateMs).toUTCString()}`,
    `Message-ID: ${sanitizeHeaderValue(params.messageId)}`,
    `Subject: ${encodeRfc2047Utf8(params.subject)}`,
  ];

  const toLine = formatAddrList(params.to);
  if (toLine) headers.push(`To: ${toLine}`);
  const ccLine = formatAddrList(params.cc);
  if (ccLine) headers.push(`Cc: ${ccLine}`);
  if (params.inReplyTo) headers.push(`In-Reply-To: ${sanitizeHeaderValue(params.inReplyTo)}`);
  if (params.references) headers.push(`References: ${sanitizeHeaderValue(params.references)}`);

  headers.push("MIME-Version: 1.0");
  headers.push("Content-Type: text/plain; charset=utf-8");
  headers.push("Content-Transfer-Encoding: base64");

  const bodyB64 = Buffer.from(params.textBody || "", "utf8")
    .toString("base64")
    .replace(/.{1,76}/g, "$&\r\n")
    .trimEnd();

  return Buffer.from(`${headers.join("\r\n")}\r\n\r\n${bodyB64}\r\n`, "utf8");
}

/**
 * Best-effort optional helper to synchronize a saved or deleted draft with the account's
 * remote IMAP Drafts folder.
 *
 * - Skips silently for Demo mode / Demo accounts.
 * - Never throws or blocks local draft persistence when offline or when IMAP rejects the request.
 * - Logs strictly redacted diagnostics (never draft subjects, bodies, recipients, or secrets).
 */
export async function syncDraftToRemoteImap(
  draftId: string,
  options: SyncDraftToRemoteImapOptions = {}
): Promise<SyncDraftToRemoteImapResult> {
  const action = options.action ?? "save";
  if (isDemoMode()) {
    return { ok: true, synced: false, skippedReason: "demo_mode" };
  }

  const ctx = getDbContext();
  const draftRow = ctx.db
    .select()
    .from(messages)
    .where(and(eq(messages.id, draftId), eq(messages.folderRole, "drafts")))
    .get();

  const resolvedAccountId = draftRow?.accountId ?? options.accountId;
  if (!resolvedAccountId) {
    return { ok: false, synced: false, skippedReason: "not_found" };
  }

  const account = ctx.db.select().from(accounts).where(eq(accounts.id, resolvedAccountId)).get();
  if (!account) {
    return { ok: false, synced: false, skippedReason: "account_not_found" };
  }
  if (isDemoAccountRow(account)) {
    return { ok: true, synced: false, skippedReason: "demo_account" };
  }

  try {
    if (action === "delete") {
      const targetFolder = options.remoteFolder ?? draftRow?.remoteFolder ?? null;
      const targetUid = options.imapUid ?? draftRow?.imapUid ?? null;
      if (!targetFolder || typeof targetUid !== "number" || !Number.isInteger(targetUid) || targetUid <= 0) {
        return { ok: true, synced: false, skippedReason: "local_only" };
      }

      const res = await deleteDraftMessageFromImap(account, targetFolder, targetUid, {
        allowLoopbackMock: options.allowLoopbackMock,
        tlsExtraCa: options.tlsExtraCa,
        createImapClient: options.createImapClient,
      });

      return {
        ok: true,
        synced: res.deleted,
        remoteFolder: targetFolder,
        imapUid: null,
      };
    }

    if (!draftRow) {
      return { ok: false, synced: false, skippedReason: "not_found" };
    }

    const draftMessageId =
      draftRow.messageId || `<maildock-draft-${draftRow.id}-${crypto.randomBytes(4).toString("hex")}@maildock.local>`;

    const rawMime = buildDraftRawMime({
      fromName: draftRow.fromName || account.displayName,
      fromAddress: draftRow.fromAddress || account.email,
      to: safeParseAddresses(draftRow.toJson),
      cc: safeParseAddresses(draftRow.ccJson),
      subject: draftRow.subject,
      textBody: draftRow.textBody,
      messageId: draftMessageId,
      inReplyTo: draftRow.inReplyTo,
      references: draftRow.referencesHeader,
      dateMs: draftRow.dateMs,
    });

    const appended = await appendDraftMessageToImap(account, rawMime, {
      replaceRemoteFolder: draftRow.imapUid !== null ? draftRow.remoteFolder : null,
      replaceImapUid: draftRow.imapUid,
      messageIdHeader: draftMessageId,
      allowLoopbackMock: options.allowLoopbackMock,
      tlsExtraCa: options.tlsExtraCa,
      createImapClient: options.createImapClient,
    });

    let safeUid: number | null = appended.imapUid;
    if (safeUid !== null) {
      const conflict = ctx.db
        .select({ id: messages.id })
        .from(messages)
        .where(
          and(
            eq(messages.accountId, account.id),
            eq(messages.remoteFolder, appended.remoteFolder),
            eq(messages.imapUid, safeUid),
            ne(messages.id, draftRow.id)
          )
        )
        .get();
      if (conflict) safeUid = null;
    }

    ctx.db
      .update(messages)
      .set({
        remoteFolder: appended.remoteFolder,
        imapUid: safeUid,
        messageId: draftMessageId,
        updatedAt: Date.now(),
      })
      .where(eq(messages.id, draftRow.id))
      .run();

    return {
      ok: true,
      synced: true,
      remoteFolder: appended.remoteFolder,
      imapUid: safeUid,
    };
  } catch (err) {
    const safeReason = formatSafeImapError(err);
    logger.warn("Best-effort remote IMAP draft sync failed; local draft preserved", {
      draftId,
      accountId: account.id,
      action,
      reason: safeReason,
    });
    return {
      ok: false,
      synced: false,
      error: safeReason,
    };
  }
}
