"use client";

import { useEffect, useRef, useState, type ClipboardEvent } from "react";
import {
  DANGEROUS_EXTENSIONS,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_COUNT,
  MAX_TOTAL_ATTACHMENTS_BYTES,
  validateBatchAttachments,
} from "@/lib/security/attachment-core";
import {
  createScheduledSendFormApi,
  saveDraftApi,
  sendMessageFormApi,
  type ClientAccount,
} from "@/lib/client/api";
import { getTranslator } from "@/lib/client/i18n";
import { useMaildockPreferences } from "@/lib/client/preferences";
import {
  buildComposeBodyWithSignature,
  replaceAccountSignatureInBody,
} from "@/lib/mail/signature";
import { AccountDot } from "./AccountBadge";
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  ClockIcon,
  CloseIcon,
  LockIcon,
  PaperclipIcon,
  SendIcon,
  TrashIcon,
} from "./Icons";
import {
  RecipientChipInput,
  type RecipientChipInputHandle,
} from "./RecipientChipInput";

export interface ForwardAttachmentCandidate {
  id: string;
  messageId: string;
  filename: string;
  mimeType: string;
  size: number;
  isBlocked: boolean;
}

export interface ComposeInitialData {
  mode: "new" | "reply" | "replyAll" | "forward" | "draft";
  draftId?: string;
  accountId: string;
  lockSenderAccount?: boolean;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  textBody: string;
  inReplyTo?: string;
  references?: string;
  forwardAttachments?: ForwardAttachmentCandidate[];
}

