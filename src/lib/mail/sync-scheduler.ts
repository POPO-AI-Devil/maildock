import { eq } from "drizzle-orm";
import { getDbContext } from "@/db";
import { appSettings } from "@/db/schema";
import { isDemoMode } from "@/lib/demo-mode";
import { logger, redactString } from "@/lib/logger";
import {
  DEFAULT_EXCLUDED_FOLDER_ROLES,
  dispatchNewMailNotifications,
  type DispatchNotificationsOptions,
  type DispatchNotificationsReport,
  type NotificationMailItem,
} from "@/lib/notifications/dispatcher";
import { publishRealtimeEvent } from "@/lib/realtime/event-bus";
import { listAccounts } from "./account-service";
import { formatSafeImapError, syncAccount, type SyncAccountOptions } from "./imap-sync";
import { processDueScheduledSends } from "./scheduled-send-service";
import type { SendMailOptions } from "./smtp-send";

export const SYNC_INTERVAL_SETTING_KEY = "sync_interval_minutes";
export const IMAP_IDLE_SETTING_KEY = "imap_idle_enabled";
export const ALLOWED_SYNC_INTERVAL_MINUTES = [0, 1, 3, 5, 10] as const;
export type SyncIntervalMinutes = (typeof ALLOWED_SYNC_INTERVAL_MINUTES)[number];
export const DEFAULT_SYNC_INTERVAL_MINUTES: SyncIntervalMinutes = 3;
export const MAX_SYNC_BACKOFF_MS = 60 * 60 * 1000; // 1 hour max backoff
export const SCHEDULED_SEND_CHECK_INTERVAL_MS = 60_000; // 1 minute lightweight scheduled-send check
export const IMAP_IDLE_WAKE_INTERVAL_MS = 30_000; // 30s lightweight IDLE wake check
export const HISTORICAL_NOTIFY_WINDOW_MS = 24 * 60 * 60 * 1000; // Skip historical backfill older than 24h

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
  imapIdleEnabled: boolean;
  imapIdleActive: boolean;
}

export interface ImapIdleAccountWakeState {
  accountId: string;
  consecutiveFailures: number;
  nextWakeAt: number;
  lastWakeAt: number | null;
  inFlight: boolean;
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
  imapIdleTimer: ReturnType<typeof setTimeout> | null;
  running: boolean;
  scheduledSendRunning: boolean;
  imapIdleActive: boolean;
  inFlightTick: Promise<SyncTickReport> | null;
  inFlightScheduledSendTick: Promise<ScheduledSendTickReport> | null;
  consecutiveFailures: number;
  nextRunAt: number | null;
  lastRunAt: number | null;
  lastSuccessAt: number | null;
  lastError: string | null;
  backoffMs: number;
  accountFailures: Map<string, number>;
  idleAccountStates: Map<string, ImapIdleAccountWakeState>;
  inFlightIdleAccounts: Set<string>;
  lastNotifiedRowId: Map<string, number>;
}

const GLOBAL_KEY = "__maildockSyncSchedulerState";

