import { eq } from "drizzle-orm";
import { getDbContext } from "@/db";
import { appSettings } from "@/db/schema";
import { isDemoMode } from "@/lib/demo-mode";
import { logger, redactString } from "@/lib/logger";
import { listAccounts } from "./account-service";
import { formatSafeImapError, syncAccount, type SyncAccountOptions } from "./imap-sync";
import { processDueScheduledSends } from "./scheduled-send-service";
import type { SendMailOptions } from "./smtp-send";

export const SYNC_INTERVAL_SETTING_KEY = "sync_interval_minutes";
export const ALLOWED_SYNC_INTERVAL_MINUTES = [0, 1, 3, 5, 10] as const;
export type SyncIntervalMinutes = (typeof ALLOWED_SYNC_INTERVAL_MINUTES)[number];
export const DEFAULT_SYNC_INTERVAL_MINUTES: SyncIntervalMinutes = 3;
export const MAX_SYNC_BACKOFF_MS = 60 * 60 * 1000; // 1 hour max backoff
export const SCHEDULED_SEND_CHECK_INTERVAL_MS = 60_000; // 1 minute lightweight scheduled-send check

const ALLOWED_INTERVAL_SET = new Set<number>(ALLOWED_SYNC_INTERVAL_MINUTES);

export interface SyncSchedulerStatus {
  syncIntervalMinutes: SyncIntervalMinutes;
  enabled: boolean;
  running: boolean;
  isTicking: boolean;
  consecutiveFailures: number;
  nextRunAt: number | null;
  lastRunAt: number | null;
  lastSuccessAt: number | null;
  lastError: string | null;
  backoffMs: number;
}

export interface SyncTickAccountResult {
  accountId: string;
  email: string;
  ok: boolean;
  error?: string;
}

export interface ScheduledSendTickReport {
  processed: number;
  sent: number;
  failed: number;
}

export interface SyncTickReport {
  skipped: boolean;
  results: SyncTickAccountResult[];
  consecutiveFailures: number;
  backoffMs: number;
  scheduledSends?: ScheduledSendTickReport;
}

interface SchedulerInternalState {
  timer: ReturnType<typeof setTimeout> | null;
  scheduledSendTimer: ReturnType<typeof setTimeout> | null;
  running: boolean;
  scheduledSendRunning: boolean;
  inFlightTick: Promise<SyncTickReport> | null;
  inFlightScheduledSendTick: Promise<ScheduledSendTickReport> | null;
  consecutiveFailures: number;
  nextRunAt: number | null;
  lastRunAt: number | null;
  lastSuccessAt: number | null;
  lastError: string | null;
  backoffMs: number;
  accountFailures: Map<string, number>;
}

const GLOBAL_KEY = "__maildockSyncSchedulerState";

function getSchedulerState(): SchedulerInternalState {
  const g = globalThis as unknown as Record<string, SchedulerInternalState | undefined>;
  if (!g[GLOBAL_KEY]) {
    g[GLOBAL_KEY] = {
      timer: null,
      scheduledSendTimer: null,
      running: false,
      scheduledSendRunning: false,
      inFlightTick: null,
      inFlightScheduledSendTick: null,
      consecutiveFailures: 0,
      nextRunAt: null,
      lastRunAt: null,
      lastSuccessAt: null,
      lastError: null,
      backoffMs: 0,
      accountFailures: new Map(),
    };
  }
  return g[GLOBAL_KEY]!;
}

export function isValidSyncIntervalMinutes(val: unknown): val is SyncIntervalMinutes {
  return typeof val === "number" && Number.isInteger(val) && ALLOWED_INTERVAL_SET.has(val);
}

export function parseSyncIntervalSettingJson(valueJson: string): SyncIntervalMinutes {
  try {
    const parsed = JSON.parse(valueJson) as unknown;
    if (isValidSyncIntervalMinutes(parsed)) {
      return parsed;
    }
    if (
      parsed &&
      typeof parsed === "object" &&
      "syncIntervalMinutes" in parsed &&
      isValidSyncIntervalMinutes((parsed as { syncIntervalMinutes: unknown }).syncIntervalMinutes)
    ) {
      return (parsed as { syncIntervalMinutes: SyncIntervalMinutes }).syncIntervalMinutes;
    }
  } catch {
    // Fallback to default
  }
  return DEFAULT_SYNC_INTERVAL_MINUTES;
}

