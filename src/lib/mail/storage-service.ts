import fs from "node:fs";
import path from "node:path";
import { eq, inArray } from "drizzle-orm";
import { getDbContext } from "@/db";
import { accounts, attachments } from "@/db/schema";
import { logger } from "@/lib/logger";
import { getStoragePaths } from "@/lib/security/config-isolation";
import {
  getStorageQuotaBytes,
  getStorageQuotaGb,
  type AccountStorageBreakdown,
  type StorageStats,
} from "@/lib/v2-types";

export type StorageAlertLevel = "normal" | "warning" | "critical";
export type PurgeCacheScope = "non_inline" | "all";

export interface StorageStatsReport extends StorageStats {
  alertLevel: StorageAlertLevel;
  mainDbBytes: number;
  walBytes: number;
  shmBytes: number;
  cachedAttachmentsBytes: number;
  cachedAttachmentsCount: number;
  purgeableCacheBytes: number;
  purgeableCacheCount: number;
  localRetainedBytes: number;
  localRetainedCount: number;
  inlineCachedBytes: number;
  nonInlineCachedBytes: number;
  lruThresholdBytes: number;
}

export interface PurgeCacheResult {
  ok: true;
  scope: PurgeCacheScope;
  purgedCount: number;
  freedBytes: number;
  stats: StorageStatsReport;
}

export interface LruEvictionResult {
  evictedCount: number;
  freedBytes: number;
  usedBytesAfter: number;
  evictedIds: string[];
}

export const LRU_HIGH_WATERMARK_RATIO = 0.9;

export function getStorageAlertLevel(usageRatio: number): StorageAlertLevel {
  if (usageRatio >= 0.95) return "critical";
  if (usageRatio >= 0.8) return "warning";
  return "normal";
}

function getFileSizeSafe(filePath: string): number {
  try {
    const stat = fs.lstatSync(/*turbopackIgnore: true*/ filePath);
    return !stat.isSymbolicLink() && stat.isFile() ? stat.size : 0;
  } catch {
    return 0;
  }
}

/**
 * Validates that a storageKey points to a regular, non-symlink file strictly
 * residing inside the canonicalized `attachmentsDir` (`realpathSync` + `lstatSync`).
 */
export function resolveSafeAttachmentPath(
  attachmentsDir: string,
  storageKey: string
): { ok: true; filePath: string } | { ok: false; reason: "invalid" | "symlink" | "missing" } {
  const trimmed = storageKey.trim();
  if (
    !trimmed ||
    trimmed.includes("..") ||
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    path.basename(trimmed) !== trimmed
  ) {
    return { ok: false, reason: "invalid" };
  }

  let realDir: string;
  try {
    realDir = fs.realpathSync(/*turbopackIgnore: true*/ attachmentsDir);
  } catch {
    return { ok: false, reason: "missing" };
  }

  const candidate = path.join(realDir, trimmed);
  let lst: fs.Stats;
  try {
    lst = fs.lstatSync(/*turbopackIgnore: true*/ candidate);
  } catch {
    return { ok: false, reason: "missing" };
  }

  if (lst.isSymbolicLink()) {
    return { ok: false, reason: "symlink" };
  }
  if (!lst.isFile()) {
    return { ok: false, reason: "invalid" };
  }

  let realFile: string;
  try {
    realFile = fs.realpathSync(/*turbopackIgnore: true*/ candidate);
  } catch {
    return { ok: false, reason: "missing" };
  }

  if (!realFile.startsWith(`${realDir}${path.sep}`)) {
    return { ok: false, reason: "invalid" };
  }

  return { ok: true, filePath: realFile };
}

function scanAttachmentDirFiles(attachmentsDir: string): {
  totalBytes: number;
  fileSizes: Map<string, number>;
} {
  const fileSizes = new Map<string, number>();
  let totalBytes = 0;

  if (!fs.existsSync(/*turbopackIgnore: true*/ attachmentsDir)) {
    return { totalBytes: 0, fileSizes };
  }

  try {
    const entries = fs.readdirSync(/*turbopackIgnore: true*/ attachmentsDir, {
      withFileTypes: true,
    });
    for (const entry of entries) {
      if (entry.isSymbolicLink() || !entry.isFile()) continue;
      const fullPath = path.join(attachmentsDir, entry.name);
      const size = getFileSizeSafe(fullPath);
      totalBytes += size;
      fileSizes.set(entry.name, size);
    }
  } catch (err) {
    logger.warn("Failed to scan attachments cache directory", { err });
  }

  return { totalBytes, fileSizes };
}