function getSchedulerState(): SchedulerInternalState {
  const g = globalThis as unknown as Record<string, SchedulerInternalState | undefined>;
  if (!g[GLOBAL_KEY]) {
    g[GLOBAL_KEY] = {
      timer: null,
      scheduledSendTimer: null,
      imapIdleTimer: null,
      running: false,
      scheduledSendRunning: false,
      imapIdleActive: false,
      inFlightTick: null,
      inFlightScheduledSendTick: null,
      consecutiveFailures: 0,
      nextRunAt: null,
      lastRunAt: null,
      lastSuccessAt: null,
      lastError: null,
      backoffMs: 0,
      accountFailures: new Map(),
      idleAccountStates: new Map(),
      inFlightIdleAccounts: new Set(),
      lastNotifiedRowId: new Map(),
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

export function parseImapIdleSettingJson(
  valueJson: string,
  options: { allowGenericEnabled?: boolean } = {}
): boolean {
  const allowGenericEnabled = options.allowGenericEnabled !== false;
  try {
    const parsed = JSON.parse(valueJson) as unknown;
    if (typeof parsed === "boolean") return parsed;
    if (parsed === "true" || parsed === 1) return true;
    if (parsed && typeof parsed === "object") {
      const obj = parsed as Record<string, unknown>;
      // Explicit IDLE keys always take priority over any generic `enabled` flag
      if (typeof obj.imapIdleEnabled === "boolean") return obj.imapIdleEnabled;
      if (typeof obj.imap_idle_enabled === "boolean") return obj.imap_idle_enabled;
      if (allowGenericEnabled && typeof obj.enabled === "boolean") return obj.enabled;
    }
  } catch {
    // Fallback to false
  }
  return false;
}

export function getImapIdleEnabled(): boolean {
  const ctx = getDbContext();
  const row = ctx.db
    .select()
    .from(appSettings)
    .where(eq(appSettings.key, IMAP_IDLE_SETTING_KEY))
    .get();
  if (row) {
    return parseImapIdleSettingJson(row.valueJson, { allowGenericEnabled: true });
  }
  // Fallback to shared preferences JSON (never match unrelated generic `enabled` key)
  const prefRow = ctx.db
    .select()
    .from(appSettings)
    .where(eq(appSettings.key, "preferences"))
    .get();
  if (prefRow) {
    return parseImapIdleSettingJson(prefRow.valueJson, { allowGenericEnabled: false });
  }
  return false;
}

export function isImapIdleAllowedInRuntime(): boolean {
  if (isDemoMode()) return false;
  if (process.env.NODE_ENV === "test" || Boolean(process.env.VITEST)) return false;
  return true;
}

export function computeImapIdleAccountBackoffMs(consecutiveFailures: number): number {
  if (consecutiveFailures <= 0) return IMAP_IDLE_WAKE_INTERVAL_MS;
  const exponent = Math.min(consecutiveFailures, 6);
  return Math.min(IMAP_IDLE_WAKE_INTERVAL_MS * Math.pow(2, exponent), MAX_SYNC_BACKOFF_MS);
}

export function getImapIdleAccountStates(): ImapIdleAccountWakeState[] {
  const state = getSchedulerState();
  return Array.from(state.idleAccountStates.values()).map((s) => ({
    ...s,
    inFlight: state.inFlightIdleAccounts.has(s.accountId),
  }));
}

function clearImapIdleTimer(state: SchedulerInternalState): void {
  if (state.imapIdleTimer) {
    clearTimeout(state.imapIdleTimer);
    state.imapIdleTimer = null;
  }
}

function scheduleNextImapIdleTimer(state: SchedulerInternalState): void {
  clearImapIdleTimer(state);
  if (!state.imapIdleActive || !isImapIdleAllowedInRuntime() || !getImapIdleEnabled()) {
    state.imapIdleActive = false;
    return;
  }

  const timer = setTimeout(() => {
    void runImapIdleWakeCycle().finally(() => {
      const latest = getSchedulerState();
      if (latest.imapIdleActive && isImapIdleAllowedInRuntime() && getImapIdleEnabled()) {
        scheduleNextImapIdleTimer(latest);
      } else {
        latest.imapIdleActive = false;
      }
    });
  }, IMAP_IDLE_WAKE_INTERVAL_MS);

  timer.unref?.();
  state.imapIdleTimer = timer;
}

export function setImapIdleEnabled(
  enabled: boolean,
  options: { applySchedule?: boolean } = {}
): SyncSchedulerStatus {
  const ctx = getDbContext();
  const now = Date.now();
  const valueJson = JSON.stringify(Boolean(enabled));

  ctx.sqlite
    .prepare(
      `INSERT INTO app_settings (key, value_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         value_json = excluded.value_json,
         updated_at = excluded.updated_at`
    )
    .run(IMAP_IDLE_SETTING_KEY, valueJson, now);

  const state = getSchedulerState();
  if (!enabled || !isImapIdleAllowedInRuntime()) {
    clearImapIdleTimer(state);
    state.imapIdleActive = false;
  } else if (options.applySchedule !== false) {
    state.imapIdleActive = true;
    scheduleNextImapIdleTimer(state);
  }

  return getSyncSchedulerStatus();
}

interface NewlyInsertedMessageRow {
  rowid: number;
  id: string;
  account_id: string;
  folder_role: string;
  from_name: string;
  from_address: string;
  subject: string;
  date_ms: number;
  is_read: number;
  is_starred: number;
}

function getMaxMessageRowIdForAccount(accountId: string): number {
  const ctx = getDbContext();
  const row = ctx.sqlite
    .prepare("SELECT COALESCE(MAX(rowid), 0) AS maxRowId FROM messages WHERE account_id = ?")
    .get(accountId) as { maxRowId?: number } | undefined;
  return typeof row?.maxRowId === "number" ? row.maxRowId : 0;
}

function queryNewlyInsertedMessages(
  accountId: string,
  afterRowId: number
): NewlyInsertedMessageRow[] {
  const ctx = getDbContext();
  return ctx.sqlite
    .prepare(
      `SELECT rowid, id, account_id, folder_role, from_name, from_address, subject, date_ms, is_read, is_starred
       FROM messages
       WHERE account_id = ? AND rowid > ?
       ORDER BY date_ms DESC
       LIMIT 50`
    )
    .all(accountId, afterRowId) as NewlyInsertedMessageRow[];
}

function advanceAccountNotifiedWatermark(
  state: SchedulerInternalState,
  accountId: string,
  rows: NewlyInsertedMessageRow[]
): void {
  let maxRowId = state.lastNotifiedRowId.get(accountId) ?? 0;
  for (const row of rows) {
    if (typeof row.rowid === "number" && row.rowid > maxRowId) {
      maxRowId = row.rowid;
    }
  }
  if (maxRowId > 0) {
    state.lastNotifiedRowId.set(accountId, maxRowId);
  }
}

function extractReportedSyncedCount(value: unknown): number {
  if (
    value &&
    typeof value === "object" &&
    "syncedMessages" in value &&
    typeof (value as { syncedMessages: unknown }).syncedMessages === "number" &&
    Number.isFinite((value as { syncedMessages: number }).syncedMessages)
  ) {
    return Math.max(0, Math.trunc((value as { syncedMessages: number }).syncedMessages));
  }
  return 0;
}

function buildNotifiableItemsFromRows(
  rows: NewlyInsertedMessageRow[],
  accountEmail: string,
  nowMs: number,
  historicalWindowMs: number = HISTORICAL_NOTIFY_WINDOW_MS
): NotificationMailItem[] {
  const cutoffMs = nowMs - Math.max(0, historicalWindowMs);
  const out: NotificationMailItem[] = [];

  for (const row of rows) {
    const role = (row.folder_role || "inbox").toLowerCase();
    if (role === "junk" || DEFAULT_EXCLUDED_FOLDER_ROLES.has(role)) {
      continue;
    }
    // Skip historical backfill messages older than cutoff window
    if (typeof row.date_ms === "number" && row.date_ms < cutoffMs) {
      continue;
    }
    out.push({
      messageId: row.id,
      accountId: row.account_id,
      accountEmail,
      folderRole: role,
      senderName: row.from_name || "",
      senderAddress: row.from_address || "",
      subject: row.subject || "(无主题)",
      receivedAt: row.date_ms,
      isRead: Boolean(row.is_read),
      isStarred: Boolean(row.is_starred),
    });
  }

  return out;
}

/**
 * Lightweight single-account IDLE wake coordinator with per-account backoff.
 * Strictly no-ops in Demo mode or test environment unless an explicit syncAccountFn is injected.
 */
export async function wakeAccountWithBackoff(
  accountId: string,
  options: {
    syncAccountFn?: (accountId: string, syncOpts?: SyncAccountOptions) => Promise<unknown>;
    syncOptions?: SyncAccountOptions;
    nowMs?: number;
    notifyFn?: (
      items: NotificationMailItem[],
      opts?: DispatchNotificationsOptions
    ) => Promise<DispatchNotificationsReport>;
    historicalWindowMs?: number;
  } = {}
): Promise<{ ok: boolean; skipped: boolean; reason?: string; backoffMs: number }> {
  if (isDemoMode()) {
    return { ok: false, skipped: true, reason: "demo_mode", backoffMs: 0 };
  }
  if (!options.syncAccountFn && !isImapIdleAllowedInRuntime()) {
    return { ok: false, skipped: true, reason: "test_runtime_blocked", backoffMs: 0 };
  }

  const state = getSchedulerState();
  const nowMs = options.nowMs ?? Date.now();
  // Never overlap an active scheduled sync tick to avoid duplicate SSE/notifications
  if (state.inFlightTick !== null) {
    return { ok: false, skipped: true, reason: "sync_tick_in_flight", backoffMs: 0 };
  }
  const existing = state.idleAccountStates.get(accountId);
  if (existing && existing.nextWakeAt > nowMs) {
    return {
      ok: false,
      skipped: true,
      reason: "backoff_active",
      backoffMs: existing.nextWakeAt - nowMs,
    };
  }
  if (state.inFlightIdleAccounts.has(accountId)) {
    return { ok: false, skipped: true, reason: "in_flight", backoffMs: 0 };
  }

  const account = listAccounts().find((a) => a.id === accountId && a.enabled);
  if (!account) {
    return { ok: false, skipped: true, reason: "account_not_found_or_disabled", backoffMs: 0 };
  }

  state.inFlightIdleAccounts.add(accountId);
  const prevRowId = getMaxMessageRowIdForAccount(accountId);
  const syncFn = options.syncAccountFn ?? syncAccount;

  try {
    const syncRes = await syncFn(accountId, options.syncOptions);
    const effectiveAfterRowId = Math.max(prevRowId, state.lastNotifiedRowId.get(accountId) ?? 0);
    const newRows = queryNewlyInsertedMessages(accountId, effectiveAfterRowId);
    advanceAccountNotifiedWatermark(state, accountId, newRows);
    const delta = Math.max(extractReportedSyncedCount(syncRes), newRows.length);

    state.idleAccountStates.set(accountId, {
      accountId,
      consecutiveFailures: 0,
      nextWakeAt: nowMs + IMAP_IDLE_WAKE_INTERVAL_MS,
      lastWakeAt: nowMs,
      inFlight: false,
    });

    if (delta > 0) {
      publishRealtimeEvent({
        type: "sync",
        accountId,
        delta,
        ts: Date.now(),
      });
    }

    if (!options.syncOptions?.loadOlder && newRows.length > 0) {
      const notifyItems = buildNotifiableItemsFromRows(
        newRows,
        account.email,
        Date.now(),
        options.historicalWindowMs
      );
      if (notifyItems.length > 0) {
        const dispatch = options.notifyFn ?? dispatchNewMailNotifications;
        try {
          await dispatch(notifyItems);
        } catch (notifyErr) {
          logger.warn("IDLE wake notification dispatch failed", {
            accountId,
            error: redactString(notifyErr instanceof Error ? notifyErr.message : String(notifyErr)),
          });
        }
      }
    }

    return { ok: true, skipped: false, backoffMs: 0 };
  } catch (err) {
    const prevFailures = existing?.consecutiveFailures ?? 0;
    const nextFailures = prevFailures + 1;
    const backoffMs = computeImapIdleAccountBackoffMs(nextFailures);
    state.idleAccountStates.set(accountId, {
      accountId,
      consecutiveFailures: nextFailures,
      nextWakeAt: nowMs + backoffMs,
      lastWakeAt: nowMs,
      inFlight: false,
    });
    logger.warn("IMAP IDLE lightweight wake failed; backing off account", {
      accountId,
      consecutiveFailures: nextFailures,
      backoffMs,
      error: formatSafeImapError(err),
    });
    return { ok: false, skipped: false, backoffMs };
  } finally {
    state.inFlightIdleAccounts.delete(accountId);
  }
}

export async function runImapIdleWakeCycle(): Promise<void> {
  if (!isImapIdleAllowedInRuntime() || !getImapIdleEnabled()) {
    return;
  }
  const enabledAccounts = listAccounts().filter((a) => a.enabled);
  const nowMs = Date.now();
  await Promise.allSettled(
    enabledAccounts.map((acc) => wakeAccountWithBackoff(acc.id, { nowMs }))
  );
}

export function getSyncSchedulerStatus(): SyncSchedulerStatus {
  const state = getSchedulerState();
  const syncIntervalMinutes = getSyncIntervalMinutes();
  const imapIdleEnabled = getImapIdleEnabled();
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
    imapIdleEnabled,
    imapIdleActive: state.imapIdleActive && imapIdleEnabled && isImapIdleAllowedInRuntime(),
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
      if (res.sent > 0) {
        publishRealtimeEvent({
          type: "send",
          delta: res.sent,
          ts: Date.now(),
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
  notifyFn?: (
    items: NotificationMailItem[],
    opts?: DispatchNotificationsOptions
  ) => Promise<DispatchNotificationsReport>;
  historicalWindowMs?: number;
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

    const beforeRowIds = new Map<string, number>();
    const priorFailureSet = new Set<string>();
    for (const acc of enabledAccounts) {
      beforeRowIds.set(acc.id, getMaxMessageRowIdForAccount(acc.id));
      if ((state.accountFailures.get(acc.id) ?? 0) > 0) {
        priorFailureSet.add(acc.id);
      }
    }

    const settled = await Promise.allSettled(
      enabledAccounts.map((acc) => syncFn(acc.id, options.syncOptions))
    );

    const results: SyncTickAccountResult[] = [];
    const batchNotifyItems: NotificationMailItem[] = [];
    let successCount = 0;
    let firstError: string | null = null;
    const postSyncNowMs = Date.now();

    for (let i = 0; i < settled.length; i++) {
      const acc = enabledAccounts[i]!;
      const outcome = settled[i]!;
      if (outcome.status === "fulfilled") {
        successCount += 1;
        state.accountFailures.delete(acc.id);
        results.push({ accountId: acc.id, email: acc.email, ok: true });

        const prevRowId = beforeRowIds.get(acc.id) ?? 0;
        const effectiveAfterRowId = Math.max(prevRowId, state.lastNotifiedRowId.get(acc.id) ?? 0);
        const newRows = queryNewlyInsertedMessages(acc.id, effectiveAfterRowId);
        advanceAccountNotifiedWatermark(state, acc.id, newRows);
        const reportedDelta = extractReportedSyncedCount(outcome.value);
        const delta = Math.max(reportedDelta, newRows.length);

        if (delta > 0 || priorFailureSet.has(acc.id)) {
          publishRealtimeEvent({
            type: "sync",
            accountId: acc.id,
            delta,
            ts: postSyncNowMs,
          });
        }

        if (!options.syncOptions?.loadOlder && newRows.length > 0) {
          const eligible = buildNotifiableItemsFromRows(
            newRows,
            acc.email,
            postSyncNowMs,
            options.historicalWindowMs
          );
          if (eligible.length > 0) {
            batchNotifyItems.push(...eligible);
          }
        }
      } else {
        const safeErr = formatSafeImapError(outcome.reason);
        if (!firstError) firstError = `${acc.email}: ${safeErr}`;
        state.accountFailures.set(acc.id, (state.accountFailures.get(acc.id) ?? 0) + 1);
        results.push({ accountId: acc.id, email: acc.email, ok: false, error: safeErr });
      }
    }

    if (batchNotifyItems.length > 0 && !isDemoMode()) {
      const dispatch = options.notifyFn ?? dispatchNewMailNotifications;
      try {
        await dispatch(batchNotifyItems);
      } catch (notifyErr) {
        logger.warn("Scheduled sync notification dispatch failed", {
          count: batchNotifyItems.length,
          error: redactString(notifyErr instanceof Error ? notifyErr.message : String(notifyErr)),
        });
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
    clearImapIdleTimer(state);
    state.running = false;
    state.scheduledSendRunning = false;
    state.imapIdleActive = false;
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

  // Optional lightweight IMAP IDLE wake coordinator: strictly disabled in test/Demo mode
  if (isImapIdleAllowedInRuntime() && getImapIdleEnabled()) {
    state.imapIdleActive = true;
    if (!state.imapIdleTimer) {
      scheduleNextImapIdleTimer(state);
    }
  } else {
    clearImapIdleTimer(state);
    state.imapIdleActive = false;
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
  clearImapIdleTimer(state);
  state.running = false;
  state.scheduledSendRunning = false;
  state.imapIdleActive = false;
  state.nextRunAt = null;
}

export function resetSyncSchedulerForTest(): void {
  const state = getSchedulerState();
  clearTimer(state);
  clearScheduledSendTimer(state);
  clearImapIdleTimer(state);
  state.running = false;
  state.scheduledSendRunning = false;
  state.imapIdleActive = false;
  state.inFlightTick = null;
  state.inFlightScheduledSendTick = null;
  state.consecutiveFailures = 0;
  state.nextRunAt = null;
  state.lastRunAt = null;
  state.lastSuccessAt = null;
  state.lastError = null;
  state.backoffMs = 0;
  state.accountFailures.clear();
  state.idleAccountStates.clear();
  state.inFlightIdleAccounts.clear();
  state.lastNotifiedRowId.clear();
}