export function getSyncIntervalMinutes(): SyncIntervalMinutes {
  const ctx = getDbContext();
  const row = ctx.db
    .select()
    .from(appSettings)
    .where(eq(appSettings.key, SYNC_INTERVAL_SETTING_KEY))
    .get();
  if (!row) {
    return DEFAULT_SYNC_INTERVAL_MINUTES;
  }
  return parseSyncIntervalSettingJson(row.valueJson);
}

export function computeSyncBackoffDelayMs(
  intervalMinutes: SyncIntervalMinutes,
  consecutiveFailures: number
): number {
  if (intervalMinutes <= 0) return 0;
  const baseMs = intervalMinutes * 60_000;
  if (consecutiveFailures <= 0) return baseMs;
  const exponent = Math.min(consecutiveFailures, 5);
  return Math.min(baseMs * Math.pow(2, exponent), MAX_SYNC_BACKOFF_MS);
}

function clearTimer(state: SchedulerInternalState): void {
  if (state.timer) {
    clearTimeout(state.timer);
    state.timer = null;
  }
}

function clearScheduledSendTimer(state: SchedulerInternalState): void {
  if (state.scheduledSendTimer) {
    clearTimeout(state.scheduledSendTimer);
    state.scheduledSendTimer = null;
  }
}

function scheduleNextScheduledSendTimer(state: SchedulerInternalState): void {
  clearScheduledSendTimer(state);
  if (!state.scheduledSendRunning) return;

  const timer = setTimeout(() => {
    void runScheduledSendTick().finally(() => {
      const latest = getSchedulerState();
      if (latest.scheduledSendRunning) {
        scheduleNextScheduledSendTimer(latest);
      }
    });
  }, SCHEDULED_SEND_CHECK_INTERVAL_MS);

  timer.unref?.();
  state.scheduledSendTimer = timer;
}

function scheduleNextTimer(state: SchedulerInternalState, interval: SyncIntervalMinutes): void {
  clearTimer(state);
  if (!state.running || interval <= 0) {
    state.nextRunAt = null;
    return;
  }

  const delayMs = computeSyncBackoffDelayMs(interval, state.consecutiveFailures);
  state.backoffMs = state.consecutiveFailures > 0 ? delayMs : 0;
  state.nextRunAt = Date.now() + delayMs;

  const timer = setTimeout(() => {
    void runScheduledSyncTick().finally(() => {
      const latest = getSchedulerState();
      if (latest.running) {
        const nextInterval = getSyncIntervalMinutes();
        scheduleNextTimer(latest, nextInterval);
      }
    });
  }, delayMs);

  timer.unref?.();
  state.timer = timer;
}

export function getSyncSchedulerStatus(): SyncSchedulerStatus {
  const state = getSchedulerState();
  const syncIntervalMinutes = getSyncIntervalMinutes();
  return {
    syncIntervalMinutes,
    enabled: syncIntervalMinutes > 0,
    running: state.running && syncIntervalMinutes > 0,
    isTicking: state.inFlightTick !== null,
    consecutiveFailures: state.consecutiveFailures,
    nextRunAt: state.running && syncIntervalMinutes > 0 ? state.nextRunAt : null,
    lastRunAt: state.lastRunAt,
    lastSuccessAt: state.lastSuccessAt,
    lastError: state.lastError,
    backoffMs: state.backoffMs,
  };
}