export function computeStorageStats(): StorageStatsReport {
  const ctx = getDbContext();
  const paths = getStoragePaths();

  const mainDbBytes = getFileSizeSafe(paths.dbPath);
  const walBytes = getFileSizeSafe(`${paths.dbPath}-wal`);
  const shmBytes = getFileSizeSafe(`${paths.dbPath}-shm`);
  const dbBytes = mainDbBytes + walBytes + shmBytes;

  const { totalBytes: attachmentsBytes, fileSizes } = scanAttachmentDirFiles(paths.attachmentsDir);
  const usedBytes = dbBytes + attachmentsBytes;

  const quotaGb = getStorageQuotaGb();
  const quotaBytes = getStorageQuotaBytes();
  const usageRatio = quotaBytes > 0 ? usedBytes / quotaBytes : 0;
  const isOverQuota = usedBytes >= quotaBytes;
  const alertLevel = getStorageAlertLevel(usageRatio);
  const lruThresholdBytes = Math.floor(quotaBytes * LRU_HIGH_WATERMARK_RATIO);

  const accountRows = ctx.db.select().from(accounts).all();
  const msgStatsRows = ctx.sqlite
    .prepare(
      `SELECT
        account_id AS accountId,
        COUNT(*) AS messageCount,
        COALESCE(SUM(
          LENGTH(CAST(COALESCE(text_body, '') AS BLOB)) +
          LENGTH(CAST(COALESCE(raw_html_body, '') AS BLOB)) +
          LENGTH(CAST(COALESCE(subject, '') AS BLOB)) +
          LENGTH(CAST(COALESCE(snippet, '') AS BLOB))
        ), 0) AS estimatedMessageBytes
       FROM messages
       GROUP BY account_id`
    )
    .all() as Array<{
    accountId: string;
    messageCount: number;
    estimatedMessageBytes: number;
  }>;

  const msgStatMap = new Map(msgStatsRows.map((r) => [r.accountId, r]));

  const attRows = ctx.sqlite
    .prepare(
      `SELECT
         a.account_id AS accountId,
         a.size AS size,
         a.is_inline AS isInline,
         a.storage_key AS storageKey,
         m.imap_uid AS imapUid,
         m.folder_role AS folderRole
       FROM attachments a
       INNER JOIN messages m ON a.message_id = m.id`
    )
    .all() as Array<{
    accountId: string;
    size: number;
    isInline: number;
    storageKey: string | null;
    imapUid: number | null;
    folderRole: string;
  }>;

  const accAttCountMap = new Map<string, number>();
  const accCachedBytesMap = new Map<string, number>();

  let cachedAttachmentsBytes = 0;
  let cachedAttachmentsCount = 0;
  let purgeableCacheBytes = 0;
  let purgeableCacheCount = 0;
  let localRetainedBytes = 0;
  let localRetainedCount = 0;
  let inlineCachedBytes = 0;
  let nonInlineCachedBytes = 0;

  for (const att of attRows) {
    accAttCountMap.set(att.accountId, (accAttCountMap.get(att.accountId) ?? 0) + 1);
    if (att.storageKey) {
      const baseKey = path.basename(att.storageKey);
      const diskBytes = fileSizes.get(baseKey);
      if (diskBytes === undefined) {
        continue;
      }
      const effectiveBytes = diskBytes;
      const isPurgeableCache = att.imapUid !== null && att.folderRole !== "drafts";

      cachedAttachmentsCount += 1;
      cachedAttachmentsBytes += effectiveBytes;

      if (isPurgeableCache) {
        purgeableCacheCount += 1;
        purgeableCacheBytes += effectiveBytes;
      } else {
        localRetainedCount += 1;
        localRetainedBytes += effectiveBytes;
      }

      if (att.isInline) {
        inlineCachedBytes += effectiveBytes;
      } else {
        nonInlineCachedBytes += effectiveBytes;
      }
      accCachedBytesMap.set(
        att.accountId,
        (accCachedBytesMap.get(att.accountId) ?? 0) + effectiveBytes
      );
    }
  }

  let totalMessages = 0;
  const accountBreakdowns: AccountStorageBreakdown[] = accountRows.map((acc) => {
    const m = msgStatMap.get(acc.id);
    const messageCount = Number(m?.messageCount ?? 0);
    const estimatedMessageBytes = Number(m?.estimatedMessageBytes ?? 0);
    const attachmentCount = accAttCountMap.get(acc.id) ?? 0;
    const attachmentBytes = accCachedBytesMap.get(acc.id) ?? 0;
    totalMessages += messageCount;
    return {
      accountId: acc.id,
      email: acc.email,
      displayName: acc.displayName,
      provider: acc.provider,
      messageCount,
      attachmentCount,
      attachmentBytes,
      estimatedMessageBytes,
      totalBytes: estimatedMessageBytes + attachmentBytes,
    };
  });

  accountBreakdowns.sort((a, b) => b.totalBytes - a.totalBytes);

  return {
    quotaGb,
    quotaBytes,
    usedBytes,
    dbBytes,
    attachmentsBytes,
    usageRatio,
    isOverQuota,
    totalMessages,
    totalAttachments: attRows.length,
    accounts: accountBreakdowns,
    computedAt: Date.now(),
    alertLevel,
    mainDbBytes,
    walBytes,
    shmBytes,
    cachedAttachmentsBytes,
    cachedAttachmentsCount,
    purgeableCacheBytes,
    purgeableCacheCount,
    localRetainedBytes,
    localRetainedCount,
    inlineCachedBytes,
    nonInlineCachedBytes,
    lruThresholdBytes,
  };
}

