"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  DANGEROUS_EXTENSIONS,
  INLINE_RASTER_MIMES,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_COUNT,
  MAX_TOTAL_ATTACHMENTS_BYTES,
  isValidRasterImageMagicBytes,
  normalizeAttachmentMime,
  sanitizeFilename,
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
  queueUndoSendFormApi,
  type QueuedUndoSendItem,
  type RestoredUndoAttachmentPayload,
  type RestoredUndoInlineImagePayload,
} from "@/lib/client/v22-undo-api";
import {
  buildComposeBodyWithSignature,
  replaceAccountSignatureInBody,
} from "@/lib/mail/signature";
import type { UndoSendSeconds } from "@/lib/v22-types";
import { AccountDot } from "./AccountBadge";
import { AnchoredPopover } from "./AnchoredPopover";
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
import {
  RichTextEditor,
  type InlineEditorImage,
  type RichTextEditorHandle,
} from "./RichTextEditor";

const MAX_INLINE_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_INLINE_IMAGE_COUNT = 10;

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
  htmlBody?: string;
  inReplyTo?: string;
  references?: string;
  forwardAttachments?: ForwardAttachmentCandidate[];
  restoredAttachments?: RestoredUndoAttachmentPayload[];
  restoredInlineImages?: RestoredUndoInlineImagePayload[];
  droppedAttachments?: string[];
  droppedInlineImagesCount?: number;
  restoreToken?: number;
}

function base64ToFile(base64: string, filename: string, mimeType: string): File {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new File([bytes], filename, { type: mimeType || "application/octet-stream" });
}

function hydrateRestoredComposeHtml(
  rawHtml: string,
  restoredInline: InlineEditorImage[]
): string {
  if (!rawHtml) return "";
  const cidToPreview = new Map<string, string>();
  for (const img of restoredInline) {
    cidToPreview.set(img.cid, img.previewUrl);
  }
  return rawHtml.replace(/<img\b([^>]*)>/gi, (fullTag, rawAttrs: string) => {
    const srcMatch = /\bsrc\s*=\s*(?:"cid:([^"]+)"|'cid:([^']+)')/i.exec(rawAttrs);
    const cid = srcMatch?.[1] ?? srcMatch?.[2] ?? "";
    if (!cid) return fullTag;
    const previewUrl = cidToPreview.get(cid);
    if (!previewUrl) {
      return "";
    }
    const altMatch = /\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(rawAttrs);
    const altVal = altMatch?.[1] ?? altMatch?.[2] ?? "";
    const altAttr = altVal ? ` alt="${altVal.replace(/"/g, "&quot;")}"` : "";
    return `<img src="${previewUrl}" data-cid="${cid}"${altAttr} />`;
  });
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

function generateInlineCid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `inline-${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  }
  return `inline-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const V22_COMPOSE_LABELS = {
  "zh-CN": {
    inlineImagesTitle: "行内嵌入图片（随正文 cid: 发送）",
    inlineImageInserted: "已嵌入行内图片：",
    inlineImageInvalidType: "行内图片仅支持 PNG、JPEG、WebP 或 GIF 格式。",
    inlineImageTooLarge: "单张行内图片不能超过 5MB。",
    inlineImageMaxCount: "最多支持插入 10 张行内图片。",
    inlineImageBadMagic: "图片文件头校验未通过，已拦截。",
    signatureHtmlBadge: "发信时将自动附加当前账号的 HTML 签名",
    undoGraceHintPrefix: "已启用",
    undoGraceHintSuffix: "秒撤回缓冲",
    undoDroppedWarningPrefix: "以下附件/行内图超过 4MB 内存恢复上限或已清理，发送前请重新添加：",
    undoDroppedInlineUnit: "张行内图片",
  },
  en: {
    inlineImagesTitle: "Inline images (sent via cid:)",
    inlineImageInserted: "Embedded inline image: ",
    inlineImageInvalidType: "Inline images must be PNG, JPEG, WebP, or GIF.",
    inlineImageTooLarge: "Each inline image must be 5MB or smaller.",
    inlineImageMaxCount: "Up to 10 inline images are supported.",
    inlineImageBadMagic: "Image magic-byte verification failed.",
    signatureHtmlBadge: "Account HTML signature will be appended on send",
    undoGraceHintPrefix: "Undo Send enabled:",
    undoGraceHintSuffix: "s grace window",
    undoDroppedWarningPrefix: "Some files exceeded the 4MB undo restore cap and must be re-attached before sending:",
    undoDroppedInlineUnit: "inline image(s)",
  },
} as const;