export function setSyncIntervalMinutes(
  minutes: SyncIntervalMinutes,
  options: { applySchedule?: boolean; forceStartInTest?: boolean } = {}
): SyncSchedulerStatus {
  if (!isValidSyncIntervalMinutes(minutes)) {
    throw new Error("自动同步间隔仅支持 0（关闭）、1、3、5 或 10 分钟。");
  }

  const ctx = getDbContext();
  const now = Date.now();
  const valueJson = JSON.stringify(minutes);

  ctx.sqlite
    .prepare(
      `INSERT INTO app_settings (key, value_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         value_json = excluded.value_json,
         updated_at = excluded.updated_at`
    )
    .run(SYNC_INTERVAL_SETTING_KEY, valueJson, now);

  const state = getSchedulerState();
  state.consecutiveFailures = 0;
  state.backoffMs = 0;
  state.lastError = null;
  state.accountFailures.clear();

  const isTestEnv = process.env.NODE_ENV === "test" || Boolean(process.env.VITEST);

  if (minutes === 0 || isDemoMode()) {
    clearTimer(state);
    state.running = false;
    state.nextRunAt = null;
  } else if (options.applySchedule !== false && (state.running || !isTestEnv || options.forceStartInTest)) {
    startSyncScheduler({ forceStartInTest: options.forceStartInTest });
  }

  return getSyncSchedulerStatus();
}

/**
 * Single-flight guarded background check for due scheduled sends.
 * Isolates exceptions so scheduled-send failures never disrupt sync ticks or timers.
 */
export async function runScheduledSendTick(options: {
  processFn?: typeof processDueScheduledSends;
  nowMs?: number;
  limit?: number;
  sendOptions?: SendMailOptions;
} = {}): Promise<ScheduledSendTickReport> {
  if (isDemoMode()) {
    return { processed: 0, sent: 0, failed: 0 };
  }

  const state = getSchedulerState();
  if (state.inFlightScheduledSendTick) {
    return state.inFlightScheduledSendTick;
  }

  const processFn = options.processFn ?? processDueScheduledSends;
  const task = (async (): Promise<ScheduledSendTickReport> => {
    try {
      const res = await processFn({
        nowMs: options.nowMs,
        limit: options.limit,
        sendOptions: options.sendOptions,
      });
      if (res.processed > 0) {
        logger.info("Processed due scheduled sends", {
          processed: res.processed,
          sent: res.sent,
          failed: res.failed,
        });
      }
      return {
        processed: res.processed,
        sent: res.sent,
        failed: res.failed,
      };
    } catch (err) {
      logger.warn("Scheduled send tick failed", {
        error: redactString(err instanceof Error ? err.message : String(err)),
      });
      return { processed: 0, sent: 0, failed: 0 };
    }
  })().finally(() => {
    state.inFlightScheduledSendTick = null;
  });

  state.inFlightScheduledSendTick = task;
  return task;
}