export const getStorageStats = computeStorageStats;

export function touchAttachmentLastAccessed(attachmentId: string, accessedAt = Date.now()): void {
  const ctx = getDbContext();
  ctx.db
    .update(attachments)
    .set({ lastAccessedAt: accessedAt })
    .where(eq(attachments.id, attachmentId))
    .run();
}

/**
 * Clears ONLY re-fetchable IMAP cached attachment files (`m.imap_uid IS NOT NULL AND m.folder_role != 'drafts'`)
 * and resets `storage_key` to NULL. Local-only sent (`imap_uid IS NULL`) and draft attachments,
 * database records, and remote IMAP originals are NEVER deleted.
 */
export function purgeAttachmentCache(options: {
  scope?: PurgeCacheScope;
  accountId?: string;
} = {}): PurgeCacheResult {
  const scope: PurgeCacheScope = options.scope === "all" ? "all" : "non_inline";
  const ctx = getDbContext();
  const paths = getStoragePaths();

  const whereParts = [
    "a.storage_key IS NOT NULL",
    "a.storage_key != ''",
    "m.imap_uid IS NOT NULL",
    "m.folder_role != 'drafts'",
  ];
  const sqlParams: unknown[] = [];

  if (scope === "non_inline") {
    whereParts.push("a.is_inline = 0");
  }
  if (options.accountId) {
    whereParts.push("a.account_id = ?");
    sqlParams.push(options.accountId);
  }

  const candidates = ctx.sqlite
    .prepare(
      `SELECT a.id AS id, a.storage_key AS storageKey, a.size AS size
       FROM attachments a
       INNER JOIN messages m ON a.message_id = m.id
       WHERE ${whereParts.join(" AND ")}`
    )
    .all(...sqlParams) as Array<{ id: string; storageKey: string; size: number }>;

  const purgedIds: string[] = [];
  let freedBytes = 0;

  for (const row of candidates) {
    const resolved = resolveSafeAttachmentPath(paths.attachmentsDir, row.storageKey);
    if (!resolved.ok) {
      if (resolved.reason === "missing") {
        // File already missing on disk: clear dangling storage_key
        purgedIds.push(row.id);
      } else {
        logger.warn("Skipped unsafe attachment path during cache purge", {
          attachmentId: row.id,
          reason: resolved.reason,
        });
      }
      continue;
    }

    const diskSize = getFileSizeSafe(resolved.filePath);
    try {
      fs.unlinkSync(/*turbopackIgnore: true*/ resolved.filePath);
      freedBytes += diskSize;
      purgedIds.push(row.id);
    } catch (err) {
      logger.warn("Failed to unlink cached attachment during purge", {
        attachmentId: row.id,
        err,
      });
    }
  }

  if (purgedIds.length > 0) {
    ctx.sqlite.transaction(() => {
      const chunkSize = 400;
      for (let i = 0; i < purgedIds.length; i += chunkSize) {
        const chunk = purgedIds.slice(i, i + chunkSize);
        ctx.db
          .update(attachments)
          .set({ storageKey: null, lastAccessedAt: null })
          .where(inArray(attachments.id, chunk))
          .run();
      }
    })();
  }

  // When purging all cache globally, sweep ONLY unreferenced orphan files (never retained sent/draft keys!)
  if (
    scope === "all" &&
    !options.accountId &&
    fs.existsSync(/*turbopackIgnore: true*/ paths.attachmentsDir)
  ) {
    const remainingKeys = new Set(
      ctx.db
        .select({ storageKey: attachments.storageKey })
        .from(attachments)
        .all()
        .map((r) => r.storageKey)
        .filter((k): k is string => Boolean(k))
    );
    try {
      for (const entry of fs.readdirSync(/*turbopackIgnore: true*/ paths.attachmentsDir, {
        withFileTypes: true,
      })) {
        if (entry.isSymbolicLink() || !entry.isFile() || remainingKeys.has(entry.name)) continue;
        const resolved = resolveSafeAttachmentPath(paths.attachmentsDir, entry.name);
        if (resolved.ok) {
          const sz = getFileSizeSafe(resolved.filePath);
          try {
            fs.unlinkSync(/*turbopackIgnore: true*/ resolved.filePath);
            freedBytes += sz;
          } catch {
            // Ignore unlink failure
          }
        }
      }
    } catch {
      // Ignore directory sweep errors
    }
  }

  const stats = computeStorageStats();
  logger.info("Attachment cache purged", {
    scope,
    accountId: options.accountId ?? null,
    purgedCount: purgedIds.length,
    freedBytes,
  });

  return {
    ok: true,
    scope,
    purgedCount: purgedIds.length,
    freedBytes,
    stats,
  };
}