interface ComposeModalProps {
  open: boolean;
  onClose: () => void;
  accounts: ClientAccount[];
  initialData: ComposeInitialData | null;
  isDark: boolean;
  onSent: () => Promise<void>;
  onScheduled?: () => Promise<void>;
  onDraftSaved: () => Promise<void>;
  /**
   * Optional v2.2.0 Undo Send grace window (0 | 30 | 60 | 120 seconds).
   * When omitted or 0 (or without onQueuedUndoSend), sends immediately as before.
   */
  undoSendSeconds?: UndoSendSeconds;
  onQueuedUndoSend?: (item: QueuedUndoSendItem) => void;
}

export function ComposeModal(props: ComposeModalProps) {
  if (!props.open) return null;
  const composeKey = `${props.initialData?.mode ?? "new"}-${props.initialData?.draftId ?? ""}-${
    props.initialData?.inReplyTo ?? ""
  }-${props.initialData?.subject ?? ""}-${props.initialData?.restoreToken ?? ""}`;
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
  undoSendSeconds = 0,
  onQueuedUndoSend,
}: ComposeModalProps) {
  const { locale } = useMaildockPreferences();
  const tr = getTranslator(locale);
  const v22t = V22_COMPOSE_LABELS[locale];

  const initialAccId = initialData?.accountId || accounts[0]?.id || "";
  const initialAccount = accounts.find((a) => a.id === initialAccId) ?? accounts[0];
  const computedInitialBody =
    initialData?.mode === "new" && !initialData.textBody && !initialData.htmlBody
      ? buildComposeBodyWithSignature("", initialAccount?.signatureText)
      : initialData?.textBody ?? "";

  const [accountId, setAccountId] = useState(initialAccId);
  const [sigSourceAccountId, setSigSourceAccountId] = useState(initialAccId);
  const [draftId, setDraftId] = useState<string | undefined>(initialData?.draftId);
  const [toList, setToList] = useState<string[]>(initialData?.to ?? []);
  const [ccList, setCcList] = useState<string[]>(initialData?.cc ?? []);
  const [bccList, setBccList] = useState<string[]>(initialData?.bcc ?? []);
  const [showCcBcc, setShowCcBcc] = useState(
    Boolean(
      (initialData?.cc && initialData.cc.length > 0) ||
        (initialData?.bcc && initialData.bcc.length > 0)
    )
  );
  const [restoredState] = useState(() => {
    const restoredFiles: File[] = [];
    for (const att of initialData?.restoredAttachments ?? []) {
      try {
        restoredFiles.push(base64ToFile(att.contentBase64, att.filename, att.mimeType));
      } catch {
        // Ignore corrupt base64
      }
    }

    const restoredInline: InlineEditorImage[] = [];
    for (const img of initialData?.restoredInlineImages ?? []) {
      try {
        const file = base64ToFile(img.contentBase64, img.filename, img.mimeType);
        const previewUrl = URL.createObjectURL(file);
        restoredInline.push({
          cid: img.cid,
          filename: img.filename,
          mimeType: img.mimeType,
          size: file.size,
          file,
          previewUrl,
        });
      } catch {
        // Ignore corrupt base64
      }
    }

    const hydratedHtml = hydrateRestoredComposeHtml(initialData?.htmlBody ?? "", restoredInline);
    return { restoredFiles, restoredInline, hydratedHtml };
  });

  const [subject, setSubject] = useState(initialData?.subject ?? "");
  const [textBody, setTextBody] = useState(computedInitialBody);
  const [htmlBody, setHtmlBody] = useState<string>(restoredState.hydratedHtml);
  const [initialBodySnapshot] = useState(computedInitialBody);
  const [inReplyTo] = useState<string | undefined>(initialData?.inReplyTo);
  const [references] = useState<string | undefined>(initialData?.references);
  const [files, setFiles] = useState<File[]>(restoredState.restoredFiles);
  const [inlineImages, setInlineImages] = useState<InlineEditorImage[]>(
    restoredState.restoredInline
  );
  const inlineImagesRef = useRef<InlineEditorImage[]>(restoredState.restoredInline);
  const scheduleTriggerRef = useRef<HTMLButtonElement>(null);

  const droppedSummaryParts: string[] = [];
  if (initialData?.droppedAttachments && initialData.droppedAttachments.length > 0) {
    droppedSummaryParts.push(initialData.droppedAttachments.join(", "));
  }
  if (initialData?.droppedInlineImagesCount && initialData.droppedInlineImagesCount > 0) {
    droppedSummaryParts.push(
      `${initialData.droppedInlineImagesCount} ${v22t.undoDroppedInlineUnit}`
    );
  }
  const undoDroppedWarning =
    droppedSummaryParts.length > 0
      ? `${v22t.undoDroppedWarningPrefix} ${droppedSummaryParts.join(" · ")}`
      : null;

  useEffect(() => {
    inlineImagesRef.current = inlineImages;
  }, [inlineImages]);

  useEffect(() => {
    return () => {
      for (const img of inlineImagesRef.current) {
        URL.revokeObjectURL(img.previewUrl);
      }
    };
  }, []);

  const forwardableOriginals = (initialData?.forwardAttachments ?? []).filter((a) => !a.isBlocked);
  const [selectedForwardIds, setSelectedForwardIds] = useState<Set<string>>(
    () => new Set(forwardableOriginals.map((a) => a.id))
  );

  // Schedule send state
  const [schedulePickerOpen, setSchedulePickerOpen] = useState(false);
  const closeSchedulePicker = useCallback(() => setSchedulePickerOpen(false), []);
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
  const editorRef = useRef<RichTextEditorHandle>(null);
  const toChipRef = useRef<RecipientChipInputHandle>(null);
  const ccChipRef = useRef<RecipientChipInputHandle>(null);
  const bccChipRef = useRef<RecipientChipInputHandle>(null);

  const selectedAccount = accounts.find((a) => a.id === accountId) ?? accounts[0];
  const isReplyLocked = Boolean(initialData?.lockSenderAccount);

  const handleSenderAccountChange = (nextAccountId: string) => {
    const prevAcc = accounts.find((a) => a.id === sigSourceAccountId);
    const nextAcc = accounts.find((a) => a.id === nextAccountId);
    const updatedText = replaceAccountSignatureInBody(
      textBody,
      prevAcc?.signatureText,
      nextAcc?.signatureText
    );
    if (updatedText !== textBody) {
      setTextBody(updatedText);
      editorRef.current?.replacePlainText(updatedText);
    }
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
    const inlineBytes = inlineImagesRef.current.reduce((acc, img) => acc + img.size, 0);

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

      const total =
        next.reduce((acc, f) => acc + f.size, 0) + forwardBytes + inlineBytes + file.size;
      if (total > MAX_TOTAL_ATTACHMENTS_BYTES) {
        setError(tr("compose.errMaxTotal"));
        break;
      }
      next.push(file);
    }

    setFiles(next);
    return next.length - files.length;
  };

  const handleAddInlineImages = useCallback(
    async (candidates: File[]): Promise<InlineEditorImage[]> => {
      setError(null);
      setPastedNotice(null);

      const currentInline = inlineImagesRef.current;
      const forwardBytes = forwardableOriginals
        .filter((a) => selectedForwardIds.has(a.id))
        .reduce((acc, f) => acc + f.size, 0);
      const regularBytes = files.reduce((acc, f) => acc + f.size, 0);
      let runningBytes =
        forwardBytes + regularBytes + currentInline.reduce((acc, i) => acc + i.size, 0);

      const added: InlineEditorImage[] = [];

      for (const rawFile of candidates) {
        if (currentInline.length + added.length >= MAX_INLINE_IMAGE_COUNT) {
          setError(v22t.inlineImageMaxCount);
          break;
        }
        const normalizedMime = normalizeAttachmentMime(rawFile.type);
        if (!INLINE_RASTER_MIMES.has(normalizedMime)) {
          setError(v22t.inlineImageInvalidType);
          continue;
        }
        if (rawFile.size <= 0 || rawFile.size > MAX_INLINE_IMAGE_BYTES) {
          setError(v22t.inlineImageTooLarge);
          continue;
        }
        if (runningBytes + rawFile.size > MAX_TOTAL_ATTACHMENTS_BYTES) {
          setError(tr("compose.errMaxTotal"));
          break;
        }

        const bytes = new Uint8Array(await rawFile.arrayBuffer());
        if (!isValidRasterImageMagicBytes(normalizedMime, bytes)) {
          setError(v22t.inlineImageBadMagic);
          continue;
        }

        const ext = mimeToExtension(normalizedMime);
        const rawName =
          rawFile.name && rawFile.name !== "image.png"
            ? rawFile.name
            : `inline-${Date.now()}-${added.length + 1}.${ext}`;
        const safeName = sanitizeFilename(rawName);
        const normalizedFile = new File([bytes], safeName, { type: normalizedMime });
        const cid = generateInlineCid();
        const previewUrl = URL.createObjectURL(normalizedFile);

        added.push({
          cid,
          filename: safeName,
          mimeType: normalizedMime,
          size: bytes.length,
          file: normalizedFile,
          previewUrl,
        });
        runningBytes += bytes.length;
      }

      if (added.length > 0) {
        setInlineImages((prev) => [...prev, ...added]);
        setPastedNotice(
          `${v22t.inlineImageInserted}${added.map((a) => a.filename).join(", ")}`
        );
      }

      return added;
    },
    [files, forwardableOriginals, selectedForwardIds, tr, v22t]
  );

  const handleFilePick = (fileList: FileList | null) => {
    if (!fileList) return;
    void validateNewAttachments(Array.from(fileList));
    if (fileInputRef.current) fileInputRef.current.value = "";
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

    const latestOutput = editorRef.current?.getOutput();
    const finalHtml = latestOutput?.html ?? htmlBody;
    const finalText = latestOutput?.text ?? textBody;

    // Only attach inline images that are still referenced in the final HTML
    const activeInlineImages = inlineImages.filter((img) =>
      finalHtml.includes(`cid:${img.cid}`)
    );

    const useUndoGrace =
      scheduledAtMs === null &&
      (undoSendSeconds === 30 || undoSendSeconds === 60 || undoSendSeconds === 120) &&
      typeof onQueuedUndoSend === "function";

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
      form.set("textBody", finalText);
      if (finalHtml.trim()) {
        form.set("htmlBody", finalHtml);
      }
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

      if (scheduledAtMs !== null || useUndoGrace) {
        if (activeInlineImages.length > 0) {
          form.set(
            "inlineAttachmentCids",
            JSON.stringify(activeInlineImages.map((img) => img.cid))
          );
          for (const img of activeInlineImages) {
            form.append("inlineAttachments", img.file, img.filename);
          }
        }

        if (scheduledAtMs !== null) {
          form.set("kind", "scheduled");
          form.set("sendAt", String(scheduledAtMs));
          await createScheduledSendFormApi(form);
          if (onScheduled) {
            await onScheduled();
          } else {
            await onSent();
          }
        } else if (useUndoGrace && onQueuedUndoSend) {
          form.set("kind", "undo_grace");
          form.set("delaySeconds", String(undoSendSeconds));
          const queued = await queueUndoSendFormApi(form, undoSendSeconds);
          onQueuedUndoSend(queued.item);
        }
      } else {
        // Direct immediate send via /api/messages/send
        for (const img of activeInlineImages) {
          const encodedName = `__maildock_cid__${img.cid}__${img.filename}`;
          form.append("attachments", img.file, encodedName);
        }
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

  const undoGraceActive =
    scheduledAtMs === null &&
    (undoSendSeconds === 30 || undoSendSeconds === 60 || undoSendSeconds === 120) &&
    typeof onQueuedUndoSend === "function";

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
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-[22px] border border-[var(--md-border)] bg-[var(--md-surface)]"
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
            <h2
              id="compose-modal-title"
              className="shrink-0 text-[0.9375rem] font-semibold tracking-apple"
            >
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
          {undoDroppedWarning && (
            <div
              role="alert"
              style={{
                borderColor: "var(--md-warn-border)",
                backgroundColor: "var(--md-warn-bg)",
                color: "var(--md-warn-text)",
              }}
              className="flex items-start gap-2 rounded-xl border px-3 py-2 text-[0.75rem] font-medium"
            >
              <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1 break-words">{undoDroppedWarning}</span>
            </div>
          )}

          {/* Sender Account Selector */}
          <div className="flex flex-wrap items-center gap-2 border-b border-[var(--md-border-soft)] pb-2.5">
            <span className="w-16 shrink-0 text-[0.75rem] text-[var(--md-text-3)]">
              {tr("compose.from")}
            </span>
            {selectedAccount && (
              <AccountDot colorKey={selectedAccount.badgeColor} isDark={isDark} size={9} />
            )}
            <select
              value={accountId}
              onChange={(e) => handleSenderAccountChange(e.target.value)}
              className="min-w-[220px] flex-1 rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 py-1.5 text-[0.8125rem] text-[var(--md-text)] outline-none transition focus:border-[var(--md-accent)]"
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
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[0.6875rem] font-medium"
              >
                <LockIcon className="h-3 w-3" />
                {tr("compose.replyLocked")}
              </span>
            )}
          </div>

          {/* To (Chip Input) */}
          <div className="flex items-start gap-2 border-b border-[var(--md-border-soft)] pb-2">
            <span className="w-16 shrink-0 pt-2 text-[0.75rem] text-[var(--md-text-3)]">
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
              className="shrink-0 pt-2 text-[0.75rem] font-medium text-[var(--md-accent)] hover:underline"
            >
              {showCcBcc ? tr("compose.toggleCcBccHide") : tr("compose.toggleCcBccShow")}
            </button>
          </div>

          {showCcBcc && (
            <>
              <div className="flex items-start gap-2 border-b border-[var(--md-border-soft)] pb-2">
                <span className="w-16 shrink-0 pt-2 text-[0.75rem] text-[var(--md-text-3)]">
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
                <span className="w-16 shrink-0 pt-2 text-[0.75rem] text-[var(--md-text-3)]">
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
            <span className="w-16 shrink-0 text-[0.75rem] text-[var(--md-text-3)]">
              {tr("compose.subject")}
            </span>
            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder={tr("compose.subjectPlaceholder")}
              className="flex-1 bg-transparent py-1 text-[0.8125rem] font-medium text-[var(--md-text)] outline-none"
            />
          </div>

          {/* TipTap Rich Text + Markdown Dual-Mode Editor */}
          <RichTextEditor
            ref={editorRef}
            initialHtml={initialData?.htmlBody}
            initialText={computedInitialBody}
            placeholder={tr("compose.bodyPlaceholder")}
            locale={locale}
            inlineImages={inlineImages}
            onAddInlineImages={handleAddInlineImages}
            onChange={({ html, text }) => {
              setHtmlBody(html);
              setTextBody(text);
            }}
            onError={setError}
          />

          {/* Account HTML Signature indicator */}
          {selectedAccount?.signatureHtml?.trim() && (
            <div className="flex items-center justify-between rounded-[10px] border border-[var(--md-border-soft)] bg-[var(--md-surface-2)]/60 px-3 py-1.5 text-[0.75rem] text-[var(--md-text-2)]">
              <span>{v22t.signatureHtmlBadge}</span>
              <span className="truncate font-medium text-[var(--md-text)]">
                {selectedAccount.displayName}
              </span>
            </div>
          )}

          {/* Inline CID image chips */}
          {inlineImages.length > 0 && (
            <div className="space-y-1.5 rounded-xl border border-[var(--md-border)] bg-[var(--md-surface-2)]/50 p-2.5">
              <div className="text-[0.75rem] font-medium text-[var(--md-text-2)]">
                {v22t.inlineImagesTitle}
              </div>
              <div className="flex flex-wrap gap-2">
                {inlineImages.map((img) => (
                  <div
                    key={img.cid}
                    className="flex items-center gap-2 rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-1 text-[0.75rem]"
                  >
                    <span className="max-w-[160px] truncate text-[var(--md-text)]">
                      {img.filename}
                    </span>
                    <span className="tabular-nums text-[0.6875rem] text-[var(--md-text-3)]">
                      {formatBytes(img.size)}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        URL.revokeObjectURL(img.previewUrl);
                        setInlineImages((prev) => prev.filter((item) => item.cid !== img.cid));
                      }}
                      className="md-hit-target inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--md-text-3)] transition hover:bg-[var(--md-danger-bg)] hover:text-[var(--md-danger-text)]"
                      aria-label={tr("common.delete")}
                    >
                      <TrashIcon className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Forwarded original attachments toggle */}
          {forwardableOriginals.length > 0 && (
            <div className="space-y-2 rounded-xl border border-[var(--md-border)] bg-[var(--md-surface-2)]/60 p-3">
              <div className="flex items-center justify-between text-[0.75rem]">
                <span className="font-medium text-[var(--md-text)]">
                  {tr("compose.forwardAttachmentsTitle")}
                </span>
                <span className="text-[0.6875rem] text-[var(--md-text-3)]">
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
                      className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1 text-[0.75rem] transition ${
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
                      <span className="tabular-nums text-[0.6875rem] text-[var(--md-text-3)]">
                        {formatBytes(att.size)}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {/* Regular Attachments */}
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
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-1 text-[0.75rem] font-medium text-[var(--md-text)] transition hover:bg-[var(--md-hover)] md:min-h-[30px]"
                >
                  <PaperclipIcon className="h-3.5 w-3.5" />
                  <span>{tr("compose.addAttachment")}</span>
                </button>
                <span className="text-[0.6875rem] text-[var(--md-text-3)]">
                  {tr("compose.attachmentPolicy")}
                </span>
              </div>
            </div>

            {files.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {files.map((file, idx) => (
                  <div
                    key={`${file.name}-${idx}`}
                    className="flex items-center gap-2 rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-1 text-[0.75rem]"
                  >
                    <span className="max-w-[180px] truncate">{file.name}</span>
                    <span className="tabular-nums text-[0.6875rem] text-[var(--md-text-3)]">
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
              className="flex items-center gap-2 rounded-xl border px-3 py-2 text-[0.75rem]"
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
              className="flex items-center gap-2 rounded-xl border px-3 py-2 text-[0.75rem]"
            >
              <AlertTriangleIcon className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </div>

        {/* Footer with Scheduled Send Controls & Undo Send indicator */}
        <div className="relative flex flex-wrap items-center justify-between gap-2 border-t border-[var(--md-border)] px-5 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              ref={scheduleTriggerRef}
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
                className="text-[0.75rem] text-[var(--md-text-3)] hover:text-[var(--md-danger-text)]"
              >
                {tr("compose.scheduleClear")}
              </button>
            )}

            {undoGraceActive && (
              <span className="tabular-nums text-[0.75rem] text-[var(--md-text-3)]">
                {v22t.undoGraceHintPrefix} {undoSendSeconds}
                {v22t.undoGraceHintSuffix}
              </span>
            )}
          </div>

          <AnchoredPopover
            open={schedulePickerOpen}
            triggerRef={scheduleTriggerRef}
            onClose={closeSchedulePicker}
            role="dialog"
            ariaLabel={tr("compose.scheduleLabel")}
            widthClassName="w-72"
            zIndexClassName="z-[60]"
          >
            <div className="space-y-2.5 p-1.5">
              <div className="text-[0.75rem] font-semibold text-[var(--md-text)]">
                {tr("compose.scheduleLabel")}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => applyPresetSchedule(Date.now() + 60 * 60 * 1000)}
                  className="rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 py-1.5 text-[0.75rem] text-[var(--md-text)] hover:bg-[var(--md-hover)]"
                >
                  {tr("compose.schedule1h")}
                </button>
                <button
                  type="button"
                  onClick={() => applyPresetSchedule(tomorrowNine())}
                  className="rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 py-1.5 text-[0.75rem] text-[var(--md-text)] hover:bg-[var(--md-hover)]"
                >
                  {tr("compose.scheduleTomorrow9")}
                </button>
              </div>
              <div className="space-y-1.5 border-t border-[var(--md-border-soft)] pt-2">
                <label className="block text-[0.6875rem] text-[var(--md-text-3)]">
                  {tr("compose.scheduleCustom")}
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="datetime-local"
                    value={customScheduleInput}
                    onChange={(e) => setCustomScheduleInput(e.target.value)}
                    className="flex-1 rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-2 py-1 text-[0.75rem] text-[var(--md-text)]"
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
                    className="rounded-lg bg-[var(--md-primary)] px-2.5 py-1 text-[0.75rem] font-medium text-[var(--md-primary-fg)]"
                  >
                    {tr("reader.snoozeApply")}
                  </button>
                </div>
              </div>
            </div>
          </AnchoredPopover>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={sending || savingDraft}
              onClick={() => void handleSaveDraftAndClose()}
              className="min-h-[44px] rounded-[10px] border border-[var(--md-border)] px-3.5 py-1.5 text-[0.8125rem] text-[var(--md-text)] transition hover:bg-[var(--md-hover)] disabled:opacity-50 md:min-h-[34px]"
            >
              {savingDraft ? tr("compose.savingDraft") : tr("compose.saveDraftAndClose")}
            </button>
            <button
              type="button"
              title={tr("compose.shortcutTip")}
              disabled={sending || accounts.length === 0}
              onClick={() => void handleSend()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] bg-[var(--md-primary)] px-4 py-1.5 text-[0.8125rem] font-medium text-[var(--md-primary-fg)] transition hover:bg-[var(--md-primary-hover)] disabled:opacity-50 md:min-h-[34px]"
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
