"use client";

import type { ClientMessageSummary } from "@/lib/client/api";
import { getTranslator } from "@/lib/client/i18n";
import { useMaildockPreferences } from "@/lib/client/preferences";
import type { Locale } from "@/lib/themes";
import { AccountBadge } from "./AccountBadge";
import {
  ArchiveIcon,
  CalendarIcon,
  CheckSquareIcon,
  ClockIcon,
  FolderIcon,
  LayersIcon,
  LoaderIcon,
  MailIcon,
  MailOpenIcon,
  PaperclipIcon,
  PlusIcon,
  SquareIcon,
  StarIcon,
  TrashIcon,
} from "./Icons";

export type ListQuickFilter = "all" | "unread" | "attachments";
export type ListGroupMode = "thread" | "message";

function formatMailTime(ts: number, locale: Locale): string {
  const d = new Date(ts);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();

  if (sameDay) {
    return d.toLocaleTimeString(locale === "en" ? "en-US" : "zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  }
  const sameYear = d.getFullYear() === now.getFullYear();
  if (sameYear) {
    if (locale === "en") {
      return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    }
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
  groupMode,
  isDark,
  accountsCount,
  hasAccountFilter,
  loadingOlder = false,
  mobileVisible = true,
  onClearAccountFilter,
  onOpenWizard,
  onChangeQuickFilter,
  onChangeGroupMode,
  onLoadOlder,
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
  groupMode: ListGroupMode;
  isDark: boolean;
  accountsCount: number;
  hasAccountFilter: boolean;
  loadingOlder?: boolean;
  mobileVisible?: boolean;
  onClearAccountFilter: () => void;
  onOpenWizard: () => void;
  onChangeQuickFilter: (f: ListQuickFilter) => void;
  onChangeGroupMode: (m: ListGroupMode) => void;
  onLoadOlder?: () => void;
  onSelectMessage: (msg: ClientMessageSummary) => void;
  onToggleCheck: (id: string) => void;
  onToggleCheckAll: () => void;
  onBatchAction: (action: "markRead" | "markUnread" | "archive" | "moveToTrash") => void;
  onToggleStar: (msg: ClientMessageSummary) => void;
}) {
  const { locale } = useMaildockPreferences();
  const tr = getTranslator(locale);
  const allChecked = messages.length > 0 && messages.every((m) => checkedIds.has(m.id));

  return (
    <section
      className={`${
        mobileVisible ? "flex" : "hidden md:flex"
      } w-full min-w-0 shrink-0 flex-col border-[var(--md-border)] bg-[var(--md-list)] md:w-[300px] md:border-r lg:w-[344px]`}
    >
      {/* List header + quick filters + thread/message toggle */}
      <div className="space-y-2 border-b border-[var(--md-border)] px-3.5 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={onToggleCheckAll}
              title={allChecked ? tr("list.unselectAll") : tr("list.selectAll")}
              aria-label={allChecked ? tr("list.unselectAll") : tr("list.selectAll")}
              className="-ml-2 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--md-text-3)] transition hover:text-[var(--md-text)] md:ml-0 md:min-h-[28px] md:min-w-[28px]"
            >
              {allChecked ? (
                <CheckSquareIcon className="h-4 w-4 text-[var(--md-selected-bar)]" />
              ) : (
                <SquareIcon className="h-4 w-4" />
              )}
            </button>
            <h2 className="truncate text-[0.8125rem] font-semibold tracking-apple text-[var(--md-text)]">
              {title}
            </h2>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {hasAccountFilter && (
              <button
                type="button"
                onClick={onClearAccountFilter}
                className="inline-flex min-h-[44px] items-center rounded-md px-2 text-[0.6875rem] font-medium text-[var(--md-accent)] transition hover:bg-[var(--md-selected)] md:min-h-[28px] md:px-1.5 md:py-0.5"
              >
                {tr("list.allAccounts")}
              </button>
            )}
            <span className="tabular-nums text-[var(--md-font-size-xs)] text-[var(--md-text-3)]">
              {total} {tr("list.countUnit")}
            </span>
          </div>
        </div>

        {/* Thread / Message view switch */}
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center rounded-[10px] border border-[var(--md-border)] bg-[var(--md-surface-2)] p-0.5 text-[0.6875rem]">
            <button
              type="button"
              onClick={() => onChangeGroupMode("thread")}
              aria-pressed={groupMode === "thread"}
              className={`inline-flex min-h-[44px] items-center gap-1 rounded-[8px] px-2.5 py-0.5 font-medium transition md:min-h-[28px] md:px-2 ${
                groupMode === "thread"
                  ? "bg-[var(--md-surface)] text-[var(--md-text)] shadow-xs"
                  : "text-[var(--md-text-3)] hover:text-[var(--md-text)]"
              }`}
            >
              <LayersIcon className="h-3 w-3" />
              <span>{tr("list.modeThread")}</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeGroupMode("message")}
              aria-pressed={groupMode === "message"}
              className={`inline-flex min-h-[44px] items-center gap-1 rounded-[8px] px-2.5 py-0.5 font-medium transition md:min-h-[28px] md:px-2 ${
                groupMode === "message"
                  ? "bg-[var(--md-surface)] text-[var(--md-text)] shadow-xs"
                  : "text-[var(--md-text-3)] hover:text-[var(--md-text)]"
              }`}
            >
              <MailIcon className="h-3 w-3" />
              <span>{tr("list.modeMessage")}</span>
            </button>
          </div>

          {accountsCount > 0 && onLoadOlder && (
            <button
              type="button"
              disabled={loadingOlder}
              onClick={onLoadOlder}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-[8px] px-2.5 py-0.5 text-[0.6875rem] font-medium text-[var(--md-text-2)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)] disabled:opacity-50 md:min-h-[28px] md:px-2"
            >
              {loadingOlder && <LoaderIcon className="h-3 w-3" />}
              <span>{loadingOlder ? tr("list.loadingOlder") : tr("list.loadOlder")}</span>
            </button>
          )}
        </div>

        {checkedIds.size > 0 ? (
          <div className="flex items-center justify-between rounded-[10px] border border-[var(--md-selected-bar)]/40 bg-[var(--md-selected)] px-2.5 py-1.5 text-[0.6875rem]">
            <span className="tabular-nums font-semibold text-[var(--md-text)]">
              {tr("list.selectedPrefix")} {checkedIds.size} {tr("list.countUnit")}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onBatchAction("markRead")}
                title={tr("list.batchMarkRead")}
                aria-label={tr("list.batchMarkRead")}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md px-1.5 py-0.5 text-[var(--md-text-2)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)] md:min-h-[28px] md:min-w-[28px]"
              >
                <MailOpenIcon className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onBatchAction("archive")}
                title={tr("list.batchArchive")}
                aria-label={tr("list.batchArchive")}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md px-1.5 py-0.5 text-[var(--md-text-2)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)] md:min-h-[28px] md:min-w-[28px]"
              >
                <ArchiveIcon className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onBatchAction("moveToTrash")}
                title={tr("list.batchTrash")}
                aria-label={tr("list.batchTrash")}
                style={{ color: "var(--md-danger-text)" }}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md px-1.5 py-0.5 transition hover:bg-[var(--md-danger-bg)] md:min-h-[28px] md:min-w-[28px]"
              >
                <TrashIcon className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 overflow-x-auto">
            {(
              [
                { id: "all", label: tr("list.filterAll") },
                { id: "unread", label: tr("list.filterUnread") },
                { id: "attachments", label: tr("list.filterAttachments") },
              ] as const
            ).map((chip) => {
              const active = quickFilter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => onChangeQuickFilter(chip.id)}
                  className={`inline-flex min-h-[44px] shrink-0 items-center rounded-full px-3 text-[0.75rem] font-medium transition md:min-h-[28px] md:px-2.5 md:py-0.5 md:text-[0.6875rem] ${
                    active
                      ? "bg-[var(--md-primary)] text-[var(--md-primary-fg)]"
                      : "bg-[var(--md-surface-2)] text-[var(--md-text-2)] hover:text-[var(--md-text)]"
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
      <div className="flex-1 divide-y divide-[var(--md-border-soft)] overflow-y-auto overflow-x-hidden pb-[calc(env(safe-area-inset-bottom)+6rem)] md:pb-0">
        {loading && messages.length === 0 ? (
          <div className="p-6 text-center text-[12px] text-[var(--md-text-3)]">
            {tr("list.loading")}
          </div>
        ) : messages.length === 0 ? (
          <div className="space-y-2.5 p-8 text-center">
            <div className="text-[13px] font-medium text-[var(--md-text-2)]">
              {accountsCount === 0
                ? tr("list.emptyNoAccountTitle")
                : tr("list.emptyNoMessagesTitle")}
            </div>
            <p className="text-[11px] text-[var(--md-text-3)]">
              {accountsCount === 0
                ? tr("list.emptyNoAccountDesc")
                : tr("list.emptyNoMessagesDesc")}
            </p>
            {accountsCount === 0 && (
              <button
                type="button"
                onClick={onOpenWizard}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-[10px] bg-[var(--md-primary)] px-4 py-1.5 text-[0.75rem] font-medium text-[var(--md-primary-fg)] transition hover:bg-[var(--md-primary-hover)] md:min-h-[32px] md:px-3.5"
              >
                <PlusIcon className="h-3.5 w-3.5" />
                <span>{tr("list.addFirstAccount")}</span>
              </button>
            )}
          </div>
        ) : (
          messages.map((msg) => {
            const selected = msg.id === selectedId;
            const checked = checkedIds.has(msg.id);
            const senderLabel = msg.fromName || msg.fromAddress || tr("common.unknownSender");
            const isUnread =
              groupMode === "thread" && msg.threadUnreadCount !== undefined
                ? msg.threadUnreadCount > 0
                : !msg.isRead;
            const threadCount = msg.threadCount ?? 1;

            return (
              <div
                key={msg.id}
                role="button"
                tabIndex={0}
                onClick={() => onSelectMessage(msg)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectMessage(msg);
                  }
                }}
                style={{
                  paddingTop: "var(--md-list-row-py)",
                  paddingBottom: "var(--md-list-row-py)",
                }}
                className={`group relative cursor-pointer border-l-[3px] px-3 transition focus-visible:-outline-offset-[3px] ${
                  selected
                    ? "border-l-[var(--md-selected-bar)] bg-[var(--md-selected)]"
                    : "border-l-transparent hover:bg-[var(--md-hover)]"
                }`}
              >
                {/* Row 1: checkbox / unread dot / sender / thread badge / date */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleCheck(msg.id);
                      }}
                      className={`md-touch-visible -ml-2 inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-md transition md:-ml-1 md:min-h-[28px] md:min-w-[28px] ${
                        checked
                          ? "text-[var(--md-selected-bar)] opacity-100"
                          : selected
                            ? "text-[var(--md-text-2)] opacity-100"
                            : "text-[var(--md-text-3)] opacity-55 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
                      }`}
                      aria-label={tr("list.selectMessage")}
                    >
                      {checked ? (
                        <CheckSquareIcon className="h-3.5 w-3.5" />
                      ) : (
                        <SquareIcon className="h-3.5 w-3.5" />
                      )}
                    </button>

                    {isUnread && (
                      <span
                        className="h-2 w-2 shrink-0 rounded-full bg-[var(--md-accent)]"
                        title={tr("list.unread")}
                      />
                    )}
                    <span
                      className={`truncate text-[var(--md-font-size-base)] ${
                        !isUnread
                          ? "font-normal text-[var(--md-text-2)]"
                          : "font-semibold text-[var(--md-text)]"
                      }`}
                    >
                      {senderLabel}
                    </span>
                    {groupMode === "thread" && threadCount > 1 && (
                      <span className="shrink-0 rounded-full border border-[var(--md-border)] bg-[var(--md-surface-2)] px-1.5 py-0 text-[0.6875rem] font-semibold tabular-nums text-[var(--md-text-2)]">
                        {threadCount}
                      </span>
                    )}
                  </div>

                  <span className="shrink-0 tabular-nums text-[var(--md-font-size-xs)] text-[var(--md-text-3)]">
                    {formatMailTime(msg.dateMs, locale)}
                  </span>
                </div>

                {/* Row 2: subject + icons */}
                <div className="mt-1 flex items-center justify-between gap-2 pl-5">
                  <span
                    className={`truncate text-[var(--md-font-size-sm)] ${
                      !isUnread
                        ? "font-normal text-[var(--md-text)]"
                        : "font-semibold text-[var(--md-text)]"
                    }`}
                  >
                    {msg.subject}
                  </span>

                  <div className="flex shrink-0 items-center gap-1">
                    {msg.snoozedUntil && (
                      <ClockIcon className="h-3.5 w-3.5 text-[var(--md-accent)]" />
                    )}
                    {msg.customFolder && (
                      <FolderIcon className="h-3.5 w-3.5 text-[var(--md-text-3)]" />
                    )}
                    {msg.hasIcs && (
                      <CalendarIcon className="h-3.5 w-3.5 text-[var(--md-accent)]" />
                    )}
                    {msg.hasAttachments && (
                      <PaperclipIcon className="h-3.5 w-3.5 text-[var(--md-text-3)]" />
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleStar(msg);
                      }}
                      className="-mr-2 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md p-0.5 transition hover:bg-[var(--md-hover)] md:-mr-1 md:min-h-[28px] md:min-w-[28px]"
                      aria-label={msg.isStarred ? tr("list.unstar") : tr("list.star")}
                    >
                      <StarIcon
                        filled={msg.isStarred}
                        style={msg.isStarred ? { color: "var(--md-star)" } : undefined}
                        className={`md-touch-visible h-3.5 w-3.5 transition-opacity ${
                          msg.isStarred
                            ? "opacity-100"
                            : selected
                              ? "text-[var(--md-text-2)] opacity-100"
                              : "text-[var(--md-text-3)] opacity-55 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
                        }`}
                      />
                    </button>
                  </div>
                </div>

                {/* Row 3: snippet + anti-collision colored account badge */}
                <div className="mt-1 flex items-center justify-between gap-2 pl-5">
                  <span className="truncate text-[var(--md-font-size-xs)] text-[var(--md-text-3)]">
                    {msg.snippet || tr("list.emptySnippet")}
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
