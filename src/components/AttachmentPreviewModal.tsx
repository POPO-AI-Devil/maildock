"use client";

import { useEffect, useState } from "react";
import type { ClientAttachment } from "@/lib/client/api";
import { getTranslator } from "@/lib/client/i18n";
import { useMaildockPreferences } from "@/lib/client/preferences";
import { getPreviewKind } from "@/lib/security/attachment-core";
import { CloseIcon, DownloadIcon, EyeIcon } from "./Icons";

interface AttachmentPreviewModalProps {
  open: boolean;
  messageId: string;
  attachment: ClientAttachment | null;
  onClose: () => void;
}

export function AttachmentPreviewModal(props: AttachmentPreviewModalProps) {
  if (!props.open || !props.attachment) return null;
  return (
    <AttachmentPreviewContent
      key={`${props.messageId}-${props.attachment.id}`}
      messageId={props.messageId}
      attachment={props.attachment}
      onClose={props.onClose}
    />
  );
}

function AttachmentPreviewContent({
  messageId,
  attachment,
  onClose,
}: {
  messageId: string;
  attachment: ClientAttachment;
  onClose: () => void;
}) {
  const { locale } = useMaildockPreferences();
  const tr = getTranslator(locale);
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  const previewUrl = `/api/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(
    attachment.id
  )}/preview`;
  const downloadUrl = `/api/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(
    attachment.id
  )}`;

  const previewKind = getPreviewKind(attachment.mimeType, attachment.filename);
  const isPdf = previewKind === "pdf";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[3px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="attachment-preview-title"
        style={{ boxShadow: "var(--md-shadow-modal)" }}
        className="md-glass-panel flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-[22px] border border-[var(--md-border)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--md-border)] px-5 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <EyeIcon className="h-4 w-4 shrink-0 text-[var(--md-accent)]" />
            <div className="min-w-0">
              <h2
                id="attachment-preview-title"
                className="truncate text-[0.875rem] font-semibold tracking-apple text-[var(--md-text)]"
              >
                {attachment.filename}
              </h2>
              <div className="text-[0.6875rem] text-[var(--md-text-3)]">
                {tr("preview.title")} · {attachment.mimeType}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {previewKind === "image" && (
              <>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.4, Number((z - 0.25).toFixed(2))))}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-[10px] border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-1 text-[0.75rem] text-[var(--md-text)] transition hover:bg-[var(--md-hover)] md:min-h-[30px]"
                >
                  {tr("preview.zoomOut")}
                </button>
                <button
                  type="button"
                  onClick={() => setZoom(1)}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-[10px] border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-1 text-[0.75rem] text-[var(--md-text)] transition hover:bg-[var(--md-hover)] md:min-h-[30px]"
                >
                  {tr("preview.fit")}
                </button>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-[10px] border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-1 text-[0.75rem] text-[var(--md-text)] transition hover:bg-[var(--md-hover)] md:min-h-[30px]"
                >
                  {tr("preview.zoomIn")}
                </button>
              </>
            )}

            <a
              href={downloadUrl}
              download={attachment.filename}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] bg-[var(--md-primary)] px-3 py-1 text-[0.75rem] font-medium text-[var(--md-primary-fg)] transition hover:bg-[var(--md-primary-hover)] md:min-h-[30px]"
            >
              <DownloadIcon className="h-3.5 w-3.5" />
              <span>{tr("preview.download")}</span>
            </a>

            <button
              type="button"
              onClick={onClose}
              aria-label={tr("common.close")}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] p-1.5 text-[var(--md-text-3)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)] md:min-h-[32px] md:min-w-[32px]"
            >
              <CloseIcon className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Sandboxed Preview Stage */}
        <div className="flex min-h-[380px] flex-1 flex-col items-center justify-center overflow-auto bg-[var(--md-bg)] p-4">
          {isPdf ? (
            <div className="flex w-full flex-1 flex-col gap-2">
              <iframe
                title={attachment.filename}
                src={previewUrl}
                referrerPolicy="no-referrer"
                className="h-[68vh] w-full rounded-xl border border-[var(--md-border)] bg-white"
              />
              <p className="text-center text-[11px] text-[var(--md-text-3)]">
                {tr("preview.pdfFallback")}
              </p>
            </div>
          ) : previewKind === "image" ? (
            <div className="flex max-h-[72vh] w-full items-center justify-center overflow-auto">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={previewUrl}
                alt={attachment.filename}
                style={{ transform: `scale(${zoom})`, transformOrigin: "center center" }}
                className="max-h-[68vh] max-w-full rounded-xl border border-[var(--md-border)] object-contain shadow-sm transition-transform"
              />
            </div>
          ) : (
            <div className="text-center text-[12px] text-[var(--md-text-2)]">
              {tr("preview.pdfFallback")}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
