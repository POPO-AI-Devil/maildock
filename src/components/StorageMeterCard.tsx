"use client";

import { useCallback, useEffect, useState } from "react";
import { fetchStorageStatsApi, type ClientStorageStats } from "@/lib/client/api";
import { getTranslator } from "@/lib/client/i18n";
import { useMaildockPreferences } from "@/lib/client/preferences";
import { HardDriveIcon } from "./Icons";

export function formatStorageBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function StorageMeterCard({
  onOpenStorageSettings,
  refreshToken = 0,
}: {
  onOpenStorageSettings: () => void;
  refreshToken?: number;
}) {
  const { locale } = useMaildockPreferences();
  const tr = getTranslator(locale);
  const [stats, setStats] = useState<ClientStorageStats | null>(null);

  const loadStats = useCallback(() => {
    fetchStorageStatsApi()
      .then((data) => setStats(data))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    loadStats();
  }, [loadStats, refreshToken]);

  useEffect(() => {
    const onUpdated = () => loadStats();
    window.addEventListener("maildock-storage-updated", onUpdated);
    return () => window.removeEventListener("maildock-storage-updated", onUpdated);
  }, [loadStats]);

  const ratioPct = stats ? Math.min(100, Math.round(stats.usageRatio * 1000) / 10) : 0;
  const alertLevel = stats?.alertLevel ?? "normal";

  const barColor =
    alertLevel === "critical"
      ? "var(--md-danger-fill)"
      : alertLevel === "warning"
        ? "#d97706"
        : "var(--md-accent)";

  const alertLabel =
    alertLevel === "critical"
      ? tr("storage.alertCritical")
      : alertLevel === "warning"
        ? tr("storage.alertWarning")
        : tr("storage.alertNormal");

  return (
    <button
      type="button"
      onClick={onOpenStorageSettings}
      className="w-full rounded-xl border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-2 text-left transition hover:border-[var(--md-accent)] hover:bg-[var(--md-hover)]"
      title={tr("storage.cardTitle")}
    >
      <div className="flex items-center justify-between gap-1.5 text-[11px]">
        <span className="flex min-w-0 items-center gap-1.5 font-medium text-[var(--md-text-2)]">
          <HardDriveIcon className="h-3.5 w-3.5 shrink-0 text-[var(--md-text-3)]" />
          <span className="truncate">{tr("storage.cardTitle")}</span>
        </span>
        <span
          style={{
            color:
              alertLevel === "critical"
                ? "var(--md-danger-text)"
                : alertLevel === "warning"
                  ? "var(--md-warn-text)"
                  : "var(--md-text-3)",
          }}
          className="shrink-0 whitespace-nowrap tabular-nums text-[0.6875rem] font-semibold"
        >
          {stats ? `${ratioPct}% · ${alertLabel}` : "..."}
        </span>
      </div>

      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--md-surface-2)]">
        <div
          className="h-full rounded-full transition-all duration-300"
          style={{
            width: `${Math.max(stats && stats.usedBytes > 0 ? 3 : 0, ratioPct)}%`,
            backgroundColor: barColor,
          }}
        />
      </div>

      <div className="mt-1 flex items-center justify-between tabular-nums text-[0.6875rem] text-[var(--md-text-3)]">
        <span>
          {tr("storage.usedPrefix")}{" "}
          <strong className="font-medium text-[var(--md-text-2)]">
            {stats ? formatStorageBytes(stats.usedBytes) : "0 B"}
          </strong>{" "}
          / {stats?.quotaGb ?? 20} GB
        </span>
      </div>
    </button>
  );
}