export async function runScheduledSyncTick(options: {
  syncAccountFn?: (accountId: string, syncOpts?: SyncAccountOptions) => Promise<unknown>;
  syncOptions?: SyncAccountOptions;
  processScheduledSends?: boolean;
  processScheduledSendsFn?: typeof processDueScheduledSends;
  sendOptions?: SendMailOptions;
} = {}): Promise<SyncTickReport> {
  const state = getSchedulerState();
  if (isDemoMode()) {
    return {
      skipped: true,
      results: [],
      consecutiveFailures: state.consecutiveFailures,
      backoffMs: state.backoffMs,
    };
  }
  if (state.inFlightTick) {
    return state.inFlightTick;
  }

  const syncFn = options.syncAccountFn ?? syncAccount;

  const task = (async (): Promise<SyncTickReport> => {
    const enabledAccounts = listAccounts().filter((a) => a.enabled);
    const interval = getSyncIntervalMinutes();
    state.lastRunAt = Date.now();

    const runDueSends = () =>
      options.processScheduledSends === false
        ? Promise.resolve(undefined)
        : runScheduledSendTick({
            processFn: options.processScheduledSendsFn,
            sendOptions: options.sendOptions,
          });

    if (enabledAccounts.length === 0) {
      state.consecutiveFailures = 0;
      state.backoffMs = 0;
      state.lastError = null;
      state.lastSuccessAt = Date.now();
      const scheduledSends = await runDueSends();
      return {
        skipped: false,
        results: [],
        consecutiveFailures: 0,
        backoffMs: 0,
        ...(scheduledSends ? { scheduledSends } : {}),
      };
    }

    const settled = await Promise.allSettled(
      enabledAccounts.map((acc) => syncFn(acc.id, options.syncOptions))
    );

    const results: SyncTickAccountResult[] = [];
    let successCount = 0;
    let firstError: string | null = null;

    for (let i = 0; i < settled.length; i++) {
      const acc = enabledAccounts[i]!;
      const outcome = settled[i]!;
      if (outcome.status === "fulfilled") {
        successCount += 1;
        state.accountFailures.delete(acc.id);
        results.push({ accountId: acc.id, email: acc.email, ok: true });
      } else {
        const safeErr = formatSafeImapError(outcome.reason);
        if (!firstError) firstError = `${acc.email}: ${safeErr}`;
        state.accountFailures.set(acc.id, (state.accountFailures.get(acc.id) ?? 0) + 1);
        results.push({ accountId: acc.id, email: acc.email, ok: false, error: safeErr });
      }
    }

    if (successCount === enabledAccounts.length) {
      state.consecutiveFailures = 0;
      state.backoffMs = 0;
      state.lastError = null;
      state.lastSuccessAt = Date.now();
    } else if (successCount === 0) {
      state.consecutiveFailures += 1;
      state.lastError = firstError;
      state.backoffMs = computeSyncBackoffDelayMs(
        interval > 0 ? interval : DEFAULT_SYNC_INTERVAL_MINUTES,
        state.consecutiveFailures
      );
      logger.warn("Scheduled sync tick failed for all enabled accounts; applying backoff", {
        consecutiveFailures: state.consecutiveFailures,
        backoffMs: state.backoffMs,
        error: firstError,
      });
    } else {
      // Partial success: keep scheduler healthy while recording partial failure notice
      state.consecutiveFailures = 0;
      state.backoffMs = 0;
      state.lastError = firstError;
      state.lastSuccessAt = Date.now();
    }

    const scheduledSends = await runDueSends();

    return {
      skipped: false,
      results,
      consecutiveFailures: state.consecutiveFailures,
      backoffMs: state.backoffMs,
      ...(scheduledSends ? { scheduledSends } : {}),
    };
  })().finally(() => {
    state.inFlightTick = null;
  });

  state.inFlightTick = task;
  return task;
}

export function startSyncScheduler(options: { forceStartInTest?: boolean } = {}): SyncSchedulerStatus {
  const state = getSchedulerState();
  if (isDemoMode()) {
    clearTimer(state);
    clearScheduledSendTimer(state);
    state.running = false;
    state.scheduledSendRunning = false;
    state.nextRunAt = null;
    return getSyncSchedulerStatus();
  }
  const isTestEnv = process.env.NODE_ENV === "test" || Boolean(process.env.VITEST);

  if (!isTestEnv || options.forceStartInTest) {
    state.scheduledSendRunning = true;
    if (!state.scheduledSendTimer) {
      scheduleNextScheduledSendTimer(state);
    }
  }

  const interval = getSyncIntervalMinutes();
  if (interval <= 0) {
    clearTimer(state);
    state.running = false;
    state.nextRunAt = null;
    return getSyncSchedulerStatus();
  }

  state.running = true;
  scheduleNextTimer(state, interval);
  logger.info("Background sync scheduler started", {
    syncIntervalMinutes: interval,
    nextRunAt: state.nextRunAt,
  });
  return getSyncSchedulerStatus();
}

export function stopSyncScheduler(): void {
  const state = getSchedulerState();
  clearTimer(state);
  clearScheduledSendTimer(state);
  state.running = false;
  state.scheduledSendRunning = false;
  state.nextRunAt = null;
}

export function resetSyncSchedulerForTest(): void {
  const state = getSchedulerState();
  clearTimer(state);
  clearScheduledSendTimer(state);
  state.running = false;
  state.scheduledSendRunning = false;
  state.inFlightTick = null;
  state.inFlightScheduledSendTick = null;
  state.consecutiveFailures = 0;
  state.nextRunAt = null;
  state.lastRunAt = null;
  state.lastSuccessAt = null;
  state.lastError = null;
  state.backoffMs = 0;
  state.accountFailures.clear();
}