function formatBytes(bytes: number): string {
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

function mimeToExtension(mime: string): string {
  const clean = mime.split(";")[0]!.trim().toLowerCase();
  if (clean === "image/png") return "png";
  if (clean === "image/jpeg" || clean === "image/jpg") return "jpg";
  if (clean === "image/webp") return "webp";
  if (clean === "image/gif") return "gif";
  return "png";
}

interface ComposeModalProps {
  open: boolean;
  onClose: () => void;
  accounts: ClientAccount[];
  initialData: ComposeInitialData | null;
  isDark: boolean;
  onSent: () => Promise<void>;
  onScheduled?: () => Promise<void>;
  onDraftSaved: () => Promise<void>;
}

export function ComposeModal(props: ComposeModalProps) {
  if (!props.open) return null;
  const composeKey = `${props.initialData?.mode ?? "new"}-${props.initialData?.draftId ?? ""}-${
    props.initialData?.inReplyTo ?? ""
  }-${props.initialData?.subject ?? ""}`;
  return <ComposeModalContent key={composeKey} {...props} />;
}

function ComposeModalContent({
  onClose,
  accounts,
  initialData,
  isDark,
  onSent,
  onScheduled,
  onDraftSaved,
}: ComposeModalProps) {
  const { locale } = useMaildockPreferences();
  const tr = getTranslator(locale);

  const initialAccId = initialData?.accountId || accounts[0]?.id || "";
  const initialAccount = accounts.find((a) => a.id === initialAccId) ?? accounts[0];
  const computedInitialBody =
    initialData?.mode === "new" && !initialData.textBody
      ? buildComposeBodyWithSignature("", initialAccount?.signatureText)
      : initialData?.textBody ?? "";

  const [accountId, setAccountId] = useState(initialAccId);
  const [sigSourceAccountId, setSigSourceAccountId] = useState(initialAccId);
  const [draftId, setDraftId] = useState<string | undefined>(initialData?.draftId);
  const [toList, setToList] = useState<string[]>(initialData?.to ?? []);
  const [ccList, setCcList] = useState<string[]>(initialData?.cc ?? []);
  const [bccList, setBccList] = useState<string[]>(initialData?.bcc ?? []);
  const [showCcBcc, setShowCcBcc] = useState(
    Boolean((initialData?.cc && initialData.cc.length > 0) || (initialData?.bcc && initialData.bcc.length > 0))
  );
  const [subject, setSubject] = useState(initialData?.subject ?? "");
  const [textBody, setTextBody] = useState(computedInitialBody);
  const [initialBodySnapshot] = useState(computedInitialBody);
  const [inReplyTo] = useState<string | undefined>(initialData?.inReplyTo);
  const [references] = useState<string | undefined>(initialData?.references);
  const [files, setFiles] = useState<File[]>([]);

  const forwardableOriginals = (initialData?.forwardAttachments ?? []).filter((a) => !a.isBlocked);
  const [selectedForwardIds, setSelectedForwardIds] = useState<Set<string>>(
    () => new Set(forwardableOriginals.map((a) => a.id))
  );

  // Schedule send state
  const [schedulePickerOpen, setSchedulePickerOpen] = useState(false);
  const [scheduledAtMs, setScheduledAtMs] = useState<number | null>(null);
  const [customScheduleInput, setCustomScheduleInput] = useState(() =>
    toDatetimeLocalValue(Date.now() + 60 * 60 * 1000)
  );

  useEffect(() => {
    if (!schedulePickerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setSchedulePickerOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [schedulePickerOpen]);

  const [draftStatus, setDraftStatus] = useState<string | null>(null);
  const [pastedNotice, setPastedNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const toChipRef = useRef<RecipientChipInputHandle>(null);
  const ccChipRef = useRef<RecipientChipInputHandle>(null);
  const bccChipRef = useRef<RecipientChipInputHandle>(null);

  const selectedAccount = accounts.find((a) => a.id === accountId) ?? accounts[0];
  const isReplyLocked = Boolean(initialData?.lockSenderAccount);

  const handleSenderAccountChange = (nextAccountId: string) => {
    const prevAcc = accounts.find((a) => a.id === sigSourceAccountId);
    const nextAcc = accounts.find((a) => a.id === nextAccountId);
    setTextBody((current) =>
      replaceAccountSignatureInBody(current, prevAcc?.signatureText, nextAcc?.signatureText)
    );
    setAccountId(nextAccountId);
    setSigSourceAccountId(nextAccountId);
  };

  const handleSaveDraftAndClose = async () => {
    const finalTo = toChipRef.current?.commitPending() ?? toList;
    const finalCc = ccChipRef.current?.commitPending() ?? ccList;
    const hasEditedBody = textBody !== initialBodySnapshot && textBody.trim().length > 0;
    if (!accountId || (finalTo.length === 0 && !subject.trim() && !hasEditedBody)) {
      onClose();
      return;
    }
    setSavingDraft(true);
    try {
      await saveDraftApi({
        draftId,
        accountId,
        to: finalTo,
        cc: finalCc,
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

  // Debounced auto-save local draft (only after user enters content beyond initial template)
  useEffect(() => {
    if (!accountId) return;
    const hasBodyEdits = textBody !== initialBodySnapshot && textBody.trim().length > 0;
    if (toList.length === 0 && ccList.length === 0 && !subject.trim() && !hasBodyEdits) return;

    const timer = setTimeout(async () => {
      try {
        const res = await saveDraftApi({
          draftId,
          accountId,
          to: toList,
          cc: ccList,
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
  }, [accountId, toList, ccList, subject, textBody]);

  const selectedForwardsList = forwardableOriginals.filter((a) => selectedForwardIds.has(a.id));

  const validateNewAttachments = async (candidates: File[]) => {
    setError(null);
    setPastedNotice(null);
    const next = [...files];
    const forwardBytes = selectedForwardsList.reduce((acc, f) => acc + f.size, 0);

    for (const file of candidates) {
      if (next.length + selectedForwardsList.length >= MAX_ATTACHMENT_COUNT) {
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

      const bytes = new Uint8Array(await file.arrayBuffer());
      const checkRes = validateBatchAttachments([
        {
          filename: file.name,
          mimeType: file.type || "application/octet-stream",
          size: bytes.length,
          content: bytes,
        },
      ]);
      if (!checkRes.ok) {
        setError(checkRes.error || tr("compose.errPastedImageInvalid"));
        continue;
      }

      const total = next.reduce((acc, f) => acc + f.size, 0) + forwardBytes + file.size;
      if (total > MAX_TOTAL_ATTACHMENTS_BYTES) {
        setError(tr("compose.errMaxTotal"));
        break;
      }
      next.push(file);
    }

    setFiles(next);
    return next.length - files.length;
  };

  const handleFilePick = (fileList: FileList | null) => {
    if (!fileList) return;
    void validateNewAttachments(Array.from(fileList));
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleBodyPaste = async (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items ?? []);
    const imageFiles: File[] = [];

    for (const item of items) {
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const blobFile = item.getAsFile();
        if (!blobFile) continue;
        const ext = mimeToExtension(blobFile.type || item.type);
        const rawName =
          blobFile.name && blobFile.name !== "image.png"
            ? blobFile.name
            : `screenshot-${Date.now()}-${imageFiles.length + 1}.${ext}`;
        imageFiles.push(
          new File([blobFile], rawName, {
            type: blobFile.type || item.type || "image/png",
          })
        );
      }
    }

    if (imageFiles.length === 0) return;

    e.preventDefault();
    const added = await validateNewAttachments(imageFiles);
    if (added > 0) {
      setPastedNotice(`${tr("compose.pastedImagePrefix")}${imageFiles.map((f) => f.name).join(", ")}`);
    }
  };

  const handleSend = async () => {
    const finalTo = toChipRef.current?.commitPending() ?? toList;
    const finalCc = ccChipRef.current?.commitPending() ?? ccList;
    const finalBcc = bccChipRef.current?.commitPending() ?? bccList;

    if (!accountId) {
      setError(tr("compose.errNoAccount"));
      return;
    }
    if (finalTo.length === 0) {
      setError(tr("compose.errNoRecipient"));
      return;
    }
    if (scheduledAtMs !== null && scheduledAtMs <= Date.now()) {
      setError(tr("compose.scheduleErrPast"));
      return;
    }

    setSending(true);
    setError(null);
    try {
      const form = new FormData();
      form.set("accountId", accountId);
      if (draftId) form.set("draftId", draftId);
      form.set("to", finalTo.join(","));
      if (finalCc.length > 0) form.set("cc", finalCc.join(","));
      if (finalBcc.length > 0) form.set("bcc", finalBcc.join(","));
      form.set("subject", subject.trim());
      form.set("textBody", textBody);
      if (inReplyTo) form.set("inReplyTo", inReplyTo);
      if (references) form.set("references", references);
      if (selectedForwardsList.length > 0) {
        form.set(
          "forwardAttachments",
          JSON.stringify(
            selectedForwardsList.map((a) => ({
              messageId: a.messageId,
              attachmentId: a.id,
            }))
          )
        );
      }
      for (const f of files) {
        form.append("attachments", f);
      }

      if (scheduledAtMs !== null) {
        form.set("sendAt", String(scheduledAtMs));
        await createScheduledSendFormApi(form);
        if (onScheduled) {
          await onScheduled();
        } else {
          await onSent();
        }
      } else {
        await sendMessageFormApi(form);
        await onSent();
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : tr("compose.errSendFail"));
    } finally {
      setSending(false);
    }
  };

  const applyPresetSchedule = (ts: number) => {
    setScheduledAtMs(ts);
    setCustomScheduleInput(toDatetimeLocalValue(ts));
    setSchedulePickerOpen(false);
    setError(null);
  };

  const tomorrowNine = () => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
    return d.getTime();
  };

  const titleText =
    initialData?.mode === "reply" || initialData?.mode === "replyAll"
      ? tr("compose.titleReply")
      : initialData?.mode === "forward"
      ? tr("compose.titleForward")
      : initialData?.mode === "draft"
      ? tr("compose.titleDraft")
      : tr("compose.titleNew");

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="compose-modal-title"
        style={{ boxShadow: "var(--md-shadow-modal)" }}
        className="md-glass-panel flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-[22px] border border-[var(--md-border)]"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            void handleSend();
          }
        }}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--md-border)] px-5 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <h2 id="compose-modal-title" className="shrink-0 text-[0.9375rem] font-semibold tracking-apple">
              {titleText}
            </h2>
            {draftStatus && (
              <span className="truncate tabular-nums text-[0.6875rem] text-[var(--md-text-3)]">
                · {draftStatus}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] text-[var(--md-text-3)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)] md:min-h-[32px] md:min-w-[32px]"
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
              onChange={(e) => handleSenderAccountChange(e.target.value)}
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

          {/* To (Chip Input) */}
          <div className="flex items-start gap-2 border-b border-[var(--md-border-soft)] pb-2">
            <span className="w-16 shrink-0 pt-2 text-[12px] text-[var(--md-text-3)]">
              {tr("compose.to")}
            </span>
            <RecipientChipInput
              ref={toChipRef}
              values={toList}
              onChange={setToList}
              placeholder={tr("compose.toPlaceholder")}
              ariaLabel={tr("compose.to")}
            />
            <button
              type="button"
              onClick={() => setShowCcBcc((v) => !v)}
              className="shrink-0 pt-2 text-[12px] font-medium text-[var(--md-accent)] hover:underline"
            >
              {showCcBcc ? tr("compose.toggleCcBccHide") : tr("compose.toggleCcBccShow")}
            </button>
          </div>

          {showCcBcc && (
            <>
              <div className="flex items-start gap-2 border-b border-[var(--md-border-soft)] pb-2">
                <span className="w-16 shrink-0 pt-2 text-[12px] text-[var(--md-text-3)]">
                  {tr("compose.cc")}
                </span>
                <RecipientChipInput
                  ref={ccChipRef}
                  values={ccList}
                  onChange={setCcList}
                  placeholder={tr("compose.ccPlaceholder")}
                  ariaLabel={tr("compose.cc")}
                />
              </div>
              <div className="flex items-start gap-2 border-b border-[var(--md-border-soft)] pb-2">
                <span className="w-16 shrink-0 pt-2 text-[12px] text-[var(--md-text-3)]">
                  {tr("compose.bcc")}
                </span>
                <RecipientChipInput
                  ref={bccChipRef}
                  values={bccList}
                  onChange={setBccList}
                  placeholder={tr("compose.bccPlaceholder")}
                  ariaLabel={tr("compose.bcc")}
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

          {/* Body (supports Ctrl/Cmd+V image screenshot paste) */}
          <textarea
            value={textBody}
            onChange={(e) => setTextBody(e.target.value)}
            onPaste={(e) => void handleBodyPaste(e)}
            rows={9}
            placeholder={tr("compose.bodyPlaceholder")}
            className="w-full resize-none rounded-xl border border-[var(--md-border)] bg-[var(--md-bg)] p-3 text-[13px] leading-relaxed text-[var(--md-text)] outline-none transition focus:border-[var(--md-accent)]"
          />

          {/* Forwarded original attachments toggle */}
          {forwardableOriginals.length > 0 && (
            <div className="space-y-2 rounded-xl border border-[var(--md-border)] bg-[var(--md-surface-2)]/60 p-3">
              <div className="flex items-center justify-between text-[12px]">
                <span className="font-medium text-[var(--md-text)]">
                  {tr("compose.forwardAttachmentsTitle")}
                </span>
                <span className="text-[11px] text-[var(--md-text-3)]">
                  {selectedForwardsList.length} / {forwardableOriginals.length}{" "}
                  {tr("compose.forwardAttachmentsKeep")}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {forwardableOriginals.map((att) => {
                  const checked = selectedForwardIds.has(att.id);
                  return (
                    <label
                      key={att.id}
                      className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1 text-[12px] transition ${
                        checked
                          ? "border-[var(--md-selected-bar)] bg-[var(--md-selected)] text-[var(--md-text)]"
                          : "border-[var(--md-border)] bg-[var(--md-surface)] text-[var(--md-text-2)]"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          setSelectedForwardIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(att.id)) next.delete(att.id);
                            else next.add(att.id);
                            return next;
                          });
                        }}
                        className="accent-[var(--md-accent)]"
                      />
                      <span className="max-w-[180px] truncate">{att.filename}</span>
                      <span className="tabular-nums text-[11px] text-[var(--md-text-3)]">
                        {formatBytes(att.size)}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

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
                      className="md-hit-target inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--md-text-3)] transition hover:bg-[var(--md-danger-bg)] hover:text-[var(--md-danger-text)]"
                      aria-label={tr("common.delete")}
                    >
                      <TrashIcon className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {pastedNotice && (
            <div
              style={{
                borderColor: "var(--md-ok-border)",
                backgroundColor: "var(--md-ok-bg)",
                color: "var(--md-ok-text)",
              }}
              className="flex items-center gap-2 rounded-xl border px-3 py-2 text-[12px]"
            >
              <CheckCircleIcon className="h-4 w-4 shrink-0" />
              <span>{pastedNotice}</span>
            </div>
          )}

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

        {/* Footer with Scheduled Send Controls */}
        <div className="relative flex flex-wrap items-center justify-between gap-2 border-t border-[var(--md-border)] px-5 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-haspopup="dialog"
              aria-expanded={schedulePickerOpen}
              onClick={() => setSchedulePickerOpen((v) => !v)}
              className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border px-2.5 py-1.5 text-[0.75rem] font-medium transition md:min-h-[32px] ${
                scheduledAtMs
                  ? "border-[var(--md-selected-bar)] bg-[var(--md-selected)] text-[var(--md-text)]"
                  : "border-[var(--md-border)] bg-[var(--md-surface)] text-[var(--md-text-2)] hover:bg-[var(--md-hover)]"
              }`}
            >
              <ClockIcon className="h-3.5 w-3.5 text-[var(--md-accent)]" />
              <span>
                {scheduledAtMs
                  ? new Date(scheduledAtMs).toLocaleString(locale === "en" ? "en-US" : "zh-CN", {
                      month: "2-digit",
                      day: "2-digit",
                      hour: "2-digit",
                      minute: "2-digit",
                      hour12: false,
                    })
                  : tr("compose.scheduleLabel")}
              </span>
            </button>

            {scheduledAtMs && (
              <button
                type="button"
                onClick={() => setScheduledAtMs(null)}
                className="text-[11.5px] text-[var(--md-text-3)] hover:text-[var(--md-danger-text)]"
              >
                {tr("compose.scheduleClear")}
              </button>
            )}

            {!scheduledAtMs && (
              <span className="hidden text-[11px] text-[var(--md-text-3)] sm:inline">
                {tr("compose.shortcutTip")}
              </span>
            )}
          </div>

          {schedulePickerOpen && (
            <div
              style={{ boxShadow: "var(--md-shadow-popover)" }}
              className="md-glass-panel absolute bottom-14 left-5 z-40 w-72 space-y-2.5 rounded-xl border border-[var(--md-border)] p-3"
            >
              <div className="text-[12px] font-semibold text-[var(--md-text)]">
                {tr("compose.scheduleLabel")}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => applyPresetSchedule(Date.now() + 60 * 60 * 1000)}
                  className="rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 py-1.5 text-[11.5px] text-[var(--md-text)] hover:bg-[var(--md-hover)]"
                >
                  {tr("compose.schedule1h")}
                </button>
                <button
                  type="button"
                  onClick={() => applyPresetSchedule(tomorrowNine())}
                  className="rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 py-1.5 text-[11.5px] text-[var(--md-text)] hover:bg-[var(--md-hover)]"
                >
                  {tr("compose.scheduleTomorrow9")}
                </button>
              </div>
              <div className="space-y-1.5 border-t border-[var(--md-border-soft)] pt-2">
                <label className="block text-[11px] text-[var(--md-text-3)]">
                  {tr("compose.scheduleCustom")}
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="datetime-local"
                    value={customScheduleInput}
                    onChange={(e) => setCustomScheduleInput(e.target.value)}
                    className="flex-1 rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-2 py-1 text-[11.5px] text-[var(--md-text)]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const ts = new Date(customScheduleInput).getTime();
                      if (!Number.isFinite(ts) || ts <= Date.now()) {
                        setError(tr("compose.scheduleErrPast"));
                        return;
                      }
                      applyPresetSchedule(ts);
                    }}
                    className="rounded-lg bg-[var(--md-primary)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--md-primary-fg)]"
                  >
                    {tr("reader.snoozeApply")}
                  </button>
                </div>
              </div>
            </div>
          )}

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
              {scheduledAtMs ? (
                <ClockIcon className="h-3.5 w-3.5" />
              ) : (
                <SendIcon className="h-3.5 w-3.5" />
              )}
              <span>
                {sending
                  ? tr("compose.sending")
                  : scheduledAtMs
                  ? tr("compose.scheduleSubmit")
                  : tr("compose.sendEmail")}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
