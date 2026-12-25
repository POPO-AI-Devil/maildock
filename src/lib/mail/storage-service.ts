import fs from "node:fs";
import path from "node:path";
import { and, eq, inArray } from "drizzle-orm";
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
    const stat = fs.statSync(filePath);
    return stat.isFile() ? stat.size : 0;
  } catch {
    return 0;
  }
}

function resolveSafeAttachmentFile(attachmentsDir: string, storageKey: string): string | null {
  if (!storageKey) return null;
  const trimmed = storageKey.trim();
  if (!trimmed || trimmed.includes("..") || trimmed.includes("/") || trimmed.includes("\\")) {
    return null;
  }
  const baseKey = path.basename(trimmed);
  if (baseKey !== trimmed) return null;
  const resolvedDir = path.resolve(attachmentsDir);
  const resolvedFile = path.resolve(resolvedDir, baseKey);
  if (!resolvedFile.startsWith(`${resolvedDir}${path.sep}`)) {
    return null;
  }
  return resolvedFile;
}

function scanAttachmentDirFiles(attachmentsDir: string): {
  totalBytes: number;
  fileSizes: Map<string, number>;
} {
  const fileSizes = new Map<string, number>();
  let totalBytes = 0;

  if (!fs.existsSync(attachmentsDir)) {
    return { totalBytes: 0, fileSizes };
  }

  try {
    const entries = fs.readdirSync(attachmentsDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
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

  const attRows = ctx.db
    .select({
      accountId: attachments.accountId,
      size: attachments.size,
      isInline: attachments.isInline,
      storageKey: attachments.storageKey,
    })
    .from(attachments)
    .all();

  const accAttCountMap = new Map<string, number>();
  const accCachedBytesMap = new Map<string, number>();

  let cachedAttachmentsBytes = 0;
  let cachedAttachmentsCount = 0;
  let inlineCachedBytes = 0;
  let nonInlineCachedBytes = 0;

  for (const att of attRows) {
    accAttCountMap.set(att.accountId, (accAttCountMap.get(att.accountId) ?? 0) + 1);
    if (att.storageKey) {
      const baseKey = path.basename(att.storageKey);
      const diskBytes = fileSizes.get(baseKey);
      const effectiveBytes = diskBytes !== undefined ? diskBytes : Math.max(0, att.size);
      cachedAttachmentsCount += 1;
      cachedAttachmentsBytes += effectiveBytes;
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
    inlineCachedBytes,
    nonInlineCachedBytes,
    lruThresholdBytes,
  };
}

export function touchAttachmentLastAccessed(attachmentId: string, accessedAt = Date.now()): void {
  const ctx = getDbContext();
  ctx.db
    .update(attachments)
    .set({ lastAccessedAt: accessedAt })
    .where(eq(attachments.id, attachmentId))
    .run();
}

/**
 * Clears cached attachment files on disk and resets storage_key to NULL without
 * deleting any database rows or remote IMAP messages.
 */
export function purgeAttachmentCache(options: {
  scope?: PurgeCacheScope;
  accountId?: string;
} = {}): PurgeCacheResult {
  const scope: PurgeCacheScope = options.scope === "all" ? "all" : "non_inline";
  const ctx = getDbContext();
  const paths = getStoragePaths();

  const conditions = [eq(attachments.isBlocked, false)];
  if (scope === "non_inline") {
    conditions.push(eq(attachments.isInline, false));
  }
  if (options.accountId) {
    conditions.push(eq(attachments.accountId, options.accountId));
  }

  // Also allow purging blocked rows if any somehow had a storage_key
  const whereExpr = options.accountId
    ? scope === "non_inline"
      ? and(eq(attachments.accountId, options.accountId), eq(attachments.isInline, false))
      : eq(attachments.accountId, options.accountId)
    : scope === "non_inline"
      ? eq(attachments.isInline, false)
      : undefined;

  void conditions;

  const candidates = (
    whereExpr
      ? ctx.db
          .select({
            id: attachments.id,
            storageKey: attachments.storageKey,
            size: attachments.size,
          })
          .from(attachments)
          .where(whereExpr)
          .all()
      : ctx.db
          .select({
            id: attachments.id,
            storageKey: attachments.storageKey,
            size: attachments.size,
          })
          .from(attachments)
          .all()
  ).filter((row): row is { id: string; storageKey: string; size: number } => Boolean(row.storageKey));

  const purgedIds: string[] = [];
  let freedBytes = 0;

  for (const row of candidates) {
    const safeFile = resolveSafeAttachmentFile(paths.attachmentsDir, row.storageKey);
    if (safeFile && fs.existsSync(/*turbopackIgnore: true*/ safeFile)) {
      const diskSize = getFileSizeSafe(safeFile);
      try {
        fs.unlinkSync(/*turbopackIgnore: true*/ safeFile);
        freedBytes += diskSize;
      } catch (err) {
        logger.warn("Failed to unlink cached attachment during purge", {
          attachmentId: row.id,
          err,
        });
        continue;
      }
    }
    purgedIds.push(row.id);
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

  // When purging all cache globally, also sweep unreferenced orphan files inside attachmentsDir
  if (scope === "all" && !options.accountId && fs.existsSync(paths.attachmentsDir)) {
    const remainingKeys = new Set(
      ctx.db
        .select({ storageKey: attachments.storageKey })
        .from(attachments)
        .all()
        .map((r) => r.storageKey)
        .filter((k): k is string => Boolean(k))
    );
    try {
      for (const entry of fs.readdirSync(paths.attachmentsDir, { withFileTypes: true })) {
        if (!entry.isFile() || remainingKeys.has(entry.name)) continue;
        const full = resolveSafeAttachmentFile(paths.attachmentsDir, entry.name);
        if (full) {
          const sz = getFileSizeSafe(full);
          try {
            fs.unlinkSync(full);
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
 * Automatically evicts least-recently-accessed cached attachment files (`last_accessed_at ASC`)
 * whenever total disk usage exceeds 90% of the configured storage quota.
 * Database rows and remote IMAP originals are always preserved.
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
      `SELECT id, storage_key AS storageKey, size, last_accessed_at AS lastAccessedAt, created_at AS createdAt
       FROM attachments
       WHERE storage_key IS NOT NULL AND storage_key != ''
       ORDER BY COALESCE(last_accessed_at, created_at) ASC, created_at ASC, id ASC`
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

    const safeFile = resolveSafeAttachmentFile(paths.attachmentsDir, cand.storageKey);
    if (safeFile && fs.existsSync(/*turbopackIgnore: true*/ safeFile)) {
      const diskSize = getFileSizeSafe(safeFile);
      try {
        fs.unlinkSync(/*turbopackIgnore: true*/ safeFile);
        currentUsedBytes = Math.max(0, currentUsedBytes - diskSize);
        freedBytes += diskSize;
        evictedIds.push(cand.id);
      } catch (err) {
        logger.warn("LRU eviction failed to unlink attachment", { attachmentId: cand.id, err });
      }
    } else {
      // Missing file: clear dangling storage_key anyway
      evictedIds.push(cand.id);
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
