"use client";

import { useEffect, useState, type RefObject } from "react";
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
  const [snoozeMenuOpen, setSnoozeMenuOpen] = useState(false);
  const [customSnoozeInput, setCustomSnoozeInput] = useState(() =>
    toDatetimeLocalValue(Date.now() + 3 * 60 * 60 * 1000)
  );
  const [moveMenuOpen, setMoveMenuOpen] = useState(false);
  const [newFolderInput, setNewFolderInput] = useState("");

  const [expandedOverrides, setExpandedOverrides] = useState<Map<string, boolean>>(new Map());

  useEffect(() => {
    if (!snoozeMenuOpen && !moveMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setSnoozeMenuOpen(false);
        setMoveMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [moveMenuOpen, snoozeMenuOpen]);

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

  return (
    <main
      className={`${visibilityClass} min-w-0 flex-1 flex-col overflow-x-hidden bg-[var(--md-surface)]`}
    >
      {mobileBackBar}

      {/* Top Action Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--md-border)] px-3 py-2 md:px-5 md:py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {isDraft ? (
            <button
              type="button"
              onClick={() => onContinueDraft(activeReplyTarget)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] bg-[var(--md-primary)] px-3 py-1 text-[0.75rem] font-medium text-[var(--md-primary-fg)] transition hover:bg-[var(--md-primary-hover)] md:min-h-[30px]"
            >
              <ComposeIcon className="h-3.5 w-3.5" />
              <span>{tr("reader.continueDraft")}</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onAction({ archive: true }, activeReplyTarget)}
                title={tr("reader.archiveTitle")}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 py-1 text-[0.75rem] text-[var(--md-text)] transition hover:bg-[var(--md-hover)] md:min-h-[30px]"
              >
                <ArchiveIcon className="h-3.5 w-3.5 text-[var(--md-text-2)]" />
                <span>{tr("reader.archive")}</span>
                <kbd className="hidden font-mono text-[0.6875rem] text-[var(--md-text-3)] lg:inline">
                  E
                </kbd>
              </button>

              <button
                type="button"
                onClick={() =>
                  onAction({ isRead: !activeReplyTarget.isRead }, activeReplyTarget)
                }
                title={tr("reader.toggleReadTitle")}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 py-1 text-[0.75rem] text-[var(--md-text)] transition hover:bg-[var(--md-hover)] md:min-h-[30px]"
              >
                {activeReplyTarget.isRead ? (
                  <MailIcon className="h-3.5 w-3.5 text-[var(--md-text-2)]" />
                ) : (
                  <MailOpenIcon className="h-3.5 w-3.5 text-[var(--md-text-2)]" />
                )}
                <span>
                  {activeReplyTarget.isRead ? tr("reader.markUnread") : tr("reader.markRead")}
                </span>
                <kbd className="hidden font-mono text-[0.6875rem] text-[var(--md-text-3)] lg:inline">
                  U
                </kbd>
              </button>

              <button
                type="button"
                onClick={() =>
                  onAction({ isStarred: !activeReplyTarget.isStarred }, activeReplyTarget)
                }
                title={tr("reader.starTitle")}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 py-1 text-[0.75rem] text-[var(--md-text)] transition hover:bg-[var(--md-hover)] md:min-h-[30px]"
              >
                <StarIcon
                  filled={activeReplyTarget.isStarred}
                  style={activeReplyTarget.isStarred ? { color: "var(--md-star)" } : undefined}
                  className={`h-3.5 w-3.5 ${
                    activeReplyTarget.isStarred ? "" : "text-[var(--md-text-2)]"
                  }`}
                />
                <span>
                  {activeReplyTarget.isStarred ? tr("reader.starred") : tr("reader.star")}
                </span>
                <kbd className="hidden font-mono text-[0.6875rem] text-[var(--md-text-3)] lg:inline">
                  S
                </kbd>
              </button>

              {/* Snooze popover */}
              <div className="relative">
                <button
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={snoozeMenuOpen}
                  onClick={() => {
                    setSnoozeMenuOpen((v) => !v);
                    setMoveMenuOpen(false);
                  }}
                  className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border px-2.5 py-1 text-[0.75rem] transition md:min-h-[30px] ${
                    detail.snoozedUntil
                      ? "border-[var(--md-selected-bar)] bg-[var(--md-selected)] font-medium text-[var(--md-text)]"
                      : "border-[var(--md-border)] bg-[var(--md-bg)] text-[var(--md-text)] hover:bg-[var(--md-hover)]"
                  }`}
                >
                  <ClockIcon className="h-3.5 w-3.5 text-[var(--md-accent)]" />
                  <span>{tr("reader.snooze")}</span>
                </button>

                {snoozeMenuOpen && (
                  <div
                    style={{ boxShadow: "var(--md-shadow-popover)" }}
                    className="md-glass-panel absolute left-0 top-full z-40 mt-1.5 w-64 space-y-1.5 rounded-xl border border-[var(--md-border)] p-2.5"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSnooze(Date.now() + 60 * 60 * 1000);
                        setSnoozeMenuOpen(false);
                      }}
                      className="w-full rounded-lg px-2.5 py-1.5 text-left text-[12px] text-[var(--md-text)] hover:bg-[var(--md-hover)]"
                    >
                      {tr("reader.snooze1h")}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onSnooze(getTomorrowMorning());
                        setSnoozeMenuOpen(false);
                      }}
                      className="w-full rounded-lg px-2.5 py-1.5 text-left text-[12px] text-[var(--md-text)] hover:bg-[var(--md-hover)]"
                    >
                      {tr("reader.snoozeTomorrow")}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onSnooze(getNextMondayMorning());
                        setSnoozeMenuOpen(false);
                      }}
                      className="w-full rounded-lg px-2.5 py-1.5 text-left text-[12px] text-[var(--md-text)] hover:bg-[var(--md-hover)]"
                    >
                      {tr("reader.snoozeNextWeek")}
                    </button>

                    <div className="space-y-1 border-t border-[var(--md-border-soft)] pt-1.5">
                      <span className="block text-[11px] text-[var(--md-text-3)]">
                        {tr("reader.snoozeCustom")}
                      </span>
                      <div className="flex items-center gap-1">
                        <input
                          type="datetime-local"
                          value={customSnoozeInput}
                          onChange={(e) => setCustomSnoozeInput(e.target.value)}
                          className="min-w-0 flex-1 rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-2 py-1 text-[11px] text-[var(--md-text)]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const ts = new Date(customSnoozeInput).getTime();
                            if (Number.isFinite(ts) && ts > Date.now()) {
                              onSnooze(ts);
                              setSnoozeMenuOpen(false);
                            }
                          }}
                          className="rounded-lg bg-[var(--md-primary)] px-2 py-1 text-[11px] font-medium text-[var(--md-primary-fg)]"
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
                          setSnoozeMenuOpen(false);
                        }}
                        className="w-full rounded-lg border-t border-[var(--md-border-soft)] px-2.5 py-1.5 text-left text-[12px] text-[var(--md-danger-text)] hover:bg-[var(--md-danger-bg)]"
                      >
                        {tr("reader.snoozeClear")}
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Move to Custom Folder popover */}
              <div className="relative">
                <button
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={moveMenuOpen}
                  onClick={() => {
                    setMoveMenuOpen((v) => !v);
                    setSnoozeMenuOpen(false);
                  }}
                  title={tr("reader.moveFolderTitle")}
                  className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border px-2.5 py-1 text-[0.75rem] transition md:min-h-[30px] ${
                    detail.customFolder
                      ? "border-[var(--md-selected-bar)] bg-[var(--md-selected)] font-medium text-[var(--md-text)]"
                      : "border-[var(--md-border)] bg-[var(--md-bg)] text-[var(--md-text)] hover:bg-[var(--md-hover)]"
                  }`}
                >
                  <FolderIcon className="h-3.5 w-3.5 text-[var(--md-text-2)]" />
                  <span>{detail.customFolder || tr("reader.moveFolder")}</span>
                </button>

                {moveMenuOpen && (
                  <div
                    style={{ boxShadow: "var(--md-shadow-popover)" }}
                    className="md-glass-panel absolute left-0 top-full z-40 mt-1.5 w-60 space-y-1.5 rounded-xl border border-[var(--md-border)] p-2.5"
                  >
                    <div className="text-[11px] font-semibold text-[var(--md-text-3)]">
                      {tr("reader.moveFolderTitle")}
                    </div>
                    {customFolders.map((f) => (
                      <button
                        key={f.name}
                        type="button"
                        onClick={() => {
                          onMoveCustomFolder(f.name);
                          setMoveMenuOpen(false);
                        }}
                        className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[12px] transition ${
                          detail.customFolder === f.name
                            ? "bg-[var(--md-selected)] font-semibold text-[var(--md-text)]"
                            : "text-[var(--md-text)] hover:bg-[var(--md-hover)]"
                        }`}
                      >
                        <span className="truncate">{f.name}</span>
                        <span className="tabular-nums text-[11px] text-[var(--md-text-3)]">
                          {f.count}
                        </span>
                      </button>
                    ))}

                    {detail.customFolder && (
                      <button
                        type="button"
                        onClick={() => {
                          onMoveCustomFolder(null);
                          setMoveMenuOpen(false);
                        }}
                        className="w-full rounded-lg px-2.5 py-1.5 text-left text-[11.5px] text-[var(--md-text-2)] hover:bg-[var(--md-hover)]"
                      >
                        {tr("reader.moveFolderNone")}
                      </button>
                    )}

                    <div className="flex items-center gap-1 border-t border-[var(--md-border-soft)] pt-1.5">
                      <input
                        type="text"
                        value={newFolderInput}
                        onChange={(e) => setNewFolderInput(e.target.value)}
                        placeholder={tr("workspace.customFolderPlaceholder")}
                        className="min-w-0 flex-1 rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-2 py-1 text-[11.5px] text-[var(--md-text)] outline-none focus:border-[var(--md-accent)]"
                      />
                      <button
                        type="button"
                        disabled={!newFolderInput.trim()}
                        onClick={() => {
                          if (!newFolderInput.trim()) return;
                          onMoveCustomFolder(newFolderInput.trim());
                          setNewFolderInput("");
                          setMoveMenuOpen(false);
                        }}
                        className="shrink-0 rounded-lg bg-[var(--md-primary)] px-2 py-1 text-[11px] font-medium text-[var(--md-primary-fg)] disabled:opacity-50"
                      >
                        {tr("reader.moveFolderCreate")}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          <button
            type="button"
            onClick={() => onAction({ trash: true }, activeReplyTarget)}
            title={tr("reader.trashTitle")}
            style={{ color: "var(--md-danger-text)" }}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 py-1 text-[0.75rem] transition hover:bg-[var(--md-danger-bg)] md:min-h-[30px]"
          >
            <TrashIcon className="h-3.5 w-3.5" />
            <span>
              {activeReplyTarget.folderRole === "trash" || isDraft
                ? tr("reader.deleteForever")
                : tr("reader.moveToTrash")}
            </span>
            <kbd className="hidden font-mono text-[0.6875rem] opacity-75 lg:inline">#</kbd>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {!isDraft && (
            <>
              <button
                type="button"
                onClick={() => onExpandReply(false, activeReplyTarget)}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 py-1 text-[0.75rem] text-[var(--md-text)] transition hover:bg-[var(--md-hover)] md:min-h-[30px]"
              >
                <ReplyIcon className="h-3.5 w-3.5 text-[var(--md-text-2)]" />
                <span>{tr("reader.reply")}</span>
              </button>
              <button
                type="button"
                onClick={() => onExpandReply(true, activeReplyTarget)}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 py-1 text-[0.75rem] text-[var(--md-text)] transition hover:bg-[var(--md-hover)] md:min-h-[30px]"
              >
                <ReplyAllIcon className="h-3.5 w-3.5 text-[var(--md-text-2)]" />
                <span>{tr("reader.replyAll")}</span>
              </button>
              <button
                type="button"
                onClick={() => onForward(activeReplyTarget)}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 py-1 text-[0.75rem] text-[var(--md-text)] transition hover:bg-[var(--md-hover)] md:min-h-[30px]"
              >
                <ForwardIcon className="h-3.5 w-3.5 text-[var(--md-text-2)]" />
                <span>{tr("reader.forward")}</span>
              </button>
            </>
          )}

          <a
            href={`/api/messages/${encodeURIComponent(activeReplyTarget.id)}/export`}
            download
            className="inline-flex min-h-[44px] items-center gap-1 rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 py-1 text-[0.75rem] text-[var(--md-text)] transition hover:bg-[var(--md-hover)] md:min-h-[30px]"
          >
            <DownloadIcon className="h-3.5 w-3.5 text-[var(--md-text-2)]" />
            <span>{tr("reader.exportEml")}</span>
          </a>

          <div className="flex items-center rounded-[10px] border border-[var(--md-border)] bg-[var(--md-surface-2)] p-0.5 text-[0.6875rem]">
            <button
              type="button"
              onClick={() => setViewMode("html")}
              className={`inline-flex min-h-[44px] items-center gap-1 rounded-[8px] px-2.5 py-0.5 font-medium transition md:min-h-[28px] md:px-2 ${
                viewMode === "html"
                  ? "bg-[var(--md-surface)] text-[var(--md-text)] shadow-xs"
                  : "text-[var(--md-text-3)] hover:text-[var(--md-text)]"
              }`}
            >
              <CodeIcon className="h-3 w-3" />
              <span>{tr("reader.safeHtml")}</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode("text")}
              className={`inline-flex min-h-[44px] items-center gap-1 rounded-[8px] px-2.5 py-0.5 font-medium transition md:min-h-[28px] md:px-2 ${
                viewMode === "text"
                  ? "bg-[var(--md-surface)] text-[var(--md-text)] shadow-xs"
                  : "text-[var(--md-text-3)] hover:text-[var(--md-text)]"
              }`}
            >
              <FileTextIcon className="h-3 w-3" />
              <span>{tr("reader.plainText")}</span>
            </button>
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

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={expandAllInThread}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 py-1 text-[0.75rem] text-[var(--md-text-2)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)] md:min-h-[28px]"
                >
                  <ChevronDownIcon className="h-3.5 w-3.5" />
                  <span>{tr("reader.threadExpandAll")}</span>
                </button>
                <button
                  type="button"
                  onClick={collapseOlderInThread}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 py-1 text-[0.75rem] text-[var(--md-text-2)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)] md:min-h-[28px]"
                >
                  <ChevronUpIcon className="h-3.5 w-3.5" />
                  <span>{tr("reader.threadCollapseOlder")}</span>
                </button>
              </div>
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
