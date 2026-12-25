"use client";

import { useEffect, useRef, useState } from "react";
import {
  DANGEROUS_EXTENSIONS,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_COUNT,
  MAX_TOTAL_ATTACHMENTS_BYTES,
} from "@/lib/security/attachments";
import {
  saveDraftApi,
  sendMessageFormApi,
  type ClientAccount,
} from "@/lib/client/api";
import { getTranslator } from "@/lib/client/i18n";
import { useMaildockPreferences } from "@/lib/client/preferences";
import { AccountDot } from "./AccountBadge";
import {
  AlertTriangleIcon,
  CloseIcon,
  LockIcon,
  PaperclipIcon,
  SendIcon,
  TrashIcon,
} from "./Icons";

export interface ComposeInitialData {
  mode: "new" | "reply" | "replyAll" | "draft";
  draftId?: string;
  accountId: string;
  lockSenderAccount?: boolean;
  to: string;
  cc?: string;
  subject: string;
  textBody: string;
  inReplyTo?: string;
  references?: string;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface ComposeModalProps {
  open: boolean;
  onClose: () => void;
  accounts: ClientAccount[];
  initialData: ComposeInitialData | null;
  isDark: boolean;
  onSent: () => Promise<void>;
  onDraftSaved: () => Promise<void>;
}

export function ComposeModal(props: ComposeModalProps) {
  if (!props.open) return null;
  const composeKey = `${props.initialData?.mode ?? "new"}-${props.initialData?.draftId ?? ""}-${
    props.initialData?.inReplyTo ?? ""
  }`;
  return <ComposeModalContent key={composeKey} {...props} />;
}

function ComposeModalContent({
  onClose,
  accounts,
  initialData,
  isDark,
  onSent,
  onDraftSaved,
}: ComposeModalProps) {
  const { locale } = useMaildockPreferences();
  const tr = getTranslator(locale);

  const [accountId, setAccountId] = useState(initialData?.accountId || accounts[0]?.id || "");
  const [draftId, setDraftId] = useState<string | undefined>(initialData?.draftId);
  const [to, setTo] = useState(initialData?.to ?? "");
  const [cc, setCc] = useState(initialData?.cc ?? "");
  const [bcc, setBcc] = useState("");
  const [showCcBcc, setShowCcBcc] = useState(Boolean(initialData?.cc));
  const [subject, setSubject] = useState(initialData?.subject ?? "");
  const [textBody, setTextBody] = useState(initialData?.textBody ?? "");
  const [inReplyTo] = useState<string | undefined>(initialData?.inReplyTo);
  const [references] = useState<string | undefined>(initialData?.references);
  const [files, setFiles] = useState<File[]>([]);
  const [draftStatus, setDraftStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleSaveDraftAndClose = async () => {
    if (!accountId || (!to.trim() && !subject.trim() && !textBody.trim())) {
      onClose();
      return;
    }
    setSavingDraft(true);
    try {
      await saveDraftApi({
        draftId,
        accountId,
        to: to
          .split(/[,;，；\s]+/)
          .map((s) => s.trim())
          .filter(Boolean),
        cc: cc
          .split(/[,;，；\s]+/)
          .map((s) => s.trim())
          .filter(Boolean),
        subject,
        textBody,
        inReplyTo,
        references,
      });
      await onDraftSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : tr("compose.draftSaveError"));
    } finally {
      setSavingDraft(false);
    }
  };

  // Debounced auto-save local draft
  useEffect(() => {
    if (!accountId) return;
    if (!to.trim() && !subject.trim() && !textBody.trim()) return;

    const timer = setTimeout(async () => {
      try {
        const res = await saveDraftApi({
          draftId,
          accountId,
          to: to
            .split(/[,;，；\s]+/)
            .map((s) => s.trim())
            .filter(Boolean),
          cc: cc
            .split(/[,;，；\s]+/)
            .map((s) => s.trim())
            .filter(Boolean),
          subject,
          textBody,
          inReplyTo,
          references,
        });
        setDraftId(res.id);
        const timeStr = new Date(res.updatedAt).toLocaleTimeString(
          locale === "en" ? "en-US" : "zh-CN",
          {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hour12: false,
          }
        );
        setDraftStatus(`${tr("compose.draftAutoSaved")} ${timeStr}`);
        void onDraftSaved();
      } catch {
        // Non-blocking background draft save
      }
    }, 1500);

    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId, to, cc, subject, textBody]);

  const selectedAccount = accounts.find((a) => a.id === accountId) ?? accounts[0];
  const isReplyLocked = Boolean(initialData?.lockSenderAccount);

  const handleFilePick = (fileList: FileList | null) => {
    if (!fileList) return;
    setError(null);
    const next = [...files];

    for (const file of Array.from(fileList)) {
      if (next.length >= MAX_ATTACHMENT_COUNT) {
        setError(
          `${tr("compose.errMaxCountPrefix")} ${MAX_ATTACHMENT_COUNT} ${tr("compose.errMaxCountSuffix")}`
        );
        break;
      }
      const lower = file.name.toLowerCase();
      const parts = lower.split(".");
      const badExt = parts.slice(1).find((p) => DANGEROUS_EXTENSIONS.has(`.${p}`));
      if (badExt) {
        setError(
          `${tr("compose.errDangerousPrefix")} ${file.name}${tr("compose.errDangerousSuffix")}`
        );
        continue;
      }
      if (file.size > MAX_ATTACHMENT_BYTES) {
        setError(
          `${tr("compose.errMaxFilePrefix")} ${file.name} ${tr("compose.errMaxFileSuffix")}`
        );
        continue;
      }
      const total = next.reduce((acc, f) => acc + f.size, 0) + file.size;
      if (total > MAX_TOTAL_ATTACHMENTS_BYTES) {
        setError(tr("compose.errMaxTotal"));
        break;
      }
      next.push(file);
    }
    setFiles(next);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleSend = async () => {
    if (!accountId) {
      setError(tr("compose.errNoAccount"));
      return;
    }
    if (!to.trim()) {
      setError(tr("compose.errNoRecipient"));
      return;
    }

    setSending(true);
    setError(null);
    try {
      const form = new FormData();
      form.set("accountId", accountId);
      if (draftId) form.set("draftId", draftId);
      form.set("to", to.trim());
      if (cc.trim()) form.set("cc", cc.trim());
      if (bcc.trim()) form.set("bcc", bcc.trim());
      form.set("subject", subject.trim());
      form.set("textBody", textBody);
      if (inReplyTo) form.set("inReplyTo", inReplyTo);
      if (references) form.set("references", references);
      for (const f of files) {
        form.append("attachments", f);
      }

      await sendMessageFormApi(form);
      await onSent();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : tr("compose.errSendFail"));
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="compose-modal-title"
        style={{ boxShadow: "var(--md-shadow-modal)" }}
        className="md-glass-panel flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--md-border)]"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            void handleSend();
          }
        }}
      >
        {/* Header with sender switcher */}
        <div className="flex items-center justify-between border-b border-[var(--md-border)] px-5 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <h2 id="compose-modal-title" className="shrink-0 text-[15px] font-semibold tracking-apple">
              {initialData?.mode === "reply" || initialData?.mode === "replyAll"
                ? tr("compose.titleReply")
                : initialData?.mode === "draft"
                ? tr("compose.titleDraft")
                : tr("compose.titleNew")}
            </h2>
            {draftStatus && (
              <span className="truncate tabular-nums text-[11px] text-[var(--md-text-3)]">
                · {draftStatus}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[var(--md-text-3)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)]"
            aria-label={tr("common.close")}
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-2.5 overflow-y-auto px-5 py-3.5">
          {/* Sender Account Selector */}
          <div className="flex flex-wrap items-center gap-2 border-b border-[var(--md-border-soft)] pb-2.5">
            <span className="w-16 shrink-0 text-[12px] text-[var(--md-text-3)]">
              {tr("compose.from")}
            </span>
            {selectedAccount && (
              <AccountDot colorKey={selectedAccount.badgeColor} isDark={isDark} size={9} />
            )}
            <select
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              className="min-w-[220px] flex-1 rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 py-1.5 text-[13px] text-[var(--md-text)] outline-none transition focus:border-[var(--md-accent)]"
            >
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.displayName} &lt;{acc.email}&gt;
                </option>
              ))}
            </select>
            {isReplyLocked && (
              <span
                style={{
                  backgroundColor: "var(--md-ok-bg)",
                  color: "var(--md-ok-text)",
                }}
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium"
              >
                <LockIcon className="h-3 w-3" />
                {tr("compose.replyLocked")}
              </span>
            )}
          </div>

          {/* To */}
          <div className="flex items-center gap-2 border-b border-[var(--md-border-soft)] pb-2">
            <span className="w-16 shrink-0 text-[12px] text-[var(--md-text-3)]">
              {tr("compose.to")}
            </span>
            <input
              type="text"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              placeholder={tr("compose.toPlaceholder")}
              className="flex-1 bg-transparent py-1 text-[13px] text-[var(--md-text)] outline-none"
            />
            <button
              type="button"
              onClick={() => setShowCcBcc((v) => !v)}
              className="shrink-0 text-[12px] font-medium text-[var(--md-accent)] hover:underline"
            >
              {showCcBcc ? tr("compose.toggleCcBccHide") : tr("compose.toggleCcBccShow")}
            </button>
          </div>

          {showCcBcc && (
            <>
              <div className="flex items-center gap-2 border-b border-[var(--md-border-soft)] pb-2">
                <span className="w-16 shrink-0 text-[12px] text-[var(--md-text-3)]">
                  {tr("compose.cc")}
                </span>
                <input
                  type="text"
                  value={cc}
                  onChange={(e) => setCc(e.target.value)}
                  placeholder={tr("compose.ccPlaceholder")}
                  className="flex-1 bg-transparent py-1 text-[13px] text-[var(--md-text)] outline-none"
                />
              </div>
              <div className="flex items-center gap-2 border-b border-[var(--md-border-soft)] pb-2">
                <span className="w-16 shrink-0 text-[12px] text-[var(--md-text-3)]">
                  {tr("compose.bcc")}
                </span>
                <input
                  type="text"
                  value={bcc}
                  onChange={(e) => setBcc(e.target.value)}
                  placeholder={tr("compose.bccPlaceholder")}
                  className="flex-1 bg-transparent py-1 text-[13px] text-[var(--md-text)] outline-none"
                />
              </div>
            </>
          )}

          {/* Subject */}
          <div className="flex items-center gap-2 border-b border-[var(--md-border-soft)] pb-2">
            <span className="w-16 shrink-0 text-[12px] text-[var(--md-text-3)]">
              {tr("compose.subject")}
            </span>
            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder={tr("compose.subjectPlaceholder")}
              className="flex-1 bg-transparent py-1 text-[13px] font-medium text-[var(--md-text)] outline-none"
            />
          </div>

          {/* Body */}
          <textarea
            value={textBody}
            onChange={(e) => setTextBody(e.target.value)}
            rows={10}
            placeholder={tr("compose.bodyPlaceholder")}
            className="w-full resize-none rounded-xl border border-[var(--md-border)] bg-[var(--md-bg)] p-3 text-[13px] leading-relaxed text-[var(--md-text)] outline-none transition focus:border-[var(--md-accent)]"
          />

          {/* Attachments */}
          <div className="space-y-2 rounded-xl border border-[var(--md-border)] bg-[var(--md-bg)] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => handleFilePick(e.target.files)}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-1 text-[12px] font-medium text-[var(--md-text)] transition hover:bg-[var(--md-hover)]"
                >
                  <PaperclipIcon className="h-3.5 w-3.5" />
                  <span>{tr("compose.addAttachment")}</span>
                </button>
                <span className="text-[11px] text-[var(--md-text-3)]">
                  {tr("compose.attachmentPolicy")}
                </span>
              </div>
            </div>

            {files.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {files.map((file, idx) => (
                  <div
                    key={`${file.name}-${idx}`}
                    className="flex items-center gap-2 rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-1 text-[12px]"
                  >
                    <span className="max-w-[180px] truncate">{file.name}</span>
                    <span className="tabular-nums text-[11px] text-[var(--md-text-3)]">
                      {formatBytes(file.size)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setFiles(files.filter((_, i) => i !== idx))}
                      className="text-[var(--md-text-3)] transition hover:text-[var(--md-danger-text)]"
                      aria-label={tr("common.delete")}
                    >
                      <TrashIcon className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {error && (
            <div
              style={{
                borderColor: "var(--md-danger-border)",
                backgroundColor: "var(--md-danger-bg)",
                color: "var(--md-danger-text)",
              }}
              className="flex items-center gap-2 rounded-xl border px-3 py-2 text-[12px]"
            >
              <AlertTriangleIcon className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[var(--md-border)] px-5 py-3">
          <span className="text-[11px] text-[var(--md-text-3)]">{tr("compose.shortcutTip")}</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={sending || savingDraft}
              onClick={() => void handleSaveDraftAndClose()}
              className="rounded-lg border border-[var(--md-border)] px-3.5 py-1.5 text-[13px] text-[var(--md-text)] transition hover:bg-[var(--md-hover)] disabled:opacity-50"
            >
              {savingDraft ? tr("compose.savingDraft") : tr("compose.saveDraftAndClose")}
            </button>
            <button
              type="button"
              disabled={sending || accounts.length === 0}
              onClick={() => void handleSend()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--md-primary)] px-4 py-1.5 text-[13px] font-medium text-[var(--md-primary-fg)] transition hover:bg-[var(--md-primary-hover)] disabled:opacity-50"
            >
              <SendIcon className="h-3.5 w-3.5" />
              <span>{sending ? tr("compose.sending") : tr("compose.sendEmail")}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
