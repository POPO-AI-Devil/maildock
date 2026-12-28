"use client";

import { useEffect, useState } from "react";
import {
  fetchMessageBillApi,
  pushBillToFinanceTrackerApi,
  type ClientBillResponse,
} from "@/lib/client/api";
import { getTranslator, type I18nKey } from "@/lib/client/i18n";
import { useMaildockPreferences } from "@/lib/client/preferences";
import { CheckCircleIcon, DownloadIcon, ReceiptIcon, UploadCloudIcon } from "./Icons";

function triggerBrowserDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function BillSyncBanner({
  messageId,
  onNotify,
}: {
  messageId: string;
  onNotify?: (text: string, type?: "ok" | "err") => void;
}) {
  const { locale } = useMaildockPreferences();
  const tr = getTranslator(locale);

  const [billData, setBillData] = useState<ClientBillResponse | null>(null);
  const [pushingIds, setPushingIds] = useState<Set<string>>(() => new Set());
  const [pushedIds, setPushedIds] = useState<Set<string>>(() => new Set());
  const [pushErrors, setPushErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    let active = true;
    fetchMessageBillApi(messageId)
      .then((res) => {
        if (!active) return;
        setBillData(res);
      })
      .catch(() => {
        if (!active) return;
        setBillData(null);
      });
    return () => {
      active = false;
    };
  }, [messageId]);

  if (!billData || billData.messageId !== messageId || !billData.bill.isBill) {
    return null;
  }

  const { bill, financeTrackerConfigured, exports } = billData;
  const isPushing = pushingIds.has(messageId);
  const isPushed = pushedIds.has(messageId);
  const pushError = pushErrors[messageId] ?? null;
  const safeFileSuffix = messageId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 24) || "bill";

  const categoryKey = `bill.category.${bill.category}` as I18nKey;
  const cycleKey = bill.billingCycle ? (`bill.cycle.${bill.billingCycle}` as I18nKey) : null;

  const handleExportJson = () => {
    triggerBrowserDownload(
      `maildock-bill-${safeFileSuffix}.json`,
      JSON.stringify(exports.json, null, 2),
      "application/json;charset=utf-8"
    );
  };

  const handleExportCsv = () => {
    triggerBrowserDownload(
      `maildock-bill-${safeFileSuffix}.csv`,
      exports.csv,
      "text/csv;charset=utf-8"
    );
  };

  const handlePushToFinanceTracker = async () => {
    const targetId = messageId;
    if (pushingIds.has(targetId) || pushedIds.has(targetId)) return;
    setPushingIds((prev) => {
      const next = new Set(prev);
      next.add(targetId);
      return next;
    });
    setPushErrors((prev) => {
      if (!(targetId in prev)) return prev;
      const next = { ...prev };
      delete next[targetId];
      return next;
    });
    try {
      await pushBillToFinanceTrackerApi({ messageId: targetId, confirm: true });
      setPushedIds((prev) => {
        const next = new Set(prev);
        next.add(targetId);
        return next;
      });
      onNotify?.(tr("bill.synced"), "ok");
    } catch (err) {
      const msg = err instanceof Error ? err.message : tr("bill.syncFail");
      setPushErrors((prev) => ({ ...prev, [targetId]: msg }));
      onNotify?.(msg, "err");
    } finally {
      setPushingIds((prev) => {
        if (!prev.has(targetId)) return prev;
        const next = new Set(prev);
        next.delete(targetId);
        return next;
      });
    }
  };

  return (
    <div
      data-testid="bill-sync-banner"
      className="rounded-xl border border-[var(--md-border)] bg-[var(--md-bg)] p-3.5 text-[12px]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--md-selected)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--md-accent)]">
            <ReceiptIcon className="h-3.5 w-3.5 shrink-0" />
            <span>{bill.isSubscription ? tr("bill.badgeSubscription") : tr("bill.badgeBill")}</span>
          </span>
          <span className="rounded-full bg-[var(--md-surface-2)] px-2 py-0.5 text-[11px] font-medium text-[var(--md-text-2)]">
            {tr(categoryKey)}
          </span>
          {cycleKey && (
            <span className="rounded-full bg-[var(--md-surface-2)] px-2 py-0.5 text-[11px] text-[var(--md-text-2)]">
              {tr(cycleKey)}
            </span>
          )}
        </div>

        <span className="tabular-nums text-[11px] text-[var(--md-text-3)]">
          {tr("bill.confidencePrefix")} {Math.round(bill.confidence * 100)}%
        </span>
      </div>

      {/* Extracted fields grid */}
      <div className="mt-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div className="min-w-0">
          <div className="text-[0.6875rem] text-[var(--md-text-3)]">{tr("bill.merchant")}</div>
          <div className="truncate font-semibold text-[var(--md-text)]">
            {bill.merchant || bill.vendor || tr("bill.unknownMerchant")}
          </div>
        </div>
        <div className="min-w-0">
          <div className="text-[0.6875rem] text-[var(--md-text-3)]">{tr("bill.amount")}</div>
          <div className="truncate tabular-nums font-semibold text-[var(--md-text)]">
            {bill.formattedAmount ?? (bill.amount !== null ? String(bill.amount) : "-")}
          </div>
        </div>
        <div className="min-w-0">
          <div className="text-[0.6875rem] text-[var(--md-text-3)]">{tr("bill.currency")}</div>
          <div className="truncate font-medium text-[var(--md-text-2)]">
            {bill.currency || "-"}
          </div>
        </div>
        <div className="min-w-0">
          <div className="text-[0.6875rem] text-[var(--md-text-3)]">{tr("bill.date")}</div>
          <div className="truncate tabular-nums font-medium text-[var(--md-text-2)]">
            {bill.billingDate || tr("bill.unknownDate")}
          </div>
        </div>
      </div>

      {/* Actions */}
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--md-border-soft)] pt-2.5">
        <button
          type="button"
          onClick={handleExportJson}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-[var(--md-border)] bg-[var(--md-surface)] px-3 py-1.5 text-[0.75rem] font-medium text-[var(--md-text)] transition hover:bg-[var(--md-hover)] md:min-h-[30px] md:py-1"
        >
          <DownloadIcon className="h-3.5 w-3.5 text-[var(--md-text-2)]" />
          <span>{tr("bill.exportJson")}</span>
        </button>

        <button
          type="button"
          onClick={handleExportCsv}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-[var(--md-border)] bg-[var(--md-surface)] px-3 py-1.5 text-[0.75rem] font-medium text-[var(--md-text)] transition hover:bg-[var(--md-hover)] md:min-h-[30px] md:py-1"
        >
          <DownloadIcon className="h-3.5 w-3.5 text-[var(--md-text-2)]" />
          <span>{tr("bill.exportCsv")}</span>
        </button>

        {financeTrackerConfigured ? (
          isPushed ? (
            <span
              style={{
                backgroundColor: "var(--md-ok-bg)",
                borderColor: "var(--md-ok-border)",
                color: "var(--md-ok-text)",
              }}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border px-3 py-1.5 text-[0.75rem] font-medium md:min-h-[30px] md:py-1"
            >
              <CheckCircleIcon className="h-3.5 w-3.5" />
              <span>{tr("bill.synced")}</span>
            </span>
          ) : (
            <button
              type="button"
              disabled={isPushing}
              onClick={() => void handlePushToFinanceTracker()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] bg-[var(--md-primary)] px-3 py-1.5 text-[0.75rem] font-medium text-[var(--md-primary-fg)] transition hover:bg-[var(--md-primary-hover)] disabled:opacity-50 md:min-h-[30px] md:py-1"
            >
              <UploadCloudIcon className="h-3.5 w-3.5" />
              <span>{isPushing ? tr("bill.syncing") : tr("bill.syncButton")}</span>
            </button>
          )
        ) : (
          <span className="text-[11px] text-[var(--md-text-3)]">
            {tr("bill.notConfiguredHint")}
          </span>
        )}
      </div>

      {pushError && (
        <div
          style={{ color: "var(--md-danger-text)" }}
          className="mt-2 text-[11.5px] font-medium"
        >
          {pushError}
        </div>
      )}
    </div>
  );
}
