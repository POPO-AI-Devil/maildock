"use client";

import { Archive, CheckSquare, MailOpen, Paperclip, Square, Star, Trash2 } from "lucide-react";
import type { ClientMessageSummary } from "@/lib/client/api";
import { AccountBadge } from "./AccountBadge";

export type ListQuickFilter = "all" | "unread" | "attachments";

function formatMailTime(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();

  if (sameDay) {
    return d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
  }
  const sameYear = d.getFullYear() === now.getFullYear();
  if (sameYear) {
    return `${d.getMonth() + 1}月${d.getDate()}日`;
  }
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

export function MessageListPane({
  title,
  messages,
  total,
  loading,
  selectedId,
  checkedIds,
  quickFilter,
  isDark,
  accountsCount,
  hasAccountFilter,
  onClearAccountFilter,
  onOpenWizard,
  onChangeQuickFilter,
  onSelectMessage,
  onToggleCheck,
  onToggleCheckAll,
  onBatchAction,
  onToggleStar,
}: {
  title: string;
  messages: ClientMessageSummary[];
  total: number;
  loading: boolean;
  selectedId: string | null;
  checkedIds: Set<string>;
  quickFilter: ListQuickFilter;
  isDark: boolean;
  accountsCount: number;
  hasAccountFilter: boolean;
  onClearAccountFilter: () => void;
  onOpenWizard: () => void;
  onChangeQuickFilter: (f: ListQuickFilter) => void;
  onSelectMessage: (msg: ClientMessageSummary) => void;
  onToggleCheck: (id: string) => void;
  onToggleCheckAll: () => void;
  onBatchAction: (action: "markRead" | "markUnread" | "archive" | "moveToTrash") => void;
  onToggleStar: (msg: ClientMessageSummary) => void;
}) {
  const allChecked = messages.length > 0 && messages.every((m) => checkedIds.has(m.id));

  return (
    <section className="flex w-[320px] shrink-0 flex-col border-r border-[var(--md-border)] bg-[var(--md-bg)] lg:w-[344px]">
      {/* List header + quick filters */}
      <div className="border-b border-[var(--md-border)] px-3.5 py-2.5 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onToggleCheckAll}
              title={allChecked ? "取消全选" : "全选当前列表"}
              className="text-[var(--md-text-muted)] hover:text-[var(--md-text)]"
            >
              {allChecked ? (
                <CheckSquare className="h-4 w-4 text-[var(--md-selected-border)]" />
              ) : (
                <Square className="h-4 w-4" />
              )}
            </button>
            <h2 className="truncate text-[13px] font-semibold">{title}</h2>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {hasAccountFilter && (
              <button
                type="button"
                onClick={onClearAccountFilter}
                className="rounded px-1.5 py-0.5 text-[11px] text-[var(--md-selected-border)] hover:bg-[var(--md-selected-bg)]"
              >
                全部账号
              </button>
            )}
            <span className="text-[11px] text-[var(--md-text-muted)]">
              {total} 封
            </span>
          </div>
        </div>

        {checkedIds.size > 0 ? (
          <div className="flex items-center justify-between rounded-lg border border-[var(--md-selected-border)]/40 bg-[var(--md-selected-bg)] px-2.5 py-1.5 text-[11px]">
            <span className="font-semibold text-[var(--md-selected-border)]">
              已选 {checkedIds.size} 封
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onBatchAction("markRead")}
                title="批量标为已读"
                className="rounded px-1.5 py-0.5 hover:bg-black/5 dark:hover:bg-white/10"
              >
                <MailOpen className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onBatchAction("archive")}
                title="批量归档"
                className="rounded px-1.5 py-0.5 hover:bg-black/5 dark:hover:bg-white/10"
              >
                <Archive className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onBatchAction("moveToTrash")}
                title="批量移至回收站"
                className="rounded px-1.5 py-0.5 text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-1.5">
            {(
              [
                { id: "all", label: "全部" },
                { id: "unread", label: "仅未读" },
                { id: "attachments", label: "带附件" },
              ] as const
            ).map((chip) => {
              const active = quickFilter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => onChangeQuickFilter(chip.id)}
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition ${
                    active
                      ? "bg-[var(--md-primary-bg)] text-[var(--md-primary-text)]"
                      : "bg-[var(--md-surface-subtle)] text-[var(--md-text-secondary)] hover:text-[var(--md-text)]"
                  }`}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Scrollable Message Rows */}
      <div className="flex-1 overflow-y-auto divide-y divide-[var(--md-border)]">
        {loading && messages.length === 0 ? (
          <div className="p-6 text-center text-[12px] text-[var(--md-text-muted)]">
            正在加载邮件...
          </div>
        ) : messages.length === 0 ? (
          <div className="p-8 text-center space-y-2.5">
            <div className="text-[13px] font-medium text-[var(--md-text-secondary)]">
              {accountsCount === 0 ? "尚未绑定任何邮箱账号" : "当前视图暂无邮件"}
            </div>
            <p className="text-[11px] text-[var(--md-text-muted)]">
              {accountsCount === 0
                ? "支持网易 163、Gmail、QQ 邮箱一键预设与授权码加密托管"
                : "可尝试切换筛选条件、点击右上角同步或添加邮箱账号"}
            </p>
            {accountsCount === 0 && (
              <button
                type="button"
                onClick={onOpenWizard}
                className="inline-flex items-center rounded-lg bg-[var(--md-primary-bg)] px-3.5 py-1.5 text-[12px] font-medium text-[var(--md-primary-text)] hover:bg-[var(--md-primary-hover)]"
              >
                + 添加第一个邮箱
              </button>
            )}
          </div>
        ) : (
          messages.map((msg) => {
            const selected = msg.id === selectedId;
            const checked = checkedIds.has(msg.id);
            const senderLabel = msg.fromName || msg.fromAddress || "未知发件人";

            return (
              <div
                key={msg.id}
                onClick={() => onSelectMessage(msg)}
                className={`group relative cursor-pointer border-l-[3px] px-3 py-2.5 transition ${
                  selected
                    ? "border-l-[var(--md-selected-border)] bg-[var(--md-selected-bg)]"
                    : "border-l-transparent hover:bg-[var(--md-surface-subtle)]/70"
                }`}
              >
                {/* Row 1: checkbox / unread dot / sender / date */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleCheck(msg.id);
                      }}
                      className={`shrink-0 ${
                        checked
                          ? "text-[var(--md-selected-border)]"
                          : "text-[var(--md-text-muted)] opacity-0 group-hover:opacity-100"
                      }`}
                      aria-label="选择邮件"
                    >
                      {checked ? (
                        <CheckSquare className="h-3.5 w-3.5" />
                      ) : (
                        <Square className="h-3.5 w-3.5" />
                      )}
                    </button>

                    {!msg.isRead && (
                      <span
                        className="h-2 w-2 shrink-0 rounded-full bg-[var(--md-selected-border)]"
                        title="未读"
                      />
                    )}
                    <span
                      className={`truncate text-[13px] ${
                        msg.isRead
                          ? "font-normal text-[var(--md-text-secondary)]"
                          : "font-semibold text-[var(--md-text)]"
                      }`}
                    >
                      {senderLabel}
                    </span>
                  </div>

                  <span className="shrink-0 text-[11px] tabular-nums text-[var(--md-text-muted)]">
                    {formatMailTime(msg.dateMs)}
                  </span>
                </div>

                {/* Row 2: subject + icons */}
                <div className="mt-1 flex items-center justify-between gap-2 pl-5">
                  <span
                    className={`truncate text-[12.5px] ${
                      msg.isRead
                        ? "font-normal text-[var(--md-text)]"
                        : "font-semibold text-[var(--md-text)]"
                    }`}
                  >
                    {msg.subject}
                  </span>

                  <div className="flex items-center gap-1 shrink-0">
                    {msg.hasAttachments && (
                      <Paperclip className="h-3 w-3 text-[var(--md-text-muted)]" />
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleStar(msg);
                      }}
                      className="rounded p-0.5 hover:bg-black/5 dark:hover:bg-white/10"
                      aria-label={msg.isStarred ? "取消星标" : "加星标"}
                    >
                      <Star
                        className={`h-3.5 w-3.5 ${
                          msg.isStarred
                            ? "fill-amber-400 text-amber-400"
                            : "text-[var(--md-text-muted)] opacity-0 group-hover:opacity-100"
                        }`}
                      />
                    </button>
                  </div>
                </div>

                {/* Row 3: snippet + anti-collision colored account badge */}
                <div className="mt-1 flex items-center justify-between gap-2 pl-5">
                  <span className="truncate text-[11.5px] text-[var(--md-text-muted)]">
                    {msg.snippet || "（无正文摘要）"}
                  </span>
                  <AccountBadge
                    label={msg.accountDisplayName || msg.accountEmail}
                    colorKey={msg.accountBadgeColor}
                    isDark={isDark}
                  />
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
