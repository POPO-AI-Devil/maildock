"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Lock, Paperclip, Send, Trash2, X } from "lucide-react";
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
import { AccountDot } from "./AccountBadge";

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
      setError(err instanceof Error ? err.message : "保存草稿失败");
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
        const timeStr = new Date(res.updatedAt).toLocaleTimeString("zh-CN", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        });
        setDraftStatus(`已自动保存本地草稿 ${timeStr}`);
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
        setError(`最多只能添加 ${MAX_ATTACHMENT_COUNT} 个附件。`);
        break;
      }
      const lower = file.name.toLowerCase();
      const parts = lower.split(".");
      const badExt = parts.slice(1).find((p) => DANGEROUS_EXTENSIONS.has(`.${p}`));
      if (badExt) {
        setError(`已拦截高风险附件 ${file.name}：禁止发送可执行脚本或 HTML/SVG 附件。`);
        continue;
      }
      if (file.size > MAX_ATTACHMENT_BYTES) {
        setError(`附件 ${file.name} 超过单文件 10MB 上限。`);
        continue;
      }
      const total = next.reduce((acc, f) => acc + f.size, 0) + file.size;
      if (total > MAX_TOTAL_ATTACHMENTS_BYTES) {
        setError("所有附件总大小超过 25MB 上限。");
        break;
      }
      next.push(file);
    }
    setFiles(next);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleSend = async () => {
    if (!accountId) {
      setError("请先添加一个邮箱账号。");
      return;
    }
    if (!to.trim()) {
      setError("请填写至少一位收件人邮箱。");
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
      setError(err instanceof Error ? err.message : "发送失败");
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[var(--md-border)] bg-[var(--md-surface)] shadow-2xl"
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
          <div className="flex items-center gap-3 min-w-0">
            <h2 className="text-[15px] font-semibold shrink-0">
              {initialData?.mode === "reply" || initialData?.mode === "replyAll"
                ? "回复邮件"
                : initialData?.mode === "draft"
                ? "继续编辑草稿"
                : "写新邮件"}
            </h2>
            {draftStatus && (
              <span className="truncate text-[11px] text-[var(--md-text-muted)]">
                · {draftStatus}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-[var(--md-text-muted)] hover:bg-[var(--md-surface-subtle)] hover:text-[var(--md-text)]"
            aria-label="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-3.5 space-y-2.5">
          {/* Sender Account Selector */}
          <div className="flex flex-wrap items-center gap-2 border-b border-[var(--md-border)] pb-2.5">
            <span className="w-14 shrink-0 text-[12px] text-[var(--md-text-muted)]">发件账号</span>
            {selectedAccount && (
              <AccountDot colorKey={selectedAccount.badgeColor} isDark={isDark} size={9} />
            )}
            <select
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              className="min-w-[220px] flex-1 rounded-md border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 py-1.5 text-[13px] outline-none focus:border-[var(--md-selected-border)]"
            >
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.displayName} &lt;{acc.email}&gt;
                </option>
              ))}
            </select>
            {isReplyLocked && (
              <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/10 px-2 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                <Lock className="h-3 w-3" />
                已默认匹配原收件邮箱
              </span>
            )}
          </div>

          {/* To */}
          <div className="flex items-center gap-2 border-b border-[var(--md-border)] pb-2">
            <span className="w-14 shrink-0 text-[12px] text-[var(--md-text-muted)]">收件人</span>
            <input
              type="text"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              placeholder="输入邮箱地址，多人请用逗号分隔"
              className="flex-1 bg-transparent py-1 text-[13px] outline-none"
            />
            <button
              type="button"
              onClick={() => setShowCcBcc((v) => !v)}
              className="text-[12px] text-[var(--md-selected-border)] hover:underline shrink-0"
            >
              {showCcBcc ? "隐藏抄送/密送" : "抄送 / 密送"}
            </button>
          </div>

          {showCcBcc && (
            <>
              <div className="flex items-center gap-2 border-b border-[var(--md-border)] pb-2">
                <span className="w-14 shrink-0 text-[12px] text-[var(--md-text-muted)]">抄送</span>
                <input
                  type="text"
                  value={cc}
                  onChange={(e) => setCc(e.target.value)}
                  placeholder="CC 地址（可选）"
                  className="flex-1 bg-transparent py-1 text-[13px] outline-none"
                />
              </div>
              <div className="flex items-center gap-2 border-b border-[var(--md-border)] pb-2">
                <span className="w-14 shrink-0 text-[12px] text-[var(--md-text-muted)]">密送</span>
                <input
                  type="text"
                  value={bcc}
                  onChange={(e) => setBcc(e.target.value)}
                  placeholder="BCC 地址（可选）"
                  className="flex-1 bg-transparent py-1 text-[13px] outline-none"
                />
              </div>
            </>
          )}

          {/* Subject */}
          <div className="flex items-center gap-2 border-b border-[var(--md-border)] pb-2">
            <span className="w-14 shrink-0 text-[12px] text-[var(--md-text-muted)]">主题</span>
            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="邮件主题"
              className="flex-1 bg-transparent py-1 text-[13px] font-medium outline-none"
            />
          </div>

          {/* Body */}
          <textarea
            value={textBody}
            onChange={(e) => setTextBody(e.target.value)}
            rows={10}
            placeholder="请输入邮件正文..."
            className="w-full resize-none rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] p-3 text-[13px] leading-relaxed outline-none focus:border-[var(--md-selected-border)]"
          />

          {/* Attachments */}
          <div className="rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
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
                  className="inline-flex items-center gap-1.5 rounded-md border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-1 text-[12px] font-medium hover:bg-[var(--md-surface-subtle)]"
                >
                  <Paperclip className="h-3.5 w-3.5" />
                  <span>添加附件</span>
                </button>
                <span className="text-[11px] text-[var(--md-text-muted)]">
                  单文件 ≤ 10MB，总计 ≤ 25MB，自动拦截 .exe / .bat / .js / .svg 等高风险格式
                </span>
              </div>
            </div>

            {files.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {files.map((file, idx) => (
                  <div
                    key={`${file.name}-${idx}`}
                    className="flex items-center gap-2 rounded-md border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-1 text-[12px]"
                  >
                    <span className="max-w-[180px] truncate">{file.name}</span>
                    <span className="text-[11px] text-[var(--md-text-muted)]">
                      {formatBytes(file.size)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setFiles(files.filter((_, i) => i !== idx))}
                      className="text-[var(--md-text-muted)] hover:text-rose-500"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {error && (
            <div className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-600 dark:text-rose-400">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[var(--md-border)] px-5 py-3">
          <span className="text-[11px] text-[var(--md-text-muted)]">
            快捷键：⌘ / Ctrl + Enter 立即发送
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={sending || savingDraft}
              onClick={() => void handleSaveDraftAndClose()}
              className="rounded-lg border border-[var(--md-border)] px-3.5 py-1.5 text-[13px] hover:bg-[var(--md-surface-subtle)] disabled:opacity-50"
            >
              {savingDraft ? "保存草稿中..." : "存为草稿并关闭"}
            </button>
            <button
              type="button"
              disabled={sending || accounts.length === 0}
              onClick={() => void handleSend()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--md-primary-bg)] px-4 py-1.5 text-[13px] font-medium text-[var(--md-primary-text)] hover:bg-[var(--md-primary-hover)] disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              <span>{sending ? "发送中..." : "发送邮件"}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
