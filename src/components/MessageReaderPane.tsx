"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type {
  ClientAttachment,
  ClientMessageDetail,
  ClientThreadDetail,
  CustomFolderSummary,
} from "@/lib/client/api";
import { getTranslator } from "@/lib/client/i18n";
import { useMaildockPreferences } from "@/lib/client/preferences";
import { useMaildockTheme } from "@/lib/client/theme";
import { serializeIcsEvent } from "@/lib/mail/ics-parser";
import { isPreviewableAttachmentMime } from "@/lib/security/attachment-core";
import type { Locale } from "@/lib/themes";
import type { IcsEventSummary } from "@/lib/v2-types";
import { AccountBadge, AccountDot } from "./AccountBadge";
import { AttachmentPreviewModal } from "./AttachmentPreviewModal";
import { BillSyncBanner } from "./BillSyncBanner";
import {
  ArchiveIcon,
  CalendarIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  ClockIcon,
  CodeIcon,
  ComposeIcon,
  DownloadIcon,
  EyeIcon,
  FileTextIcon,
  FolderIcon,
  ForwardIcon,
  LayersIcon,
  LockIcon,
  MailIcon,
  MailOpenIcon,
  MapPinIcon,
  MoreHorizontalIcon,
  PaperclipIcon,
  ReplyAllIcon,
  ReplyIcon,
  SendIcon,
  ShieldAlertIcon,
  StarIcon,
  TrashIcon,
  UserIcon,
} from "./Icons";
import { UnsubscribeBar } from "./UnsubscribeBar";

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function toDatetimeLocalValue(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function IcsInvitationCard({
  event,
  messageId,
  icsAttachmentId,
  locale,
}: {
  event: IcsEventSummary;
  messageId: string;
  icsAttachmentId?: string | null;
  locale: Locale;
}) {
  const tr = getTranslator(locale);
  const dateLocale = locale === "en" ? "en-US" : "zh-CN";

  const formatRange = () => {
    if (event.startAtMs === null) return "--";
    if (event.allDay) {
      const startStr = new Date(event.startAtMs).toLocaleDateString(dateLocale, {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      });
      return `${startStr} (${tr("reader.icsAllDay")})`;
    }
    const startStr = new Date(event.startAtMs).toLocaleString(dateLocale, {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    if (event.endAtMs === null) return startStr;
    const endStr = new Date(event.endAtMs).toLocaleTimeString(dateLocale, {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    return `${startStr} – ${endStr}`;
  };

  const handleExport = () => {
    if (icsAttachmentId) {
      const link = document.createElement("a");
      link.href = `/api/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(icsAttachmentId)}`;
      link.download = `${event.summary || "event"}.ics`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      return;
    }

    const icsText = serializeIcsEvent(event);
    const blob = new Blob([icsText], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${(event.summary || "event").replace(/[\\/:*?"<>|]/g, "_")}.ics`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const isCancelled = event.status === "CANCELLED" || event.method === "CANCEL";

  return (
    <div className="rounded-xl border border-[var(--md-border)] bg-[var(--md-bg)] p-3.5 shadow-2xs">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--md-selected)] text-[var(--md-selected-bar)]">
            <CalendarIcon className="h-4 w-4" />
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold ${
                  isCancelled
                    ? "bg-[var(--md-danger-bg)] text-[var(--md-danger-text)]"
                    : "bg-[var(--md-selected)] text-[var(--md-selected-bar)]"
                }`}
              >
                {isCancelled ? tr("reader.icsCancelled") : tr("reader.icsBadge")}
              </span>
              <h4 className="truncate text-[13.5px] font-semibold text-[var(--md-text)]">
                {event.summary}
              </h4>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[var(--md-text-2)]">
              <span className="inline-flex items-center gap-1 tabular-nums">
                <ClockIcon className="h-3.5 w-3.5 text-[var(--md-text-3)]" />
                <span>{formatRange()}</span>
              </span>
              {event.location && (
                <span className="inline-flex items-center gap-1">
                  <MapPinIcon className="h-3.5 w-3.5 text-[var(--md-text-3)]" />
                  <span>
                    {tr("reader.icsLocation")}
                    {event.location}
                  </span>
                </span>
              )}
              {(event.organizerName || event.organizerEmail) && (
                <span className="inline-flex items-center gap-1">
                  <UserIcon className="h-3.5 w-3.5 text-[var(--md-text-3)]" />
                  <span>
                    {tr("reader.icsOrganizer")}
                    {event.organizerName || event.organizerEmail}
                  </span>
                </span>
              )}
            </div>

            {event.attendees.length > 0 && (
              <div className="text-[11.5px] text-[var(--md-text-3)]">
                {tr("reader.icsAttendees")}
                {event.attendees
                  .slice(0, 6)
                  .map((a) => a.name || a.email)
                  .join(locale === "en" ? ", " : "、")}
                {event.attendees.length > 6 ? ` (+${event.attendees.length - 6})` : ""}
              </div>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={handleExport}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-3 py-1.5 text-[12px] font-medium text-[var(--md-text)] transition hover:border-[var(--md-accent)] hover:bg-[var(--md-hover)]"
        >
          <DownloadIcon className="h-3.5 w-3.5 text-[var(--md-accent)]" />
          <span>{tr("reader.icsExport")}</span>
        </button>
      </div>
    </div>
  );
}

export function MessageReaderPane({
  detail,
  threadDetail = null,
  loading,
  isDark,
  customFolders,
  quickReplyText,
  quickReplySending,
  quickReplyRef,
  mobileVisible = true,
  moreMenuOpen,
  onMoreMenuOpenChange,
  onBackToList,
  onNotify,
  onChangeQuickReply,
  onSendQuickReply,
  onExpandReply,
  onForward,
  onAction,
  onSnooze,
  onMoveCustomFolder,
  onComposeMailto,
  onLoadRemoteImages,
  onContinueDraft,
}: {
  detail: ClientMessageDetail | null;
  threadDetail?: ClientThreadDetail | null;
  loading: boolean;
  isDark: boolean;
  customFolders: CustomFolderSummary[];
  quickReplyText: string;
  quickReplySending: boolean;
  quickReplyRef: RefObject<HTMLTextAreaElement | null>;
  mobileVisible?: boolean;
  moreMenuOpen?: boolean;
  onMoreMenuOpenChange?: (open: boolean) => void;
  onBackToList?: () => void;
  onNotify?: (text: string, type?: "ok" | "err") => void;
  onChangeQuickReply: (val: string) => void;
  onSendQuickReply: () => void;
  onExpandReply: (replyAll: boolean, targetMessage?: ClientMessageDetail) => void;
  onForward: (targetMessage?: ClientMessageDetail) => void;
  onAction: (
    action: {
      isRead?: boolean;
      isStarred?: boolean;
      archive?: boolean;
      trash?: boolean;
    },
    targetMessage?: ClientMessageDetail
  ) => void;
  onSnooze: (snoozedUntil: number | null) => void;
  onMoveCustomFolder: (customFolder: string | null) => void;
  onComposeMailto: (email: string, subject: string) => void;
  onLoadRemoteImages: () => void;
  onContinueDraft: (detail: ClientMessageDetail) => void;
}) {
  const { themeId } = useMaildockTheme();
  const { locale, defaultView } = useMaildockPreferences();
  const tr = getTranslator(locale);

  const [viewOverride, setViewOverride] = useState<{
    id: string;
    mode: "html" | "text";
  } | null>(null);
  const [previewTarget, setPreviewTarget] = useState<{
    messageId: string;
    attachment: ClientAttachment;
  } | null>(null);
  const [internalMoreOpen, setInternalMoreOpen] = useState(false);
  const [moreSubPanel, setMoreSubPanel] = useState<"root" | "snooze" | "move">("root");
  const [customSnoozeInput, setCustomSnoozeInput] = useState(() =>
    toDatetimeLocalValue(Date.now() + 3 * 60 * 60 * 1000)
  );
  const [newFolderInput, setNewFolderInput] = useState("");
  const moreMenuRef = useRef<HTMLDivElement>(null);

  const [expandedOverrides, setExpandedOverrides] = useState<Map<string, boolean>>(new Map());

  const isMoreMenuOpen = moreMenuOpen ?? internalMoreOpen;
  const activeSubPanel = isMoreMenuOpen ? moreSubPanel : "root";
  const setMoreMenuOpen = useCallback(
    (open: boolean) => {
      setMoreSubPanel("root");
      if (onMoreMenuOpenChange) {
        onMoreMenuOpenChange(open);
      } else {
        setInternalMoreOpen(open);
      }
    },
    [onMoreMenuOpenChange]
  );

  useEffect(() => {
    if (!isMoreMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (!moreMenuRef.current?.contains(e.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setMoreMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [isMoreMenuOpen, setMoreMenuOpen]);

  const viewMode: "html" | "text" =
    detail && viewOverride?.id === detail.id ? viewOverride.mode : defaultView;

  const setViewMode = (mode: "html" | "text") => {
    if (!detail) return;
    setViewOverride({ id: detail.id, mode });
  };

  const visibilityClass = mobileVisible ? "flex" : "hidden md:flex";

  const mobileBackBar = onBackToList ? (
    <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--md-border)] bg-[var(--md-list)] px-2 py-1 md:hidden">
      <button
        type="button"
        onClick={onBackToList}
        className="inline-flex min-h-[44px] items-center rounded-lg px-2.5 text-[13.5px] font-medium text-[var(--md-accent)] transition active:bg-[var(--md-hover)]"
      >
        {tr("reader.backToList")}
      </button>
      {detail && (
        <AccountBadge
          label={detail.accountDisplayName || detail.accountEmail}
          colorKey={detail.accountBadgeColor}
          isDark={isDark}
        />
      )}
    </div>
  ) : null;

  if (loading) {
    return (
      <main
        className={`${visibilityClass} min-w-0 flex-1 flex-col overflow-x-hidden bg-[var(--md-surface)]`}
      >
        {mobileBackBar}
        <div className="flex flex-1 items-center justify-center p-6 text-[13px] text-[var(--md-text-3)]">
          {tr("reader.loading")}
        </div>
      </main>
    );
  }

  if (!detail) {
    return (
      <main
        className={`${visibilityClass} min-w-0 flex-1 flex-col overflow-x-hidden bg-[var(--md-surface)]`}
      >
        {mobileBackBar}
        <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--md-border)] bg-[var(--md-bg)] text-[var(--md-text-3)]">
            <MailIcon className="h-5 w-5" />
          </div>
          <h3 className="mt-3 text-[14px] font-semibold tracking-apple text-[var(--md-text)]">
            {tr("reader.emptyTitle")}
          </h3>
          <p className="mt-1.5 max-w-sm text-[12px] leading-relaxed text-[var(--md-text-3)]">
            {tr("reader.emptyDescBefore")}{" "}
            <kbd className="rounded border border-[var(--md-border)] bg-[var(--md-bg)] px-1 font-mono text-[11px] text-[var(--md-text-2)]">
              j
            </kbd>{" "}
            /{" "}
            <kbd className="rounded border border-[var(--md-border)] bg-[var(--md-bg)] px-1 font-mono text-[11px] text-[var(--md-text-2)]">
              k
            </kbd>{" "}
            {tr("reader.emptyDescMiddle")}{" "}
            <kbd className="rounded border border-[var(--md-border)] bg-[var(--md-bg)] px-1 font-mono text-[11px] text-[var(--md-text-2)]">
              ?
            </kbd>{" "}
            {tr("reader.emptyDescAfter")}
          </p>
        </div>
      </main>
    );
  }

  const threadMessages =
    threadDetail && threadDetail.messages.length > 1 ? threadDetail.messages : null;
  const activeReplyTarget = threadMessages
    ? threadMessages[threadMessages.length - 1]!
    : detail;

  const formatDate = (ms: number) =>
    new Date(ms).toLocaleString(locale === "en" ? "en-US" : "zh-CN", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });

  const isDraft = activeReplyTarget.folderRole === "drafts";

  const isMessageExpanded = (msg: ClientMessageDetail, idx: number, total: number): boolean => {
    const override = expandedOverrides.get(msg.id);
    if (override !== undefined) return override;
    return idx === total - 1 || !msg.isRead;
  };

  const toggleExpanded = (msg: ClientMessageDetail, currentExpanded: boolean) => {
    setExpandedOverrides((prev) => {
      const next = new Map(prev);
      next.set(msg.id, !currentExpanded);
      return next;
    });
  };

  const expandAllInThread = () => {
    if (!threadMessages) return;
    setExpandedOverrides((prev) => {
      const next = new Map(prev);
      for (const m of threadMessages) next.set(m.id, true);
      return next;
    });
  };

  const collapseOlderInThread = () => {
    if (!threadMessages) return;
    setExpandedOverrides((prev) => {
      const next = new Map(prev);
      threadMessages.forEach((m, idx) => {
        next.set(m.id, idx === threadMessages.length - 1);
      });
      return next;
    });
  };

  const renderMessageContent = (msg: ClientMessageDetail) => (
    <div className="space-y-4">
      {/* Safe List-Unsubscribe Bar */}
      <UnsubscribeBar
        listUnsubscribeUrl={msg.listUnsubscribeUrl}
        onComposeMailto={onComposeMailto}
      />

      {/* Remote resource blocking privacy bar */}
      {msg.blockedRemoteCount > 0 && !msg.allowRemoteImages && (
        <div
          style={{
            borderColor: "var(--md-warn-border)",
            backgroundColor: "var(--md-warn-bg)",
            color: "var(--md-warn-text)",
          }}
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-[12px]"
        >
          <div className="flex min-w-0 items-center gap-2">
            <ShieldAlertIcon className="h-4 w-4 shrink-0" />
            <span className="break-words">
              {tr("reader.blockedImagesBefore")}{" "}
              <span className="tabular-nums font-semibold">{msg.blockedRemoteCount}</span>{" "}
              {tr("reader.blockedImagesAfter")}
            </span>
          </div>
          <button
            type="button"
            onClick={onLoadRemoteImages}
            style={{
              borderColor: "var(--md-warn-border)",
              color: "var(--md-warn-text)",
            }}
            className="min-h-[44px] rounded-[10px] border bg-[var(--md-surface)] px-3 py-1 text-[0.75rem] font-medium transition hover:bg-[var(--md-hover)] md:min-h-[28px] md:px-2.5"
          >
            {tr("reader.loadRemoteImages")}
          </button>
        </div>
      )}

      {/* Bill / Subscription Recognition & Safe Export / finance-tracker Sync */}
      <BillSyncBanner messageId={msg.id} onNotify={onNotify} />

      {/* ICS Calendar Invitation Card */}
      {msg.ics && (
        <IcsInvitationCard
          event={msg.ics}
          messageId={msg.id}
          icsAttachmentId={msg.icsAttachmentId}
          locale={locale}
        />
      )}

      {/* Sandboxed Body */}
      {viewMode === "html" ? (
        <div className="min-h-[260px] flex-1 overflow-hidden rounded-xl border border-[var(--md-border)] bg-[var(--md-surface)]">
          <iframe
            key={`${msg.id}-${msg.allowRemoteImages ? "remote" : "safe"}-${themeId}`}
            title={tr("reader.iframeTitle")}
            sandbox="allow-popups allow-popups-to-escape-sandbox"
            src={`/api/messages/${encodeURIComponent(msg.id)}/body?allowRemote=${
              msg.allowRemoteImages ? "1" : "0"
            }&theme=${encodeURIComponent(themeId)}`}
            className="h-full min-h-[280px] w-full border-0 bg-[var(--md-surface)]"
          />
        </div>
      ) : (
        <pre
          style={{ fontFamily: "var(--md-font-sans)" }}
          className="flex-1 whitespace-pre-wrap break-words rounded-xl border border-[var(--md-border)] bg-[var(--md-bg)] p-4 text-[var(--md-font-size-base)] leading-relaxed text-[var(--md-text)]"
        >
          {msg.textBody || tr("reader.emptyBody")}
        </pre>
      )}

      {/* Attachments Section */}
      {msg.attachments.length > 0 && (
        <div className="space-y-2 border-t border-[var(--md-border-soft)] pt-3">
          <div className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--md-text-2)]">
            <PaperclipIcon className="h-3.5 w-3.5" />
            <span className="tabular-nums">
              {tr("reader.attachments")} ({msg.attachments.length})
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {msg.attachments.map((att) =>
              att.isBlocked ? (
                <div
                  key={att.id}
                  style={{
                    borderColor: "var(--md-danger-border)",
                    backgroundColor: "var(--md-danger-bg)",
                    color: "var(--md-danger-text)",
                  }}
                  className="flex max-w-full items-center gap-2 rounded-xl border px-3 py-2 text-[12px]"
                  title={att.blockReason || tr("reader.blockedReasonFallback")}
                >
                  <ShieldAlertIcon className="h-4 w-4 shrink-0" />
                  <div className="min-w-0">
                    <div className="max-w-[200px] truncate font-medium">{att.filename}</div>
                    <div className="text-[11px] opacity-85">
                      {tr("reader.blockedDownloadPrefix")}{" "}
                      {att.blockReason || tr("reader.blockedRiskFallback")}
                    </div>
                  </div>
                </div>
              ) : att.isCached === false ? (
                <div
                  key={att.id}
                  className="flex max-w-full items-center gap-2.5 rounded-xl border border-dashed border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-2 text-[12px] text-[var(--md-text-3)]"
                >
                  <PaperclipIcon className="h-4 w-4 shrink-0" />
                  <div className="min-w-0">
                    <div className="max-w-[200px] truncate font-medium text-[var(--md-text-2)]">
                      {att.filename}
                    </div>
                    <div className="tabular-nums text-[11px]">
                      {formatFileSize(att.size)} · {tr("reader.attachmentPurged")}
                    </div>
                  </div>
                </div>
              ) : (
                <div
                  key={att.id}
                  className="flex min-h-[44px] max-w-full items-center gap-2 rounded-xl border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-2 text-[0.75rem] text-[var(--md-text)] md:min-h-0"
                >
                  <div className="min-w-0">
                    <div className="max-w-[200px] truncate font-medium">{att.filename}</div>
                    <div className="tabular-nums text-[0.6875rem] text-[var(--md-text-3)]">
                      {formatFileSize(att.size)} · {att.mimeType}
                    </div>
                  </div>

                  {isPreviewableAttachmentMime(att.mimeType, att.filename) && (
                    <button
                      type="button"
                      onClick={() => setPreviewTarget({ messageId: msg.id, attachment: att })}
                      title={tr("reader.previewAttachment")}
                      className="inline-flex min-h-[44px] items-center gap-1 rounded-[10px] border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-1 text-[0.6875rem] font-medium text-[var(--md-accent)] transition hover:border-[var(--md-accent)] hover:bg-[var(--md-hover)] md:min-h-[28px] md:px-2"
                    >
                      <EyeIcon className="h-3.5 w-3.5" />
                      <span>{tr("reader.previewAttachment")}</span>
                    </button>
                  )}

                  <a
                    href={`/api/messages/${msg.id}/attachments/${att.id}`}
                    download={att.filename}
                    aria-label={`${tr("preview.download")} ${att.filename}`}
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] p-1 text-[var(--md-accent)] transition hover:bg-[var(--md-hover)] md:min-h-[28px] md:min-w-[28px]"
                  >
                    <DownloadIcon className="h-4 w-4" />
                  </a>
                </div>
              )
            )}
          </div>
        </div>
      )}
    </div>
  );

  const getTomorrowMorning = () => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
    return d.getTime();
  };

  const getNextMondayMorning = () => {
    const d = new Date();
    const day = d.getDay();
    const diff = day === 0 ? 1 : 8 - day;
    d.setDate(d.getDate() + diff);
    d.setHours(9, 0, 0, 0);
    return d.getTime();
  };

  const allThreadExpanded = threadMessages
    ? threadMessages.every((m, idx) => isMessageExpanded(m, idx, threadMessages.length))
    : false;

  const hasMoreActiveState = Boolean(detail.snoozedUntil || detail.customFolder);

  return (
    <main
      className={`${visibilityClass} min-w-0 flex-1 flex-col bg-[var(--md-surface)]`}
    >
      {mobileBackBar}

      {/* Minimal Single-Row Apple Mail Action Toolbar (Zero-Wrap 1280px -> 390px) */}
      <div className="relative z-20 flex flex-nowrap items-center justify-between gap-2 border-b border-[var(--md-border)] px-2 py-1 md:px-5 md:py-2">
        {/* Left Group: Draft Primary Actions OR 4 Borderless Core Triage Icons */}
        <div className="flex shrink-0 items-center gap-0.5 md:gap-1">
          {isDraft ? (
            <>
              <button
                type="button"
                onClick={() => onContinueDraft(activeReplyTarget)}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] bg-[var(--md-primary)] px-3 py-1 text-[0.75rem] font-medium text-[var(--md-primary-fg)] transition hover:bg-[var(--md-primary-hover)] md:min-h-[30px]"
              >
                <ComposeIcon className="h-3.5 w-3.5" />
                <span>{tr("reader.continueDraft")}</span>
              </button>
              <button
                type="button"
                onClick={() => onAction({ trash: true }, activeReplyTarget)}
                title={tr("reader.trashTitle")}
                aria-label={tr("reader.deleteForever")}
                style={{ color: "var(--md-danger-text)" }}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg transition hover:bg-[var(--md-danger-bg)] md:min-h-[30px] md:min-w-[30px]"
              >
                <TrashIcon className="h-4 w-4" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onAction({ archive: true }, activeReplyTarget)}
                title={tr("reader.archiveTitle")}
                aria-label={tr("reader.archive")}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--md-text-2)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)] md:min-h-[30px] md:min-w-[30px]"
              >
                <ArchiveIcon className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => onAction({ trash: true }, activeReplyTarget)}
                title={tr("reader.trashTitle")}
                aria-label={
                  activeReplyTarget.folderRole === "trash"
                    ? tr("reader.deleteForever")
                    : tr("reader.moveToTrash")
                }
                style={{ color: "var(--md-danger-text)" }}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg transition hover:bg-[var(--md-danger-bg)] md:min-h-[30px] md:min-w-[30px]"
              >
                <TrashIcon className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() =>
                  onAction({ isRead: !activeReplyTarget.isRead }, activeReplyTarget)
                }
                title={tr("reader.toggleReadTitle")}
                aria-label={
                  activeReplyTarget.isRead ? tr("reader.markUnread") : tr("reader.markRead")
                }
                aria-pressed={!activeReplyTarget.isRead}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--md-text-2)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)] md:min-h-[30px] md:min-w-[30px]"
              >
                {activeReplyTarget.isRead ? (
                  <MailIcon className="h-4 w-4" />
                ) : (
                  <MailOpenIcon className="h-4 w-4 text-[var(--md-accent)]" />
                )}
              </button>

              <button
                type="button"
                onClick={() =>
                  onAction({ isStarred: !activeReplyTarget.isStarred }, activeReplyTarget)
                }
                title={tr("reader.starTitle")}
                aria-label={
                  activeReplyTarget.isStarred ? tr("reader.starred") : tr("reader.star")
                }
                aria-pressed={activeReplyTarget.isStarred}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--md-text-2)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)] md:min-h-[30px] md:min-w-[30px]"
              >
                <StarIcon
                  filled={activeReplyTarget.isStarred}
                  style={activeReplyTarget.isStarred ? { color: "var(--md-star)" } : undefined}
                  className="h-4 w-4"
                />
              </button>
            </>
          )}
        </div>

        {/* Right Group: Subtle Divider + Apple Mail Reply Segmented Icons + More (...) Popover */}
        <div className="flex shrink-0 items-center gap-1 md:gap-1.5">
          {!isDraft && (
            <>
              <span
                aria-hidden="true"
                className="mx-0.5 hidden h-4 w-px shrink-0 bg-[var(--md-border)] sm:inline-block"
              />
              <div
                role="group"
                aria-label={tr("reader.replyGroupAria")}
                className="inline-flex items-center rounded-[10px] bg-[var(--md-surface-2)]/70 p-0.5"
              >
                <button
                  type="button"
                  onClick={() => onExpandReply(false, activeReplyTarget)}
                  title={tr("reader.reply")}
                  aria-label={tr("reader.reply")}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[8px] text-[var(--md-text-2)] transition hover:bg-[var(--md-surface)] hover:text-[var(--md-text)] md:min-h-[28px] md:min-w-[30px]"
                >
                  <ReplyIcon className="h-4 w-4" />
                </button>
                <span
                  aria-hidden="true"
                  className="hidden h-3.5 w-px bg-[var(--md-border)] min-[420px]:inline-block"
                />
                <button
                  type="button"
                  onClick={() => onExpandReply(true, activeReplyTarget)}
                  title={tr("reader.replyAll")}
                  aria-label={tr("reader.replyAll")}
                  className="hidden min-h-[44px] min-w-[44px] items-center justify-center rounded-[8px] text-[var(--md-text-2)] transition hover:bg-[var(--md-surface)] hover:text-[var(--md-text)] min-[420px]:inline-flex md:min-h-[28px] md:min-w-[30px]"
                >
                  <ReplyAllIcon className="h-4 w-4" />
                </button>
                <span
                  aria-hidden="true"
                  className="hidden h-3.5 w-px bg-[var(--md-border)] min-[420px]:inline-block"
                />
                <button
                  type="button"
                  onClick={() => onForward(activeReplyTarget)}
                  title={tr("reader.forward")}
                  aria-label={tr("reader.forward")}
                  className="hidden min-h-[44px] min-w-[44px] items-center justify-center rounded-[8px] text-[var(--md-text-2)] transition hover:bg-[var(--md-surface)] hover:text-[var(--md-text)] min-[420px]:inline-flex md:min-h-[28px] md:min-w-[30px]"
                >
                  <ForwardIcon className="h-4 w-4" />
                </button>
              </div>
            </>
          )}

          {/* More (...) Menu Popover */}
          <div ref={moreMenuRef} className="relative">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={isMoreMenuOpen}
              aria-label={tr("reader.moreActions")}
              title={tr("reader.moreActions")}
              onClick={() => setMoreMenuOpen(!isMoreMenuOpen)}
              className={`relative inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg transition md:min-h-[30px] md:min-w-[30px] ${
                isMoreMenuOpen
                  ? "bg-[var(--md-selected)] text-[var(--md-accent)]"
                  : "text-[var(--md-text-2)] hover:bg-[var(--md-hover)] hover:text-[var(--md-text)]"
              }`}
            >
              <MoreHorizontalIcon className="h-4 w-4" />
              {!isDraft && hasMoreActiveState && (
                <span
                  aria-hidden="true"
                  className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-[var(--md-accent)] md:right-1 md:top-1"
                />
              )}
            </button>

            {isMoreMenuOpen && (
              <div
                role="menu"
                aria-label={tr("reader.moreActions")}
                style={{ boxShadow: "var(--md-shadow-popover)" }}
                className="md-glass-panel absolute right-0 top-full z-40 mt-1.5 max-h-[70vh] w-64 max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-[14px] p-1.5"
              >
                {/* Compact mobile (< 420px) reply all & forward fallback */}
                {!isDraft && (
                  <div className="mb-1 space-y-0.5 border-b border-[var(--md-border-soft)] pb-1 min-[420px]:hidden">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        onExpandReply(true, activeReplyTarget);
                      }}
                      className="flex min-h-[44px] w-full items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-[0.75rem] text-[var(--md-text)] transition hover:bg-[var(--md-hover)]"
                    >
                      <ReplyAllIcon className="h-3.5 w-3.5 text-[var(--md-text-2)]" />
                      <span>{tr("reader.replyAll")}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        onForward(activeReplyTarget);
                      }}
                      className="flex min-h-[44px] w-full items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-[0.75rem] text-[var(--md-text)] transition hover:bg-[var(--md-hover)]"
                    >
                      <ForwardIcon className="h-3.5 w-3.5 text-[var(--md-text-2)]" />
                      <span>{tr("reader.forward")}</span>
                    </button>
                  </div>
                )}

                {/* 1 & 2: Snooze + Move to Custom Folder (non-draft) */}
                {!isDraft && (
                  <div className="space-y-0.5">
                    {/* Snooze expandable item */}
                    <button
                      type="button"
                      role="menuitem"
                      aria-expanded={activeSubPanel === "snooze"}
                      onClick={() =>
                        setMoreSubPanel((prev) => (prev === "snooze" ? "root" : "snooze"))
                      }
                      className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-[0.75rem] transition md:min-h-[32px] ${
                        activeSubPanel === "snooze" || detail.snoozedUntil
                          ? "bg-[var(--md-selected)] font-medium text-[var(--md-text)]"
                          : "text-[var(--md-text)] hover:bg-[var(--md-hover)]"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <ClockIcon className="h-3.5 w-3.5 shrink-0 text-[var(--md-accent)]" />
                        <span className="truncate">{tr("reader.snooze")}</span>
                      </span>
                      {activeSubPanel === "snooze" ? (
                        <ChevronUpIcon className="h-3.5 w-3.5 shrink-0 text-[var(--md-text-3)]" />
                      ) : (
                        <ChevronDownIcon className="h-3.5 w-3.5 shrink-0 text-[var(--md-text-3)]" />
                      )}
                    </button>

                    {activeSubPanel === "snooze" && (
                      <div className="my-1 space-y-1 rounded-[10px] border border-[var(--md-border-soft)] bg-[var(--md-surface)] p-2">
                        <button
                          type="button"
                          onClick={() => {
                            onSnooze(Date.now() + 60 * 60 * 1000);
                            setMoreMenuOpen(false);
                          }}
                          className="flex min-h-[44px] w-full items-center rounded-lg px-2 py-1 text-left text-[0.75rem] text-[var(--md-text)] transition hover:bg-[var(--md-hover)] md:min-h-[28px]"
                        >
                          {tr("reader.snooze1h")}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onSnooze(getTomorrowMorning());
                            setMoreMenuOpen(false);
                          }}
                          className="flex min-h-[44px] w-full items-center rounded-lg px-2 py-1 text-left text-[0.75rem] text-[var(--md-text)] transition hover:bg-[var(--md-hover)] md:min-h-[28px]"
                        >
                          {tr("reader.snoozeTomorrow")}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onSnooze(getNextMondayMorning());
                            setMoreMenuOpen(false);
                          }}
                          className="flex min-h-[44px] w-full items-center rounded-lg px-2 py-1 text-left text-[0.75rem] text-[var(--md-text)] transition hover:bg-[var(--md-hover)] md:min-h-[28px]"
                        >
                          {tr("reader.snoozeNextWeek")}
                        </button>

                        <div className="space-y-1 border-t border-[var(--md-border-soft)] pt-1.5">
                          <span className="block text-[0.6875rem] text-[var(--md-text-3)]">
                            {tr("reader.snoozeCustom")}
                          </span>
                          <div className="flex items-center gap-1">
                            <input
                              type="datetime-local"
                              value={customSnoozeInput}
                              onChange={(e) => setCustomSnoozeInput(e.target.value)}
                              className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-2 py-1 text-[0.6875rem] text-[var(--md-text)] md:min-h-[28px]"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const ts = new Date(customSnoozeInput).getTime();
                                if (Number.isFinite(ts) && ts > Date.now()) {
                                  onSnooze(ts);
                                  setMoreMenuOpen(false);
                                }
                              }}
                              className="min-h-[44px] shrink-0 rounded-lg bg-[var(--md-primary)] px-2.5 py-1 text-[0.6875rem] font-medium text-[var(--md-primary-fg)] md:min-h-[28px] md:px-2"
                            >
                              {tr("reader.snoozeApply")}
                            </button>
                          </div>
                        </div>

                        {detail.snoozedUntil && (
                          <button
                            type="button"
                            onClick={() => {
                              onSnooze(null);
                              setMoreMenuOpen(false);
                            }}
                            style={{ color: "var(--md-danger-text)" }}
                            className="flex min-h-[44px] w-full items-center rounded-lg border-t border-[var(--md-border-soft)] px-2 py-1 text-left text-[0.75rem] transition hover:bg-[var(--md-danger-bg)] md:min-h-[28px]"
                          >
                            {tr("reader.snoozeClear")}
                          </button>
                        )}
                      </div>
                    )}

                    {/* Move to Custom Folder expandable item */}
                    <button
                      type="button"
                      role="menuitem"
                      aria-expanded={activeSubPanel === "move"}
                      onClick={() =>
                        setMoreSubPanel((prev) => (prev === "move" ? "root" : "move"))
                      }
                      className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-[0.75rem] transition md:min-h-[32px] ${
                        activeSubPanel === "move" || detail.customFolder
                          ? "bg-[var(--md-selected)] font-medium text-[var(--md-text)]"
                          : "text-[var(--md-text)] hover:bg-[var(--md-hover)]"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <FolderIcon className="h-3.5 w-3.5 shrink-0 text-[var(--md-text-2)]" />
                        <span className="truncate">
                          {detail.customFolder
                            ? `${tr("reader.moveFolder")}: ${detail.customFolder}`
                            : tr("reader.moveFolderTitle")}
                        </span>
                      </span>
                      {activeSubPanel === "move" ? (
                        <ChevronUpIcon className="h-3.5 w-3.5 shrink-0 text-[var(--md-text-3)]" />
                      ) : (
                        <ChevronDownIcon className="h-3.5 w-3.5 shrink-0 text-[var(--md-text-3)]" />
                      )}
                    </button>

                    {activeSubPanel === "move" && (
                      <div className="my-1 space-y-1 rounded-[10px] border border-[var(--md-border-soft)] bg-[var(--md-surface)] p-2">
                        {customFolders.map((f) => (
                          <button
                            key={f.name}
                            type="button"
                            onClick={() => {
                              onMoveCustomFolder(f.name);
                              setMoreMenuOpen(false);
                            }}
                            className={`flex min-h-[44px] w-full items-center justify-between rounded-lg px-2 py-1 text-left text-[0.75rem] transition md:min-h-[28px] ${
                              detail.customFolder === f.name
                                ? "bg-[var(--md-selected)] font-semibold text-[var(--md-text)]"
                                : "text-[var(--md-text)] hover:bg-[var(--md-hover)]"
                            }`}
                          >
                            <span className="truncate">{f.name}</span>
                            <span className="tabular-nums text-[0.6875rem] text-[var(--md-text-3)]">
                              {f.count}
                            </span>
                          </button>
                        ))}

                        {detail.customFolder && (
                          <button
                            type="button"
                            onClick={() => {
                              onMoveCustomFolder(null);
                              setMoreMenuOpen(false);
                            }}
                            className="flex min-h-[44px] w-full items-center rounded-lg px-2 py-1 text-left text-[0.75rem] text-[var(--md-text-2)] transition hover:bg-[var(--md-hover)] md:min-h-[28px]"
                          >
                            {tr("reader.moveFolderNone")}
                          </button>
                        )}

                        <div className="flex items-center gap-1 border-t border-[var(--md-border-soft)] pt-1.5">
                          <input
                            type="text"
                            value={newFolderInput}
                            onChange={(e) => setNewFolderInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && newFolderInput.trim()) {
                                e.preventDefault();
                                onMoveCustomFolder(newFolderInput.trim());
                                setNewFolderInput("");
                                setMoreMenuOpen(false);
                              }
                            }}
                            placeholder={tr("workspace.customFolderPlaceholder")}
                            className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-2 py-1 text-[0.6875rem] text-[var(--md-text)] outline-none focus:border-[var(--md-accent)] md:min-h-[28px]"
                          />
                          <button
                            type="button"
                            disabled={!newFolderInput.trim()}
                            onClick={() => {
                              if (!newFolderInput.trim()) return;
                              onMoveCustomFolder(newFolderInput.trim());
                              setNewFolderInput("");
                              setMoreMenuOpen(false);
                            }}
                            className="min-h-[44px] shrink-0 rounded-lg bg-[var(--md-primary)] px-2.5 py-1 text-[0.6875rem] font-medium text-[var(--md-primary-fg)] disabled:opacity-50 md:min-h-[28px] md:px-2"
                          >
                            {tr("reader.moveFolderCreate")}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* 3 & 4: Safe HTML / Plain Text radio toggle */}
                <div
                  className={
                    !isDraft ? "my-1 border-t border-[var(--md-border-soft)] pt-1" : ""
                  }
                >
                  <div className="px-2.5 pb-1 pt-0.5 text-[0.6875rem] font-semibold text-[var(--md-text-3)]">
                    {tr("reader.viewModeSection")}
                  </div>
                  <div className="space-y-0.5">
                    <button
                      type="button"
                      role="menuitemradio"
                      aria-checked={viewMode === "html"}
                      onClick={() => {
                        setViewMode("html");
                        setMoreMenuOpen(false);
                      }}
                      className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-[0.75rem] transition md:min-h-[30px] ${
                        viewMode === "html"
                          ? "bg-[var(--md-selected)] font-medium text-[var(--md-text)]"
                          : "text-[var(--md-text)] hover:bg-[var(--md-hover)]"
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <CodeIcon className="h-3.5 w-3.5 text-[var(--md-text-2)]" />
                        <span>{tr("reader.safeHtmlMode")}</span>
                      </span>
                      {viewMode === "html" && (
                        <CheckIcon className="h-3.5 w-3.5 text-[var(--md-accent)]" />
                      )}
                    </button>
                    <button
                      type="button"
                      role="menuitemradio"
                      aria-checked={viewMode === "text"}
                      onClick={() => {
                        setViewMode("text");
                        setMoreMenuOpen(false);
                      }}
                      className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-[0.75rem] transition md:min-h-[30px] ${
                        viewMode === "text"
                          ? "bg-[var(--md-selected)] font-medium text-[var(--md-text)]"
                          : "text-[var(--md-text)] hover:bg-[var(--md-hover)]"
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <FileTextIcon className="h-3.5 w-3.5 text-[var(--md-text-2)]" />
                        <span>{tr("reader.plainTextMode")}</span>
                      </span>
                      {viewMode === "text" && (
                        <CheckIcon className="h-3.5 w-3.5 text-[var(--md-accent)]" />
                      )}
                    </button>
                  </div>
                </div>

                {/* 5: Export .eml */}
                <div className="mt-1 border-t border-[var(--md-border-soft)] pt-1">
                  <a
                    role="menuitem"
                    href={`/api/messages/${encodeURIComponent(activeReplyTarget.id)}/export`}
                    download
                    onClick={() => setMoreMenuOpen(false)}
                    className="flex min-h-[44px] w-full items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-[0.75rem] text-[var(--md-text)] transition hover:bg-[var(--md-hover)] md:min-h-[30px]"
                  >
                    <DownloadIcon className="h-3.5 w-3.5 text-[var(--md-text-2)]" />
                    <span>{tr("reader.exportEmlFull")}</span>
                  </a>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Email Header + Unsubscribe + Remote Resource Banner + Bill Sync Banner + Thread or Single Body */}
      <div
        style={{
          paddingLeft: "var(--md-reader-px)",
          paddingRight: "var(--md-reader-px)",
          paddingTop: "var(--md-reader-py)",
          paddingBottom: isDraft
            ? "max(var(--md-reader-py), calc(env(safe-area-inset-bottom) + 1rem))"
            : "var(--md-reader-py)",
        }}
        className="flex min-h-0 flex-1 flex-col space-y-4 overflow-y-auto overflow-x-hidden"
      >
        {threadMessages ? (
          <>
            {/* Thread Subject & Controls Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--md-border-soft)] pb-3">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--md-selected)] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[var(--md-selected-bar)]">
                    <LayersIcon className="h-3 w-3" />
                    <span>
                      {threadMessages.length} {tr("reader.threadCountSuffix")}
                    </span>
                  </span>
                  {detail.customFolder && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-[var(--md-border)] bg-[var(--md-surface-2)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--md-text-2)]">
                      <FolderIcon className="h-3 w-3" />
                      <span>{detail.customFolder}</span>
                    </span>
                  )}
                  {detail.snoozedUntil && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-[var(--md-selected-bar)]/40 bg-[var(--md-selected)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--md-text)]">
                      <ClockIcon className="h-3 w-3 text-[var(--md-accent)]" />
                      <span>
                        {tr("reader.snoozeActivePrefix")}{" "}
                        {new Date(detail.snoozedUntil).toLocaleString(
                          locale === "en" ? "en-US" : "zh-CN",
                          { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }
                        )}
                      </span>
                    </span>
                  )}
                </div>
                <h1 className="min-w-0 break-words text-[17px] font-semibold leading-snug tracking-apple text-[var(--md-text)] md:text-[18px]">
                  {threadDetail?.thread.subject || detail.subject}
                </h1>
              </div>

              <button
                type="button"
                aria-pressed={allThreadExpanded}
                onClick={allThreadExpanded ? collapseOlderInThread : expandAllInThread}
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-[10px] px-2.5 py-1 text-[0.75rem] font-medium text-[var(--md-text-2)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)] md:min-h-[28px]"
              >
                {allThreadExpanded ? (
                  <ChevronUpIcon className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDownIcon className="h-3.5 w-3.5" />
                )}
                <span>
                  {allThreadExpanded
                    ? tr("reader.threadCollapseOlder")
                    : tr("reader.threadExpandAll")}
                </span>
              </button>
            </div>

            {/* Thread Messages Accordion */}
            <div className="space-y-3">
              {threadMessages.map((msg, idx) => {
                const expanded = isMessageExpanded(msg, idx, threadMessages.length);
                return (
                  <div
                    key={msg.id}
                    className="rounded-xl border border-[var(--md-border)] bg-[var(--md-surface)] transition"
                  >
                    <button
                      type="button"
                      aria-expanded={expanded}
                      onClick={() => toggleExpanded(msg, expanded)}
                      className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-[var(--md-hover)]/60"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
                          <AccountDot
                            colorKey={msg.accountBadgeColor}
                            isDark={isDark}
                            size={8}
                          />
                          <span className="font-semibold text-[var(--md-text)]">
                            {msg.fromName || msg.fromAddress}
                          </span>
                          {msg.fromName && msg.fromAddress && (
                            <span className="break-all text-[11.5px] text-[var(--md-text-3)]">
                              &lt;{msg.fromAddress}&gt;
                            </span>
                          )}
                          <AccountBadge
                            label={msg.accountDisplayName || msg.accountEmail}
                            colorKey={msg.accountBadgeColor}
                            isDark={isDark}
                          />
                        </div>
                        {!expanded && (
                          <p className="mt-1 truncate text-[12px] text-[var(--md-text-3)]">
                            {msg.snippet || tr("reader.threadCollapsedHint")}
                          </p>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-2 text-[11.5px] text-[var(--md-text-3)]">
                        {msg.hasIcs && (
                          <CalendarIcon className="h-3.5 w-3.5 text-[var(--md-accent)]" />
                        )}
                        {msg.hasAttachments && <PaperclipIcon className="h-3.5 w-3.5" />}
                        <span className="tabular-nums">{formatDate(msg.dateMs)}</span>
                        {expanded ? (
                          <ChevronUpIcon className="h-4 w-4" />
                        ) : (
                          <ChevronDownIcon className="h-4 w-4" />
                        )}
                      </div>
                    </button>

                    {expanded && (
                      <div className="space-y-3 border-t border-[var(--md-border-soft)] px-4 py-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[var(--md-text-3)]">
                          <div className="min-w-0 break-all">
                            {tr("reader.toLabel")}
                            {msg.to
                              .map((t) => (t.name ? `${t.name} <${t.address}>` : t.address))
                              .join(locale === "en" ? ", " : "，") || msg.accountEmail}
                            {msg.cc.length > 0 && (
                              <span className="ml-3">
                                {tr("reader.ccLabel")}
                                {msg.cc.map((c) => c.address).join(locale === "en" ? ", " : "，")}
                              </span>
                            )}
                          </div>
                          {msg.folderRole !== "drafts" && (
                            <button
                              type="button"
                              onClick={() => onExpandReply(false, msg)}
                              className="inline-flex min-h-[44px] shrink-0 items-center gap-1 font-medium text-[var(--md-accent)] hover:underline md:min-h-[28px]"
                            >
                              <ReplyIcon className="h-3 w-3" />
                              <span>{tr("reader.reply")}</span>
                            </button>
                          )}
                        </div>
                        {renderMessageContent(msg)}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        ) : (
          <>
            {/* Single Message Header */}
            <div className="space-y-2.5 border-b border-[var(--md-border-soft)] pb-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h1 className="min-w-0 break-words text-[17px] font-semibold leading-snug tracking-apple text-[var(--md-text)] md:text-[18px]">
                  {detail.subject}
                </h1>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  {detail.customFolder && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-[var(--md-border)] bg-[var(--md-surface-2)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--md-text-2)]">
                      <FolderIcon className="h-3 w-3" />
                      <span>{detail.customFolder}</span>
                    </span>
                  )}
                  {detail.snoozedUntil && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-[var(--md-selected-bar)]/40 bg-[var(--md-selected)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--md-text)]">
                      <ClockIcon className="h-3 w-3 text-[var(--md-accent)]" />
                      <span>
                        {tr("reader.snoozeActivePrefix")}{" "}
                        {new Date(detail.snoozedUntil).toLocaleString(
                          locale === "en" ? "en-US" : "zh-CN",
                          { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }
                        )}
                      </span>
                    </span>
                  )}
                  <div className="hidden md:block">
                    <AccountBadge
                      label={detail.accountDisplayName || detail.accountEmail}
                      colorKey={detail.accountBadgeColor}
                      isDark={isDark}
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                <div className="min-w-0 space-y-0.5 break-words">
                  <div className="break-all">
                    <span className="font-semibold text-[var(--md-text)]">
                      {detail.fromName || detail.fromAddress}
                    </span>
                    {detail.fromName && detail.fromAddress && (
                      <span className="ml-1.5 text-[var(--md-text-3)]">
                        &lt;{detail.fromAddress}&gt;
                      </span>
                    )}
                  </div>
                  <div className="break-all text-[11.5px] text-[var(--md-text-3)]">
                    {tr("reader.toLabel")}
                    {detail.to
                      .map((t) => (t.name ? `${t.name} <${t.address}>` : t.address))
                      .join(locale === "en" ? ", " : "，") || detail.accountEmail}
                    {detail.cc.length > 0 && (
                      <span className="ml-3">
                        {tr("reader.ccLabel")}
                        {detail.cc.map((c) => c.address).join(locale === "en" ? ", " : "，")}
                      </span>
                    )}
                  </div>
                </div>
                <span className="shrink-0 tabular-nums text-[12px] text-[var(--md-text-3)]">
                  {formatDate(detail.dateMs)}
                </span>
              </div>
            </div>

            {renderMessageContent(detail)}
          </>
        )}
      </div>

      {/* Persistent Quick Reply Bar (Anti-misaddressing reminder) */}
      {!isDraft && (
        <div
          style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}
          className="border-t border-[var(--md-border)] bg-[var(--md-list)] px-3 pt-2.5 md:px-5 md:pt-3"
        >
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
            <div className="flex min-w-0 items-center gap-1.5 text-[var(--md-text-2)]">
              <LockIcon
                className="h-3.5 w-3.5 shrink-0"
                style={{ color: "var(--md-ok-icon)" }}
              />
              <AccountDot
                colorKey={activeReplyTarget.accountBadgeColor}
                isDark={isDark}
                size={7}
              />
              <span className="truncate">
                {tr("reader.replyUsingPrefix")}{" "}
                <strong className="text-[var(--md-text)]">
                  {activeReplyTarget.accountEmail}
                </strong>{" "}
                {tr("reader.replyUsingSuffix")}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onExpandReply(false, activeReplyTarget)}
              className="min-h-[44px] shrink-0 font-medium text-[var(--md-accent)] hover:underline md:min-h-[28px]"
            >
              {tr("reader.expandCompose")}
            </button>
          </div>

          <div className="flex items-end gap-2">
            <textarea
              ref={quickReplyRef}
              value={quickReplyText}
              onChange={(e) => onChangeQuickReply(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  onSendQuickReply();
                }
              }}
              rows={2}
              placeholder={`${tr("reader.quickReplyToPrefix")} ${
                activeReplyTarget.fromAddress || tr("reader.quickReplyRecipientFallback")
              }${tr("reader.quickReplyPlaceholderSuffix")}`}
              className="min-w-0 flex-1 resize-none rounded-[10px] border border-[var(--md-border)] bg-[var(--md-surface)] px-3 py-2 text-[0.78125rem] text-[var(--md-text)] outline-none transition focus:border-[var(--md-accent)]"
            />
            <button
              type="button"
              disabled={quickReplySending || !quickReplyText.trim()}
              onClick={onSendQuickReply}
              className="inline-flex h-[44px] shrink-0 items-center gap-1.5 rounded-[10px] bg-[var(--md-primary)] px-3.5 text-[0.78125rem] font-medium text-[var(--md-primary-fg)] transition hover:bg-[var(--md-primary-hover)] disabled:opacity-50 md:h-[38px]"
            >
              <SendIcon className="h-3.5 w-3.5" />
              <span>{quickReplySending ? tr("reader.sending") : tr("reader.send")}</span>
            </button>
          </div>
        </div>
      )}

      {/* Sandboxed Attachment Preview Modal */}
      <AttachmentPreviewModal
        open={Boolean(previewTarget)}
        messageId={previewTarget?.messageId ?? detail.id}
        attachment={previewTarget?.attachment ?? null}
        onClose={() => setPreviewTarget(null)}
      />
    </main>
  );
}
