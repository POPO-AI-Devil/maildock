"use client";

import { useEffect, useState, type RefObject } from "react";
import type { ClientMessageDetail, ClientThreadDetail } from "@/lib/client/api";
import { getTranslator } from "@/lib/client/i18n";
import { useMaildockPreferences } from "@/lib/client/preferences";
import { useMaildockTheme } from "@/lib/client/theme";
import type { Locale } from "@/lib/themes";
import type { IcsEventSummary } from "@/lib/v2-types";
import { AccountBadge, AccountDot } from "./AccountBadge";
import {
  ArchiveIcon,
  CalendarIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  ClockIcon,
  CodeIcon,
  ComposeIcon,
  DownloadIcon,
  FileTextIcon,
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

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function escapeIcsOut(val: string): string {
  return val
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

function formatUtcIcsStamp(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
  );
}

function buildExportIcsContent(ev: IcsEventSummary): string {
  const now = Date.now();
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Maildock//Calendar Export//EN",
    `METHOD:${ev.method || "PUBLISH"}`,
    "BEGIN:VEVENT",
    `UID:${escapeIcsOut(ev.uid || `maildock-${now}@local`)}`,
    `DTSTAMP:${formatUtcIcsStamp(now)}`,
    `SUMMARY:${escapeIcsOut(ev.summary)}`,
  ];
  if (ev.startAtMs !== null) {
    lines.push(`DTSTART:${formatUtcIcsStamp(ev.startAtMs)}`);
  }
  if (ev.endAtMs !== null) {
    lines.push(`DTEND:${formatUtcIcsStamp(ev.endAtMs)}`);
  }
  if (ev.location) lines.push(`LOCATION:${escapeIcsOut(ev.location)}`);
  if (ev.description) lines.push(`DESCRIPTION:${escapeIcsOut(ev.description)}`);
  if (ev.organizerEmail) {
    const cn = ev.organizerName ? `;CN=${escapeIcsOut(ev.organizerName)}` : "";
    lines.push(`ORGANIZER${cn}:mailto:${ev.organizerEmail}`);
  }
  for (const att of ev.attendees) {
    const cn = att.name ? `;CN=${escapeIcsOut(att.name)}` : "";
    lines.push(`ATTENDEE${cn}:mailto:${att.email}`);
  }
  if (ev.status) lines.push(`STATUS:${ev.status}`);
  lines.push("END:VEVENT", "END:VCALENDAR");
  return `${lines.join("\r\n")}\r\n`;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Failed to read inline image"));
    reader.readAsDataURL(blob);
  });
}

