"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { RotateCcw, Send, X } from "lucide-react";
import { ApiRequestError } from "@/lib/client/api";
import { useMaildockPreferences } from "@/lib/client/preferences";
import {
  sendScheduledNowApi,
  undoScheduledSendApi,
  type QueuedUndoSendItem,
  type RestoredUndoDraftPayload,
} from "@/lib/client/v22-undo-api";

export interface UndoSendToastProps {
  item: QueuedUndoSendItem | null;
  queueCount?: number;
  embedded?: boolean;
  locale?: "zh-CN" | "en";
  onUndone: (id: string, draft: RestoredUndoDraftPayload) => void;
  onSentNow: (id: string, result?: { messageId?: string }) => void;
  onDismiss: () => void;
  onError?: (message: string) => void;
}

const TEXT = {
  "zh-CN": {
    sendingIn: "邮件即将发出",
    sendingNow: "正在立即发送…",
    undoing: "正在撤回…",
    undoEdit: "撤回编辑",
    sendNow: "立即发出",
    retrySend: "重试发出",
    dismiss: "关闭提示",
    noSubject: "(无主题)",
    sendFailed: "立即发送失败，请检查发件设置。",
    undoFailed: "撤回邮件失败。",
  },
  en: {
    sendingIn: "Sending message",
    sendingNow: "Sending now…",
    undoing: "Undoing…",
    undoEdit: "Undo & Edit",
    sendNow: "Send Now",
    retrySend: "Retry Send",
    dismiss: "Dismiss",
    noSubject: "(No subject)",
    sendFailed: "Failed to send message immediately.",
    undoFailed: "Failed to undo send.",
  },
} as const;

export function UndoSendToast(props: UndoSendToastProps) {
  if (!props.item) return null;
  return <UndoSendToastContent key={props.item.id} {...props} item={props.item} />;
}

function UndoSendToastContent({
  item,
  queueCount = 1,
  embedded = false,
  locale: localeProp,
  onUndone,
  onSentNow,
  onDismiss,
  onError,
}: Omit<UndoSendToastProps, "item"> & { item: QueuedUndoSendItem }) {
  const { locale: prefLocale } = useMaildockPreferences();
  const locale = localeProp ?? prefLocale;
  const t = TEXT[locale];

  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [busyAction, setBusyAction] = useState<"undo" | "send" | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [sendFailed, setSendFailed] = useState(false);
  const [retryExhausted, setRetryExhausted] = useState(false);
  const inFlightRef = useRef(false);

  const executeSendNow = useCallback(async () => {
    if (inFlightRef.current || retryExhausted) return;
    inFlightRef.current = true;
    setBusyAction("send");
    setLocalError(null);

    try {
      const res = await sendScheduledNowApi(item.id);
      onSentNow(item.id, { messageId: res.messageId });
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 409) {
        const errMsg = err.message || "";
        if (errMsg.includes("失败")) {
          inFlightRef.current = false;
          setSendFailed(true);
          setRetryExhausted(true);
          setLocalError(errMsg);
          onError?.(errMsg);
          return;
        }
        onSentNow(item.id);
        return;
      }
      inFlightRef.current = false;
      setSendFailed(true);
      const msg = err instanceof Error ? err.message : t.sendFailed;
      setLocalError(msg);
      onError?.(msg);
    } finally {
      setBusyAction(null);
    }
  }, [item.id, onError, onSentNow, retryExhausted, t.sendFailed]);

  const handleUndo = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setBusyAction("undo");
    setLocalError(null);

    try {
      const res = await undoScheduledSendApi(item.id);
      onUndone(item.id, res.draft);
    } catch (err) {
      inFlightRef.current = false;
      const msg = err instanceof Error ? err.message : t.undoFailed;
      setLocalError(msg);
      onError?.(msg);
    } finally {
      setBusyAction(null);
    }
  }, [item.id, onError, onUndone, t.undoFailed]);

  useEffect(() => {
    if (sendFailed) return;
    const interval = setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (current >= item.sendAt && !inFlightRef.current) {
        void executeSendNow();
      }
    }, 250);
    return () => clearInterval(interval);
  }, [item.sendAt, sendFailed, executeSendNow]);

  const remainingMs = Math.max(0, item.sendAt - nowMs);
  const remainingSec = Math.ceil(remainingMs / 1000);
  const totalMs = Math.max(1000, item.delaySeconds * 1000);
  const progressPct = Math.min(100, Math.max(0, (remainingMs / totalMs) * 100));
  const displaySubject = item.subject.trim() || t.noSubject;

  const card = (
    <div
      role="status"
      aria-live="polite"
      style={{ boxShadow: "var(--md-shadow-popover)" }}
      className="pointer-events-auto w-full max-w-lg overflow-hidden rounded-[16px] border border-[var(--md-border)] bg-[var(--md-elevated)]"
    >
      {/* Countdown progress indicator */}
      <div className="h-[2.5px] w-full bg-[var(--md-border-soft)]">
        <div
          className="h-full bg-[var(--md-accent)] transition-[width] duration-200 ease-linear"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      <div className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[0.8125rem] font-semibold text-[var(--md-text)]">
              {busyAction === "send"
                ? t.sendingNow
                : busyAction === "undo"
                  ? t.undoing
                  : t.sendingIn}
            </span>
            {!busyAction && (
              <span className="inline-flex items-center rounded-full bg-[var(--md-selected)] px-2 py-0.5 tabular-nums text-[0.75rem] font-semibold text-[var(--md-accent)]">
                {remainingSec}s
              </span>
            )}
            {queueCount > 1 && (
              <span className="inline-flex items-center rounded-full border border-[var(--md-border)] bg-[var(--md-surface)] px-1.5 py-0.5 tabular-nums text-[0.6875rem] font-medium text-[var(--md-text-2)]">
                1/{queueCount}
              </span>
            )}
          </div>
          <p className="mt-0.5 truncate text-[0.75rem] text-[var(--md-text-2)]">
            {displaySubject}
          </p>
          {localError && (
            <p className="mt-1 text-[0.75rem] font-medium text-[var(--md-danger-text)]">
              {localError}
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handleUndo()}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[10px] border border-[var(--md-border)] bg-[var(--md-surface)] px-3 text-[0.8125rem] font-medium text-[var(--md-text)] transition hover:bg-[var(--md-hover)] disabled:opacity-50 sm:flex-none md:min-h-[34px]"
          >
            <RotateCcw className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} />
            <span>{t.undoEdit}</span>
          </button>

          <button
            type="button"
            disabled={busyAction !== null || retryExhausted}
            onClick={() => void executeSendNow()}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[10px] bg-[var(--md-primary)] px-3.5 text-[0.8125rem] font-medium text-[var(--md-primary-fg)] transition hover:bg-[var(--md-primary-hover)] disabled:opacity-50 sm:flex-none md:min-h-[34px]"
          >
            <Send className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} />
            <span>{sendFailed ? t.retrySend : t.sendNow}</span>
          </button>

          {localError && (
            <button
              type="button"
              aria-label={t.dismiss}
              onClick={onDismiss}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] text-[var(--md-text-3)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)] md:min-h-[34px] md:min-w-[34px]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  );

  if (embedded) {
    return card;
  }

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+4.75rem)] z-50 flex justify-center px-3 md:bottom-6">
      {card}
    </div>
  );
}