/**
 * Automatically evicts least-recently-accessed re-fetchable IMAP cached files
 * (`m.imap_uid IS NOT NULL AND m.folder_role != 'drafts'`, ordered by `last_accessed_at ASC`)
 * whenever total disk usage exceeds 90% of the configured storage quota.
 * Local-only sent/draft attachments, database rows, and remote IMAP originals are always preserved.
 */
export function evictAttachmentsLruIfNeeded(options: {
  excludeIds?: string[];
  thresholdRatio?: number;
} = {}): LruEvictionResult {
  const thresholdRatio = options.thresholdRatio ?? LRU_HIGH_WATERMARK_RATIO;
  const statsBefore = computeStorageStats();
  const thresholdBytes = Math.floor(statsBefore.quotaBytes * thresholdRatio);

  if (statsBefore.usedBytes <= thresholdBytes) {
    return {
      evictedCount: 0,
      freedBytes: 0,
      usedBytesAfter: statsBefore.usedBytes,
      evictedIds: [],
    };
  }

  const ctx = getDbContext();
  const paths = getStoragePaths();
  const excluded = new Set(options.excludeIds ?? []);

  const orderedCandidates = ctx.sqlite
    .prepare(
      `SELECT
         a.id AS id,
         a.storage_key AS storageKey,
         a.size AS size,
         a.last_accessed_at AS lastAccessedAt,
         a.created_at AS createdAt
       FROM attachments a
       INNER JOIN messages m ON a.message_id = m.id
       WHERE a.storage_key IS NOT NULL
         AND a.storage_key != ''
         AND m.imap_uid IS NOT NULL
         AND m.folder_role != 'drafts'
       ORDER BY COALESCE(a.last_accessed_at, a.created_at) ASC, a.created_at ASC, a.id ASC`
    )
    .all() as Array<{
    id: string;
    storageKey: string;
    size: number;
    lastAccessedAt: number | null;
    createdAt: number;
  }>;

  let currentUsedBytes = statsBefore.usedBytes;
  let freedBytes = 0;
  const evictedIds: string[] = [];

  for (const cand of orderedCandidates) {
    if (currentUsedBytes <= thresholdBytes) break;
    if (excluded.has(cand.id)) continue;

    const resolved = resolveSafeAttachmentPath(paths.attachmentsDir, cand.storageKey);
    if (!resolved.ok) {
      if (resolved.reason === "missing") {
        evictedIds.push(cand.id);
      } else {
        logger.warn("LRU eviction skipped unsafe attachment path", {
          attachmentId: cand.id,
          reason: resolved.reason,
        });
      }
      continue;
    }

    const diskSize = getFileSizeSafe(resolved.filePath);
    try {
      fs.unlinkSync(/*turbopackIgnore: true*/ resolved.filePath);
      currentUsedBytes = Math.max(0, currentUsedBytes - diskSize);
      freedBytes += diskSize;
      evictedIds.push(cand.id);
    } catch (err) {
      logger.warn("LRU eviction failed to unlink attachment", { attachmentId: cand.id, err });
    }
  }

  if (evictedIds.length > 0) {
    ctx.sqlite.transaction(() => {
      const chunkSize = 400;
      for (let i = 0; i < evictedIds.length; i += chunkSize) {
        const chunk = evictedIds.slice(i, i + chunkSize);
        ctx.db
          .update(attachments)
          .set({ storageKey: null, lastAccessedAt: null })
          .where(inArray(attachments.id, chunk))
          .run();
      }
    })();

    logger.info("LRU attachment cache eviction completed", {
      evictedCount: evictedIds.length,
      freedBytes,
      thresholdBytes,
    });
  }

  const statsAfter = computeStorageStats();
  return {
    evictedCount: evictedIds.length,
    freedBytes,
    usedBytesAfter: statsAfter.usedBytes,
    evictedIds,
  };
}
