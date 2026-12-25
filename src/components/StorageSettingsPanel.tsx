"use client";

import { useEffect, useState } from "react";
import {
  fetchStorageStatsApi,
  fetchSyncSettingsApi,
  purgeStorageCacheApi,
  updateSyncSettingsApi,
  type ClientStorageStats,
  type ClientSyncSettingsStatus,
} from "@/lib/client/api";
import { getTranslator } from "@/lib/client/i18n";
import { useMaildockPreferences } from "@/lib/client/preferences";
import {
  CheckCircleIcon,
  ClockIcon,
  HardDriveIcon,
  LoaderIcon,
  ShieldCheckIcon,
  TrashIcon,
} from "./Icons";
import { formatStorageBytes } from "./StorageMeterCard";

const SYNC_INTERVAL_OPTIONS: Array<{ value: 0 | 1 | 3 | 5 | 10; key: "0" | "1" | "3" | "5" | "10" }> = [
  { value: 0, key: "0" },
  { value: 1, key: "1" },
  { value: 3, key: "3" },
  { value: 5, key: "5" },
  { value: 10, key: "10" },
];

export function StorageSettingsPanel() {
  const { locale } = useMaildockPreferences();
  const tr = getTranslator(locale);

  const [stats, setStats] = useState<ClientStorageStats | null>(null);
  const [syncStatus, setSyncStatus] = useState<ClientSyncSettingsStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [purgingScope, setPurgingScope] = useState<"non_inline" | "all" | null>(null);
  const [updatingSync, setUpdatingSync] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([fetchStorageStatsApi(), fetchSyncSettingsApi()])
      .then(([s, sync]) => {
        if (!active) return;
        setStats(s);
        setSyncStatus(sync);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : tr("workspace.toastActionFail"));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [tr]);

  const handlePurge = async (scope: "non_inline" | "all") => {
    if (purgingScope) return;
    setError(null);
    setNotice(null);
    setPurgingScope(scope);
    try {
      const res = await purgeStorageCacheApi(scope);
      setStats(res.stats);
      setNotice(
        `${tr("storage.purgeResultPrefix")} ${res.purgedCount} ${tr("storage.purgeResultMid")} ${formatStorageBytes(res.freedBytes)}`
      );
      window.dispatchEvent(new Event("maildock-storage-updated"));
    } catch (err) {
      setError(err instanceof Error ? err.message : tr("workspace.toastActionFail"));
    } finally {
      setPurgingScope(null);
    }
  };

  const handleChangeSyncInterval = async (minutes: 0 | 1 | 3 | 5 | 10) => {
    if (updatingSync) return;
    setError(null);
    setNotice(null);
    setUpdatingSync(true);
    try {
      const next = await updateSyncSettingsApi(minutes);
      setSyncStatus(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : tr("workspace.toastActionFail"));
    } finally {
      setUpdatingSync(false);
    }
  };

  if (loading && !stats) {
    return (
      <div className="flex items-center gap-2 py-8 text-[12.5px] text-[var(--md-text-3)]">
        <LoaderIcon className="h-4 w-4" />
        <span>{tr("storage.loading")}</span>
      </div>
    );
  }

  const ratioPct = stats ? Math.min(100, Math.round(stats.usageRatio * 1000) / 10) : 0;
  const alertLevel = stats?.alertLevel ?? "normal";
  const barColor =
    alertLevel === "critical"
      ? "var(--md-danger-solid)"
      : alertLevel === "warning"
        ? "#f59e0b"
        : "var(--md-accent)";
  const alertBadgeStyle =
    alertLevel === "critical"
      ? {
          borderColor: "var(--md-danger-border)",
          backgroundColor: "var(--md-danger-bg)",
          color: "var(--md-danger-text)",
        }
      : alertLevel === "warning"
        ? {
            borderColor: "var(--md-warn-border)",
            backgroundColor: "var(--md-warn-bg)",
            color: "var(--md-warn-text)",
          }
        : {
            borderColor: "var(--md-ok-border)",
            backgroundColor: "var(--md-ok-bg)",
            color: "var(--md-ok-text)",
          };
  const alertLabel =
    alertLevel === "critical"
      ? tr("storage.alertCritical")
      : alertLevel === "warning"
        ? tr("storage.alertWarning")
        : tr("storage.alertNormal");

  const formatTime = (ms: number | null) =>
    ms
      ? new Date(ms).toLocaleTimeString(locale === "en" ? "en-US" : "zh-CN", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: false,
        })
      : "--";

  return (
    <div className="space-y-6">
      {error && (
        <div
          style={{
            borderColor: "var(--md-danger-border)",
            backgroundColor: "var(--md-danger-bg)",
            color: "var(--md-danger-text)",
          }}
          className="rounded-xl border px-3.5 py-2.5 text-[12px]"
        >
          {error}
        </div>
      )}
      {notice && (
        <div
          style={{
            borderColor: "var(--md-ok-border)",
            backgroundColor: "var(--md-ok-bg)",
            color: "var(--md-ok-text)",
          }}
          className="flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-[12px]"
        >
          <CheckCircleIcon className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Storage Quota Card */}
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-[14px] font-semibold text-[var(--md-text)]">
              {tr("storage.quotaHeading")}
            </h3>
            <p className="mt-0.5 text-[12px] text-[var(--md-text-2)]">
              {tr("storage.quotaDesc")}
            </p>
          </div>
          <span
            style={alertBadgeStyle}
            className="shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tabular-nums"
          >
            {alertLabel} · {ratioPct}%
          </span>
        </div>

        <div className="rounded-xl border border-[var(--md-border)] bg-[var(--md-bg)] p-4 space-y-3">
          <div className="flex items-center justify-between text-[13px]">
            <span className="flex items-center gap-2 font-semibold text-[var(--md-text)]">
              <HardDriveIcon className="h-4 w-4 text-[var(--md-accent)]" />
              <span className="tabular-nums">
                {tr("storage.usedPrefix")} {stats ? formatStorageBytes(stats.usedBytes) : "0 B"} /{" "}
                {stats?.quotaGb ?? 20} GB
              </span>
            </span>
            <span className="tabular-nums text-[12px] text-[var(--md-text-3)]">
              {tr("storage.lruThresholdLabel")}:{" "}
              {stats ? formatStorageBytes(stats.lruThresholdBytes) : "--"}
            </span>
          </div>

          <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--md-surface-2)]">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${Math.max(stats && stats.usedBytes > 0 ? 2 : 0, ratioPct)}%`,
                backgroundColor: barColor,
              }}
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5 pt-1 sm:grid-cols-4">
            <div className="rounded-lg border border-[var(--md-border-soft)] bg-[var(--md-surface)] px-3 py-2">
              <div className="text-[11px] text-[var(--md-text-3)]">
                {tr("storage.dbSizeLabel")}
              </div>
              <div className="mt-0.5 text-[13px] font-semibold tabular-nums text-[var(--md-text)]">
                {stats ? formatStorageBytes(stats.dbBytes) : "0 B"}
              </div>
            </div>
            <div className="rounded-lg border border-[var(--md-border-soft)] bg-[var(--md-surface)] px-3 py-2">
              <div className="text-[11px] text-[var(--md-text-3)]">
                {tr("storage.purgeableLabel")}
              </div>
              <div className="mt-0.5 text-[13px] font-semibold tabular-nums text-[var(--md-text)]">
                {stats ? formatStorageBytes(stats.purgeableCacheBytes) : "0 B"}
              </div>
            </div>
            <div className="rounded-lg border border-[var(--md-border-soft)] bg-[var(--md-surface)] px-3 py-2">
              <div className="text-[11px] text-[var(--md-text-3)]">
                {tr("storage.localRetainedLabel")}
              </div>
              <div className="mt-0.5 text-[13px] font-semibold tabular-nums text-[var(--md-text)]">
                {stats ? formatStorageBytes(stats.localRetainedBytes) : "0 B"}
              </div>
            </div>
            <div className="rounded-lg border border-[var(--md-border-soft)] bg-[var(--md-surface)] px-3 py-2">
              <div className="text-[11px] text-[var(--md-text-3)]">
                {tr("storage.messagesCountLabel")}
              </div>
              <div className="mt-0.5 text-[13px] font-semibold tabular-nums text-[var(--md-text)]">
                {stats?.totalMessages ?? 0}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Per-Account Breakdown */}
      <div className="space-y-2.5 border-t border-[var(--md-border-soft)] pt-5">
        <h3 className="text-[13.5px] font-semibold text-[var(--md-text)]">
          {tr("storage.accountBreakdownHeading")}
        </h3>
        {!stats || stats.accounts.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--md-border)] p-4 text-[12px] text-[var(--md-text-3)]">
            {tr("storage.noAccounts")}
          </div>
        ) : (
          <div className="space-y-2">
            {stats.accounts.map((acc) => {
              const totalAccountPool = stats.accounts.reduce((s, a) => s + a.totalBytes, 0);
              const pct =
                totalAccountPool > 0
                  ? Math.round((acc.totalBytes / totalAccountPool) * 1000) / 10
                  : 0;
              return (
                <div
                  key={acc.accountId}
                  className="rounded-xl border border-[var(--md-border)] bg-[var(--md-bg)] px-3.5 py-2.5"
                >
                  <div className="flex items-center justify-between gap-2 text-[12.5px]">
                    <div className="min-w-0 truncate font-medium text-[var(--md-text)]">
                      {acc.displayName || acc.email}
                      <span className="ml-1.5 text-[11px] text-[var(--md-text-3)]">
                        ({acc.email})
                      </span>
                    </div>
                    <div className="shrink-0 tabular-nums text-[12px] text-[var(--md-text-2)]">
                      {formatStorageBytes(acc.totalBytes)} · {pct}%
                    </div>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--md-surface-2)]">
                    <div
                      className="h-full rounded-full bg-[var(--md-accent)]"
                      style={{ width: `${Math.max(acc.totalBytes > 0 ? 3 : 0, pct)}%` }}
                    />
                  </div>
                  <div className="mt-1 flex items-center gap-3 tabular-nums text-[11px] text-[var(--md-text-3)]">
                    <span>
                      {acc.messageCount} {tr("list.countUnit")}
                    </span>
                    <span>
                      {tr("storage.cacheSizeLabel")}: {formatStorageBytes(acc.attachmentBytes)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* One-Click Cache Purge */}
      <div className="space-y-2.5 border-t border-[var(--md-border-soft)] pt-5">
        <h3 className="text-[13.5px] font-semibold text-[var(--md-text)]">
          {tr("storage.purgeHeading")}
        </h3>
        <div
          style={{
            borderColor: "var(--md-ok-border)",
            backgroundColor: "var(--md-ok-bg)",
          }}
          className="flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-[11.5px] text-[var(--md-text-2)]"
        >
          <ShieldCheckIcon
            className="mt-0.5 h-4 w-4 shrink-0"
            style={{ color: "var(--md-ok-icon)" }}
          />
          <span>{tr("storage.purgeDesc")}</span>
        </div>

        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            disabled={purgingScope !== null}
            onClick={() => void handlePurge("non_inline")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-3.5 py-2 text-[12.5px] font-medium text-[var(--md-text)] transition hover:bg-[var(--md-hover)] disabled:opacity-50"
          >
            {purgingScope === "non_inline" ? (
              <LoaderIcon className="h-3.5 w-3.5" />
            ) : (
              <TrashIcon className="h-3.5 w-3.5 text-[var(--md-text-2)]" />
            )}
            <span>
              {purgingScope === "non_inline"
                ? tr("storage.purging")
                : tr("storage.purgeNonInline")}
            </span>
          </button>

          <button
            type="button"
            disabled={purgingScope !== null}
            onClick={() => void handlePurge("all")}
            style={{ color: "var(--md-danger-text)" }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-3.5 py-2 text-[12.5px] font-medium transition hover:bg-[var(--md-danger-bg)] disabled:opacity-50"
          >
            {purgingScope === "all" ? (
              <LoaderIcon className="h-3.5 w-3.5" />
            ) : (
              <TrashIcon className="h-3.5 w-3.5" />
            )}
            <span>
              {purgingScope === "all" ? tr("storage.purging") : tr("storage.purgeAll")}
            </span>
          </button>
        </div>
      </div>

      {/* Background Auto-Sync Interval */}
      <div className="space-y-3 border-t border-[var(--md-border-soft)] pt-5">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-[13.5px] font-semibold text-[var(--md-text)]">
              {tr("storage.syncHeading")}
            </h3>
            <p className="mt-0.5 text-[12px] text-[var(--md-text-2)]">
              {tr("storage.syncDesc")}
            </p>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--md-text-2)]">
            <ClockIcon className="h-3 w-3 text-[var(--md-accent)]" />
            <span>
              {syncStatus?.enabled ? tr("storage.syncRunning") : tr("storage.syncPaused")}
            </span>
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {SYNC_INTERVAL_OPTIONS.map((opt) => {
            const active = syncStatus?.syncIntervalMinutes === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                disabled={updatingSync}
                onClick={() => void handleChangeSyncInterval(opt.value)}
                aria-pressed={active}
                className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-left text-[12.5px] transition ${
                  active
                    ? "border-[var(--md-selected-bar)] bg-[var(--md-selected)] font-semibold text-[var(--md-text)]"
                    : "border-[var(--md-border)] bg-[var(--md-bg)] text-[var(--md-text-2)] hover:bg-[var(--md-hover)]"
                }`}
              >
                <span>{tr(`storage.syncInterval${opt.key}` as const)}</span>
                {active && (
                  <CheckCircleIcon className="h-4 w-4 shrink-0 text-[var(--md-selected-bar)]" />
                )}
              </button>
            );
          })}
        </div>

        {syncStatus && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[var(--md-text-3)] tabular-nums">
            <span>
              {tr("storage.syncLastRun")} {formatTime(syncStatus.lastRunAt)}
            </span>
            <span>
              {tr("storage.syncNextRun")} {formatTime(syncStatus.nextRunAt)}
            </span>
            {syncStatus.consecutiveFailures > 0 && syncStatus.backoffMs > 0 && (
              <span style={{ color: "var(--md-warn-text)" }}>
                {tr("storage.syncBackoffNotice")} {Math.round(syncStatus.backoffMs / 1000)}s
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