function SandboxedEmailFrame({
  detail,
  themeId,
  iframeTitle,
}: {
  detail: ClientMessageDetail;
  themeId: string;
  iframeTitle: string;
}) {
  const hasInlineImages = detail.attachments.some((a) => a.isInline && !a.isBlocked && a.isCached !== false);
  const bodyUrl = `/api/messages/${encodeURIComponent(detail.id)}/body?allowRemote=${
    detail.allowRemoteImages ? "1" : "0"
  }&theme=${encodeURIComponent(themeId)}`;

  const [resolvedSrcDoc, setResolvedSrcDoc] = useState<{
    key: string;
    html: string;
  } | null>(null);

  const frameKey = `${detail.id}-${detail.allowRemoteImages ? "remote" : "safe"}-${themeId}`;

  useEffect(() => {
    if (!hasInlineImages) {
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const bodyRes = await fetch(bodyUrl, { credentials: "same-origin" });
        if (!bodyRes.ok) return;
        let html = await bodyRes.text();

        const inlinePrefix = `/api/messages/${encodeURIComponent(detail.id)}/inline/`;
        const matches = Array.from(
          new Set(html.match(new RegExp(`${inlinePrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^"'\\s>]+`, "g")) ?? [])
        );

        for (const inlinePath of matches) {
          const imgRes = await fetch(inlinePath, { credentials: "same-origin" });
          if (!imgRes.ok) continue;
          const ct = (imgRes.headers.get("content-type") || "").toLowerCase();
          if (!ct.startsWith("image/") || ct.includes("svg")) continue;
          const dataUrl = await blobToDataUrl(await imgRes.blob());
          if (dataUrl.startsWith("data:image/")) {
            html = html.split(inlinePath).join(dataUrl);
          }
        }

        if (!cancelled) {
          setResolvedSrcDoc({ key: frameKey, html });
        }
      } catch {
        // Fallback silently to direct src rendering
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [bodyUrl, detail.id, frameKey, hasInlineImages]);

  if (hasInlineImages && resolvedSrcDoc && resolvedSrcDoc.key === frameKey) {
    return (
      <iframe
        key={`${frameKey}-inline`}
        title={iframeTitle}
        sandbox="allow-popups allow-popups-to-escape-sandbox"
        srcDoc={resolvedSrcDoc.html}
        className="h-full min-h-[280px] w-full border-0 bg-[var(--md-surface)]"
      />
    );
  }

  return (
    <iframe
      key={frameKey}
      title={iframeTitle}
      sandbox="allow-popups allow-popups-to-escape-sandbox"
      src={bodyUrl}
      className="h-full min-h-[280px] w-full border-0 bg-[var(--md-surface)]"
    />
  );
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

    const icsText = buildExportIcsContent(event);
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
                className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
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
  quickReplyText,
  quickReplySending,
  quickReplyRef,
  onChangeQuickReply,
  onSendQuickReply,
  onExpandReply,
  onAction,
  onLoadRemoteImages,
  onContinueDraft,
}: {
  detail: ClientMessageDetail | null;
  threadDetail?: ClientThreadDetail | null;
  loading: boolean;
  isDark: boolean;
  quickReplyText: string;
  quickReplySending: boolean;
  quickReplyRef: RefObject<HTMLTextAreaElement | null>;
  onChangeQuickReply: (val: string) => void;
  onSendQuickReply: () => void;
  onExpandReply: (replyAll: boolean, targetMessage?: ClientMessageDetail) => void;
  onAction: (
    action: {
      isRead?: boolean;
      isStarred?: boolean;
      archive?: boolean;
      trash?: boolean;
    },
    targetMessage?: ClientMessageDetail
  ) => void;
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

  const [expandedOverrides, setExpandedOverrides] = useState<Map<string, boolean>>(new Map());

  const viewMode: "html" | "text" =
    detail && viewOverride?.id === detail.id ? viewOverride.mode : defaultView;

  const setViewMode = (mode: "html" | "text") => {
    if (!detail) return;
    setViewOverride({ id: detail.id, mode });
  };

  if (loading) {
    return (
      <main className="flex flex-1 items-center justify-center bg-[var(--md-surface)] text-[13px] text-[var(--md-text-3)]">
        {tr("reader.loading")}
      </main>
    );
  }

  if (!detail) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center bg-[var(--md-surface)] p-8 text-center">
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
          <div className="flex items-center gap-2">
            <ShieldAlertIcon className="h-4 w-4 shrink-0" />
            <span>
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
            className="rounded-lg border bg-[var(--md-surface)] px-2.5 py-1 text-[11.5px] font-medium transition hover:bg-[var(--md-hover)]"
          >
            {tr("reader.loadRemoteImages")}
          </button>
        </div>
      )}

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
          <SandboxedEmailFrame
            detail={msg}
            themeId={themeId}
            iframeTitle={tr("reader.iframeTitle")}
          />
        </div>
      ) : (
        <pre
          style={{ fontFamily: "var(--md-font-sans)" }}
          className="flex-1 whitespace-pre-wrap rounded-xl border border-[var(--md-border)] bg-[var(--md-bg)] p-4 text-[var(--md-font-size-base)] leading-relaxed text-[var(--md-text)]"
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
                  className="flex items-center gap-2 rounded-xl border px-3 py-2 text-[12px]"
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
                  className="flex items-center gap-2.5 rounded-xl border border-dashed border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-2 text-[12px] text-[var(--md-text-3)]"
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
                <a
                  key={att.id}
                  href={`/api/messages/${msg.id}/attachments/${att.id}`}
                  download={att.filename}
                  className="flex items-center gap-2.5 rounded-xl border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-2 text-[12px] text-[var(--md-text)] transition hover:border-[var(--md-accent)] hover:bg-[var(--md-hover)]"
                >
                  <DownloadIcon className="h-4 w-4 shrink-0 text-[var(--md-accent)]" />
                  <div className="min-w-0">
                    <div className="max-w-[200px] truncate font-medium">{att.filename}</div>
                    <div className="tabular-nums text-[11px] text-[var(--md-text-3)]">
                      {formatFileSize(att.size)} · {att.mimeType}
                    </div>
                  </div>
                </a>
              )
            )}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <main className="flex min-w-0 flex-1 flex-col bg-[var(--md-surface)]">
      {/* Top Action Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--md-border)] px-5 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {isDraft ? (
            <button
              type="button"
              onClick={() => onContinueDraft(activeReplyTarget)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--md-primary)] px-3 py-1 text-[12px] font-medium text-[var(--md-primary-fg)] transition hover:bg-[var(--md-primary-hover)]"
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
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 py-1 text-[12px] text-[var(--md-text)] transition hover:bg-[var(--md-hover)]"
              >
                <ArchiveIcon className="h-3.5 w-3.5 text-[var(--md-text-2)]" />
                <span>{tr("reader.archive")}</span>
                <kbd className="font-mono text-[10px] text-[var(--md-text-3)]">E</kbd>
              </button>

              <button
                type="button"
                onClick={() =>
                  onAction({ isRead: !activeReplyTarget.isRead }, activeReplyTarget)
                }
                title={tr("reader.toggleReadTitle")}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 py-1 text-[12px] text-[var(--md-text)] transition hover:bg-[var(--md-hover)]"
              >
                {activeReplyTarget.isRead ? (
                  <MailIcon className="h-3.5 w-3.5 text-[var(--md-text-2)]" />
                ) : (
                  <MailOpenIcon className="h-3.5 w-3.5 text-[var(--md-text-2)]" />
                )}
                <span>
                  {activeReplyTarget.isRead ? tr("reader.markUnread") : tr("reader.markRead")}
                </span>
                <kbd className="font-mono text-[10px] text-[var(--md-text-3)]">U</kbd>
              </button>

              <button
                type="button"
                onClick={() =>
                  onAction({ isStarred: !activeReplyTarget.isStarred }, activeReplyTarget)
                }
                title={tr("reader.starTitle")}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 py-1 text-[12px] text-[var(--md-text)] transition hover:bg-[var(--md-hover)]"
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
                <kbd className="font-mono text-[10px] text-[var(--md-text-3)]">S</kbd>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => onAction({ trash: true }, activeReplyTarget)}
            title={tr("reader.trashTitle")}
            style={{ color: "var(--md-danger-text)" }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 py-1 text-[12px] transition hover:bg-[var(--md-danger-bg)]"
          >
            <TrashIcon className="h-3.5 w-3.5" />
            <span>
              {activeReplyTarget.folderRole === "trash" || isDraft
                ? tr("reader.deleteForever")
                : tr("reader.moveToTrash")}
            </span>
            <kbd className="font-mono text-[10px] opacity-75">#</kbd>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {!isDraft && (
            <>
              <button
                type="button"
                onClick={() => onExpandReply(false, activeReplyTarget)}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 py-1 text-[12px] text-[var(--md-text)] transition hover:bg-[var(--md-hover)]"
              >
                <ReplyIcon className="h-3.5 w-3.5 text-[var(--md-text-2)]" />
                <span>{tr("reader.reply")}</span>
              </button>
              <button
                type="button"
                onClick={() => onExpandReply(true, activeReplyTarget)}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 py-1 text-[12px] text-[var(--md-text)] transition hover:bg-[var(--md-hover)]"
              >
                <ReplyAllIcon className="h-3.5 w-3.5 text-[var(--md-text-2)]" />
                <span>{tr("reader.replyAll")}</span>
              </button>
            </>
          )}

          <div className="flex items-center rounded-lg border border-[var(--md-border)] bg-[var(--md-surface-2)] p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setViewMode("html")}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition ${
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
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition ${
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

      {/* Email Header + Thread or Single Body */}
      <div
        style={{
          paddingLeft: "var(--md-reader-px)",
          paddingRight: "var(--md-reader-px)",
          paddingTop: "var(--md-reader-py)",
          paddingBottom: "var(--md-reader-py)",
        }}
        className="flex min-h-0 flex-1 flex-col space-y-4 overflow-y-auto"
      >
        {threadMessages ? (
          <>
            {/* Thread Subject & Controls Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--md-border-soft)] pb-3">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--md-selected)] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[var(--md-selected-bar)]">
                    <LayersIcon className="h-3 w-3" />
                    <span>
                      {threadMessages.length} {tr("reader.threadCountSuffix")}
                    </span>
                  </span>
                </div>
                <h1 className="text-[18px] font-semibold leading-snug tracking-apple text-[var(--md-text)]">
                  {threadDetail?.thread.subject || detail.subject}
                </h1>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={expandAllInThread}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 py-1 text-[11.5px] text-[var(--md-text-2)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)]"
                >
                  <ChevronDownIcon className="h-3.5 w-3.5" />
                  <span>{tr("reader.threadExpandAll")}</span>
                </button>
                <button
                  type="button"
                  onClick={collapseOlderInThread}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 py-1 text-[11.5px] text-[var(--md-text-2)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)]"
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
                            <span className="text-[11.5px] text-[var(--md-text-3)]">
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
                          <div>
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
                              className="inline-flex items-center gap-1 font-medium text-[var(--md-accent)] hover:underline"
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
              <div className="flex items-start justify-between gap-3">
                <h1 className="text-[18px] font-semibold leading-snug tracking-apple text-[var(--md-text)]">
                  {detail.subject}
                </h1>
                <AccountBadge
                  label={detail.accountDisplayName || detail.accountEmail}
                  colorKey={detail.accountBadgeColor}
                  isDark={isDark}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                <div className="space-y-0.5">
                  <div>
                    <span className="font-semibold text-[var(--md-text)]">
                      {detail.fromName || detail.fromAddress}
                    </span>
                    {detail.fromName && detail.fromAddress && (
                      <span className="ml-1.5 text-[var(--md-text-3)]">
                        &lt;{detail.fromAddress}&gt;
                      </span>
                    )}
                  </div>
                  <div className="text-[11.5px] text-[var(--md-text-3)]">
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
                <span className="tabular-nums text-[12px] text-[var(--md-text-3)]">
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
        <div className="border-t border-[var(--md-border)] bg-[var(--md-list)] px-5 py-3">
          <div className="mb-2 flex items-center justify-between gap-2 text-[11.5px]">
            <div className="flex items-center gap-1.5 text-[var(--md-text-2)]">
              <LockIcon
                className="h-3.5 w-3.5 shrink-0"
                style={{ color: "var(--md-ok-icon)" }}
              />
              <AccountDot
                colorKey={activeReplyTarget.accountBadgeColor}
                isDark={isDark}
                size={7}
              />
              <span>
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
              className="font-medium text-[var(--md-accent)] hover:underline"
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
              className="flex-1 resize-none rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-3 py-2 text-[12.5px] text-[var(--md-text)] outline-none transition focus:border-[var(--md-accent)]"
            />
            <button
              type="button"
              disabled={quickReplySending || !quickReplyText.trim()}
              onClick={onSendQuickReply}
              className="inline-flex h-[38px] shrink-0 items-center gap-1.5 rounded-lg bg-[var(--md-primary)] px-3.5 text-[12.5px] font-medium text-[var(--md-primary-fg)] transition hover:bg-[var(--md-primary-hover)] disabled:opacity-50"
            >
              <SendIcon className="h-3.5 w-3.5" />
              <span>{quickReplySending ? tr("reader.sending") : tr("reader.send")}</span>
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
