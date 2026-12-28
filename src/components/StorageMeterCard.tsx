"use client";

import { useCallback, useEffect, useState } from "react";
import { fetchStorageStatsApi, type ClientStorageStats } from "@/lib/client/api";
import { getTranslator } from "@/lib/client/i18n";
import { useMaildockPreferences } from "@/lib/client/preferences";
import { AlertTriangleIcon, HardDriveIcon } from "./Icons";

export function formatStorageBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function StorageMeterCard({
  onOpenStorageSettings,
  refreshToken = 0,
  variant = "compact",
}: {
  onOpenStorageSettings: () => void;
  refreshToken?: number;
  variant?: "compact" | "card";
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
      ? "var(--md-danger-text)"
      : alertLevel === "warning"
        ? "var(--md-star)"
        : "var(--md-accent)";

  const alertTextColor =
    alertLevel === "critical"
      ? "var(--md-danger-text)"
      : alertLevel === "warning"
        ? "var(--md-warn-text)"
        : "var(--md-text-3)";

  const alertLabel =
    alertLevel === "critical"
      ? tr("storage.alertCritical")
      : alertLevel === "warning"
        ? tr("storage.alertWarning")
        : tr("storage.alertNormal");

  const usedText = stats ? formatStorageBytes(stats.usedBytes) : "0 B";
  const quotaGb = stats?.quotaGb ?? 20;
  const fullTooltip = `${tr("storage.cardTitle")}: ${usedText} / ${quotaGb} GB (${ratioPct}% · ${alertLabel})`;

  if (variant === "compact") {
    return (
      <div
        style={{ borderTop: "0.5px solid var(--md-separator)" }}
        className="shrink-0 pt-1.5"
      >
        <button
          type="button"
          onClick={onOpenStorageSettings}
          title={fullTooltip}
          aria-label={fullTooltip}
          className="flex min-h-[44px] w-full flex-col justify-center rounded-[10px] px-2.5 py-2 text-left transition hover:bg-[var(--md-hover)] lg:min-h-[38px] lg:py-1.5"
        >
          <div className="flex w-full items-center justify-between gap-2 text-[0.6875rem] leading-tight">
            <span className="truncate font-medium text-[var(--md-text-3)]">
              {tr("storage.compactTitle")}
            </span>
            <span
              style={{ color: alertTextColor }}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap tabular-nums font-medium"
            >
              {alertLevel !== "normal" && (
                <AlertTriangleIcon className="h-3 w-3 shrink-0" />
              )}
              <span>
                {stats ? `${usedText} / ${quotaGb} GB` : `... / ${quotaGb} GB`}
              </span>
            </span>
          </div>

          <div className="mt-1.5 h-[3px] w-full overflow-hidden rounded-full bg-[var(--md-surface-2)]">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${Math.max(stats && stats.usedBytes > 0 ? 3 : 0, ratioPct)}%`,
                backgroundColor: barColor,
              }}
            />
          </div>
        </button>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={onOpenStorageSettings}
      className="w-full rounded-xl border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-2 text-left transition hover:border-[var(--md-accent)] hover:bg-[var(--md-hover)]"
      title={fullTooltip}
    >
      <div className="flex items-center justify-between gap-1.5 text-[0.6875rem]">
        <span className="flex min-w-0 items-center gap-1.5 font-medium text-[var(--md-text-2)]">
          <HardDriveIcon className="h-3.5 w-3.5 shrink-0 text-[var(--md-text-3)]" />
          <span className="truncate">{tr("storage.cardTitle")}</span>
        </span>
        <span
          style={{ color: alertTextColor }}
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
          <strong className="font-medium text-[var(--md-text-2)]">{usedText}</strong> /{" "}
          {quotaGb} GB
        </span>
      </div>
    </button>
  );
}
