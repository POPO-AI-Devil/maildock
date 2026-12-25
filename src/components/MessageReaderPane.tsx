"use client";

import { useState, type RefObject } from "react";
import {
  Archive,
  Code2,
  Download,
  FileText,
  Lock,
  Mail,
  MailOpen,
  Paperclip,
  Reply,
  ReplyAll,
  Send,
  ShieldAlert,
  Star,
  Trash2,
} from "lucide-react";
import type { ClientMessageDetail } from "@/lib/client/api";
import { AccountBadge, AccountDot } from "./AccountBadge";

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function MessageReaderPane({
  detail,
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
  loading: boolean;
  isDark: boolean;
  quickReplyText: string;
  quickReplySending: boolean;
  quickReplyRef: RefObject<HTMLTextAreaElement | null>;
  onChangeQuickReply: (val: string) => void;
  onSendQuickReply: () => void;
  onExpandReply: (replyAll: boolean) => void;
  onAction: (action: { isRead?: boolean; isStarred?: boolean; archive?: boolean; trash?: boolean }) => void;
  onLoadRemoteImages: () => void;
  onContinueDraft: (detail: ClientMessageDetail) => void;
}) {
  const [viewMode, setViewMode] = useState<"html" | "text">("html");

  if (loading) {
    return (
      <main className="flex flex-1 items-center justify-center bg-[var(--md-surface)] text-[13px] text-[var(--md-text-muted)]">
        正在安全解析与消毒邮件内容...
      </main>
    );
  }

  if (!detail) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center bg-[var(--md-surface)] p-8 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--md-border)] bg-[var(--md-bg)]">
          <Mail className="h-5 w-5 text-[var(--md-text-muted)]" />
        </div>
        <h3 className="mt-3 text-[14px] font-semibold">选择一封邮件开始阅读</h3>
        <p className="mt-1 max-w-sm text-[12px] text-[var(--md-text-muted)]">
          HTML 邮件将在严格消毒 + 沙箱 iframe 中隔离渲染，默认阻止远程图片追踪像素；按{" "}
          <kbd className="rounded border border-[var(--md-border)] px-1 font-mono text-[11px]">j</kbd> /{" "}
          <kbd className="rounded border border-[var(--md-border)] px-1 font-mono text-[11px]">k</kbd> 切换邮件，按{" "}
          <kbd className="rounded border border-[var(--md-border)] px-1 font-mono text-[11px]">?</kbd> 查看全部快捷键。
        </p>
      </main>
    );
  }

  const formattedDate = new Date(detail.dateMs).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  const isDraft = detail.folderRole === "drafts";

  return (
    <main className="flex flex-1 min-w-0 flex-col bg-[var(--md-surface)]">
      {/* Top Action Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--md-border)] px-5 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {isDraft ? (
            <button
              type="button"
              onClick={() => onContinueDraft(detail)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--md-primary-bg)] px-3 py-1 text-[12px] font-medium text-[var(--md-primary-text)] hover:bg-[var(--md-primary-hover)]"
            >
              <span>继续编辑草稿</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onAction({ archive: true })}
                title="归档 (E)"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--md-border)] px-2.5 py-1 text-[12px] hover:bg-[var(--md-surface-subtle)]"
              >
                <Archive className="h-3.5 w-3.5" />
                <span>归档</span>
                <kbd className="text-[10px] text-[var(--md-text-muted)] font-mono">E</kbd>
              </button>

              <button
                type="button"
                onClick={() => onAction({ isRead: !detail.isRead })}
                title="切换已读/未读 (U)"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--md-border)] px-2.5 py-1 text-[12px] hover:bg-[var(--md-surface-subtle)]"
              >
                {detail.isRead ? (
                  <Mail className="h-3.5 w-3.5" />
                ) : (
                  <MailOpen className="h-3.5 w-3.5" />
                )}
                <span>{detail.isRead ? "标为未读" : "标为已读"}</span>
                <kbd className="text-[10px] text-[var(--md-text-muted)] font-mono">U</kbd>
              </button>

              <button
                type="button"
                onClick={() => onAction({ isStarred: !detail.isStarred })}
                title="星标 (S)"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--md-border)] px-2.5 py-1 text-[12px] hover:bg-[var(--md-surface-subtle)]"
              >
                <Star
                  className={`h-3.5 w-3.5 ${
                    detail.isStarred ? "fill-amber-400 text-amber-400" : ""
                  }`}
                />
                <span>{detail.isStarred ? "已星标" : "星标"}</span>
                <kbd className="text-[10px] text-[var(--md-text-muted)] font-mono">S</kbd>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => onAction({ trash: true })}
            title="移至回收站 / 删除 (#)"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--md-border)] px-2.5 py-1 text-[12px] text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>{detail.folderRole === "trash" || isDraft ? "彻底删除" : "回收站"}</span>
            <kbd className="text-[10px] opacity-70 font-mono">#</kbd>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {!isDraft && (
            <>
              <button
                type="button"
                onClick={() => onExpandReply(false)}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--md-border)] px-2.5 py-1 text-[12px] hover:bg-[var(--md-surface-subtle)]"
              >
                <Reply className="h-3.5 w-3.5" />
                <span>回复</span>
              </button>
              <button
                type="button"
                onClick={() => onExpandReply(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--md-border)] px-2.5 py-1 text-[12px] hover:bg-[var(--md-surface-subtle)]"
              >
                <ReplyAll className="h-3.5 w-3.5" />
                <span>全部回复</span>
              </button>
            </>
          )}

          <div className="flex items-center rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setViewMode("html")}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium ${
                viewMode === "html"
                  ? "bg-[var(--md-surface)] shadow-sm text-[var(--md-text)]"
                  : "text-[var(--md-text-muted)]"
              }`}
            >
              <Code2 className="h-3 w-3" />
              <span>安全 HTML</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode("text")}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium ${
                viewMode === "text"
                  ? "bg-[var(--md-surface)] shadow-sm text-[var(--md-text)]"
                  : "text-[var(--md-text-muted)]"
              }`}
            >
              <FileText className="h-3 w-3" />
              <span>纯文本</span>
            </button>
          </div>
        </div>
      </div>

      {/* Email Header + Remote Resource Banner + Body + Attachments */}
      <div className="flex flex-1 min-h-0 flex-col overflow-y-auto px-6 py-4 space-y-4">
        {/* Header Metadata */}
        <div className="space-y-2.5 border-b border-[var(--md-border)] pb-4">
          <div className="flex items-start justify-between gap-3">
            <h1 className="text-[18px] font-semibold leading-snug">{detail.subject}</h1>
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
                  <span className="ml-1.5 text-[var(--md-text-muted)]">
                    &lt;{detail.fromAddress}&gt;
                  </span>
                )}
              </div>
              <div className="text-[11.5px] text-[var(--md-text-muted)]">
                收件人：
                {detail.to.map((t) => (t.name ? `${t.name} <${t.address}>` : t.address)).join("，") ||
                  detail.accountEmail}
                {detail.cc.length > 0 && (
                  <span className="ml-3">
                    抄送：{detail.cc.map((c) => c.address).join("，")}
                  </span>
                )}
              </div>
            </div>
            <span className="text-[12px] tabular-nums text-[var(--md-text-muted)]">
              {formattedDate}
            </span>
          </div>
        </div>

        {/* Remote resource blocking privacy bar */}
        {detail.blockedRemoteCount > 0 && !detail.allowRemoteImages && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 text-[12px] text-amber-800 dark:text-amber-300">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              <span>
                默认拦截远程图片与追踪像素（已安全阻止 {detail.blockedRemoteCount} 处外部资源加载与 SSRF 探测）。
              </span>
            </div>
            <button
              type="button"
              onClick={onLoadRemoteImages}
              className="rounded-md border border-amber-600/30 bg-white/80 px-2.5 py-1 text-[11.5px] font-medium text-amber-900 hover:bg-white dark:bg-amber-950/50 dark:text-amber-200"
            >
              加载此封图片
            </button>
          </div>
        )}

        {/* Sandboxed Body */}
        {viewMode === "html" ? (
          <div className="min-h-[260px] flex-1 overflow-hidden rounded-xl border border-[var(--md-border)] bg-white">
            <iframe
              key={`${detail.id}-${detail.allowRemoteImages ? "remote" : "safe"}`}
              title="安全沙箱邮件正文"
              sandbox="allow-popups allow-popups-to-escape-sandbox"
              src={`/api/messages/${encodeURIComponent(detail.id)}/body?allowRemote=${
                detail.allowRemoteImages ? "1" : "0"
              }`}
              className="h-full min-h-[280px] w-full border-0 bg-white"
            />
          </div>
        ) : (
          <pre className="flex-1 whitespace-pre-wrap rounded-xl border border-[var(--md-border)] bg-[var(--md-bg)] p-4 font-sans text-[13px] leading-relaxed text-[var(--md-text)]">
            {detail.textBody || "（无纯文本正文内容）"}
          </pre>
        )}

        {/* Attachments Section */}
        {detail.attachments.length > 0 && (
          <div className="space-y-2 border-t border-[var(--md-border)] pt-3">
            <div className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--md-text-secondary)]">
              <Paperclip className="h-3.5 w-3.5" />
              <span>附件 ({detail.attachments.length})</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {detail.attachments.map((att) =>
                att.isBlocked ? (
                  <div
                    key={att.id}
                    className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-700 dark:text-rose-300"
                    title={att.blockReason || "已拦截"}
                  >
                    <ShieldAlert className="h-4 w-4 shrink-0" />
                    <div className="min-w-0">
                      <div className="max-w-[200px] truncate font-medium">{att.filename}</div>
                      <div className="text-[11px] opacity-85">
                        已拦截下载 · {att.blockReason || "高风险类型"}
                      </div>
                    </div>
                  </div>
                ) : (
                  <a
                    key={att.id}
                    href={`/api/messages/${detail.id}/attachments/${att.id}`}
                    download={att.filename}
                    className="flex items-center gap-2.5 rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-2 text-[12px] transition hover:border-[var(--md-selected-border)]"
                  >
                    <Download className="h-4 w-4 shrink-0 text-[var(--md-selected-border)]" />
                    <div className="min-w-0">
                      <div className="max-w-[200px] truncate font-medium">{att.filename}</div>
                      <div className="text-[11px] text-[var(--md-text-muted)]">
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

      {/* Persistent Quick Reply Bar (Anti-misaddressing reminder) */}
      {!isDraft && (
        <div className="border-t border-[var(--md-border)] bg-[var(--md-bg)] px-5 py-3">
          <div className="mb-2 flex items-center justify-between gap-2 text-[11.5px]">
            <div className="flex items-center gap-1.5 text-[var(--md-text-secondary)]">
              <Lock className="h-3.5 w-3.5 text-emerald-600" />
              <AccountDot colorKey={detail.accountBadgeColor} isDark={isDark} size={7} />
              <span>
                回复将自动使用 <strong className="text-[var(--md-text)]">{detail.accountEmail}</strong>（防发错邮箱）
              </span>
            </div>
            <button
              type="button"
              onClick={() => onExpandReply(false)}
              className="text-[var(--md-selected-border)] hover:underline"
            >
              展开完整编辑 / 添加附件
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
              placeholder={`快捷回复给 ${detail.fromAddress || "发件人"}...（按 r 聚焦，⌘+Enter 发送）`}
              className="flex-1 resize-none rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-3 py-2 text-[12.5px] outline-none focus:border-[var(--md-selected-border)]"
            />
            <button
              type="button"
              disabled={quickReplySending || !quickReplyText.trim()}
              onClick={onSendQuickReply}
              className="inline-flex h-[38px] shrink-0 items-center gap-1.5 rounded-lg bg-[var(--md-primary-bg)] px-3.5 text-[12.5px] font-medium text-[var(--md-primary-text)] hover:bg-[var(--md-primary-hover)] disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              <span>{quickReplySending ? "发送中" : "发送"}</span>
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
