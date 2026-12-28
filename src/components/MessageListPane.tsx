"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ClientMessageSummary } from "@/lib/client/api";
import { getTranslator } from "@/lib/client/i18n";
import { useMaildockPreferences } from "@/lib/client/preferences";
import type { Locale } from "@/lib/themes";
import { AccountBadge } from "./AccountBadge";
import {
  ArchiveIcon,
  CalendarIcon,
  CheckIcon,
  CheckSquareIcon,
  ClockIcon,
  CloseIcon,
  FilterIcon,
  FolderIcon,
  LayersIcon,
  LoaderIcon,
  MailIcon,
  MailOpenIcon,
  PaperclipIcon,
  PlusIcon,
  RefreshIcon,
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
  hasMore = false,
  loadingMore = false,
  mobileVisible = true,
  filterMenuOpen,
  onFilterMenuOpenChange,
  onClearAccountFilter,
  onOpenWizard,
  onChangeQuickFilter,
  onChangeGroupMode,
  onLoadOlder,
  onLoadMore,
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
  hasMore?: boolean;
  loadingMore?: boolean;
  mobileVisible?: boolean;
  filterMenuOpen?: boolean;
  onFilterMenuOpenChange?: (open: boolean) => void;
  onClearAccountFilter: () => void;
  onOpenWizard: () => void;
  onChangeQuickFilter: (f: ListQuickFilter) => void;
  onChangeGroupMode: (m: ListGroupMode) => void;
  onLoadOlder?: () => void;
  onLoadMore?: () => void;
  onSelectMessage: (msg: ClientMessageSummary) => void;
  onToggleCheck: (id: string) => void;
  onToggleCheckAll: () => void;
  onBatchAction: (action: "markRead" | "markUnread" | "archive" | "moveToTrash") => void;
  onToggleStar: (msg: ClientMessageSummary) => void;
}) {
  const { locale } = useMaildockPreferences();
  const tr = getTranslator(locale);
  const allChecked = messages.length > 0 && messages.every((m) => checkedIds.has(m.id));
  const listScrollRef = useRef<HTMLDivElement>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement>(null);
  const filterMenuRef = useRef<HTMLDivElement>(null);
  const [internalFilterOpen, setInternalFilterOpen] = useState(false);

  const isFilterMenuOpen = filterMenuOpen ?? internalFilterOpen;
  const setFilterMenuOpen = useCallback(
    (open: boolean) => {
      if (onFilterMenuOpenChange) {
        onFilterMenuOpenChange(open);
      } else {
        setInternalFilterOpen(open);
      }
    },
    [onFilterMenuOpenChange]
  );

  useEffect(() => {
    if (!isFilterMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (!filterMenuRef.current?.contains(e.target as Node)) {
        setFilterMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setFilterMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [isFilterMenuOpen, setFilterMenuOpen]);

  useEffect(() => {
    if (!hasMore || loadingMore || loading || !onLoadMore) return;
    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          onLoadMore();
        }
      },
      {
        root: listScrollRef.current,
        rootMargin: "160px 0px",
        threshold: 0.01,
      }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, loading, loadingMore, onLoadMore]);

  return (
    <section
      className={`${
        mobileVisible ? "flex" : "hidden md:flex"
      } w-full min-w-0 shrink-0 flex-col border-[var(--md-border)] bg-[var(--md-list)] md:w-[300px] md:border-r lg:w-[344px]`}
    >
      {/* Single-Row Minimal List Header (~46px default) + Conditional Active Filter / Batch Bars */}
      <div className="relative z-20 border-b border-[var(--md-border)] px-3 py-1.5 md:px-3.5 md:py-2">
        <div className="flex min-h-[30px] items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleCheckAll}
              title={allChecked ? tr("list.unselectAll") : tr("list.selectAll")}
              aria-label={allChecked ? tr("list.unselectAll") : tr("list.selectAll")}
              className="-ml-2 inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-[var(--md-text-3)] transition hover:text-[var(--md-text)] md:ml-0 md:min-h-[28px] md:min-w-[28px]"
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
            <span
              aria-label={`${total} ${tr("list.countUnit")}`}
              className="shrink-0 tabular-nums text-[0.75rem] text-[var(--md-text-3)]"
            >
              · {total}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {hasAccountFilter && (
              <button
                type="button"
                onClick={onClearAccountFilter}
                className="inline-flex min-h-[44px] items-center rounded-md px-2 text-[0.6875rem] font-medium text-[var(--md-accent)] transition hover:bg-[var(--md-selected)] md:min-h-[28px] md:px-1.5 md:py-0.5"
              >
                {tr("list.allAccounts")}
              </button>
            )}

            {/* Filter & View Popover Trigger */}
            <div ref={filterMenuRef} className="relative">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={isFilterMenuOpen}
                aria-label={tr("list.filterViewAria")}
                title={tr("list.filterViewAria")}
                onClick={() => setFilterMenuOpen(!isFilterMenuOpen)}
                className={`relative -mr-1.5 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg transition md:mr-0 md:min-h-[28px] md:min-w-[28px] ${
                  quickFilter !== "all" || isFilterMenuOpen
                    ? "bg-[var(--md-selected)] text-[var(--md-accent)]"
                    : "text-[var(--md-text-2)] hover:bg-[var(--md-hover)] hover:text-[var(--md-text)]"
                }`}
              >
                <FilterIcon className="h-3.5 w-3.5" />
                {quickFilter !== "all" && (
                  <span
                    aria-hidden="true"
                    className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-[var(--md-accent)] md:right-1 md:top-1"
                  />
                )}
              </button>

              {isFilterMenuOpen && (
                <div
                  role="menu"
                  aria-label={tr("list.filterViewAria")}
                  style={{ boxShadow: "var(--md-shadow-popover)" }}
                  className="md-glass-panel absolute right-0 top-full z-40 mt-1.5 max-h-[calc(100vh-8rem)] w-60 max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-[14px] p-1.5"
                >
                  {/* Filter Scope */}
                  <div className="px-2.5 pb-1 pt-1 text-[0.6875rem] font-semibold text-[var(--md-text-3)]">
                    {tr("list.filterSection")}
                  </div>
                  <div className="space-y-0.5">
                    {(
                      [
                        { id: "all", label: tr("list.filterAll") },
                        { id: "unread", label: tr("list.filterUnread") },
                        { id: "attachments", label: tr("list.filterAttachments") },
                      ] as const
                    ).map((item) => {
                      const selected = quickFilter === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={selected}
                          onClick={() => {
                            onChangeQuickFilter(item.id);
                            setFilterMenuOpen(false);
                          }}
                          className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-[0.75rem] transition md:min-h-[30px] ${
                            selected
                              ? "bg-[var(--md-selected)] font-medium text-[var(--md-text)]"
                              : "text-[var(--md-text)] hover:bg-[var(--md-hover)]"
                          }`}
                        >
                          <span>{item.label}</span>
                          {selected && <CheckIcon className="h-3.5 w-3.5 text-[var(--md-accent)]" />}
                        </button>
                      );
                    })}
                  </div>

                  {/* Group Mode */}
                  <div className="my-1 border-t border-[var(--md-border-soft)] pt-1">
                    <div className="px-2.5 pb-1 pt-0.5 text-[0.6875rem] font-semibold text-[var(--md-text-3)]">
                      {tr("list.viewSection")}
                    </div>
                    <div className="space-y-0.5">
                      {(
                        [
                          { id: "thread", label: tr("list.modeThread"), icon: LayersIcon },
                          { id: "message", label: tr("list.modeMessage"), icon: MailIcon },
                        ] as const
                      ).map((mode) => {
                        const selected = groupMode === mode.id;
                        const ModeIcon = mode.icon;
                        return (
                          <button
                            key={mode.id}
                            type="button"
                            role="menuitemradio"
                            aria-checked={selected}
                            onClick={() => {
                              onChangeGroupMode(mode.id);
                              setFilterMenuOpen(false);
                            }}
                            className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-[0.75rem] transition md:min-h-[30px] ${
                              selected
                                ? "bg-[var(--md-selected)] font-medium text-[var(--md-text)]"
                                : "text-[var(--md-text)] hover:bg-[var(--md-hover)]"
                            }`}
                          >
                            <span className="flex items-center gap-2">
                              <ModeIcon className="h-3.5 w-3.5 text-[var(--md-text-2)]" />
                              <span>{mode.label}</span>
                            </span>
                            {selected && (
                              <CheckIcon className="h-3.5 w-3.5 text-[var(--md-accent)]" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Backfill Older History */}
                  {accountsCount > 0 && onLoadOlder && (
                    <div className="mt-1 border-t border-[var(--md-border-soft)] pt-1">
                      <button
                        type="button"
                        role="menuitem"
                        disabled={loadingOlder}
                        title={tr("list.loadOlderTitle")}
                        onClick={() => {
                          setFilterMenuOpen(false);
                          onLoadOlder();
                        }}
                        className="flex min-h-[44px] w-full items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-[0.75rem] text-[var(--md-text)] transition hover:bg-[var(--md-hover)] disabled:opacity-50 md:min-h-[30px]"
                      >
                        {loadingOlder ? (
                          <LoaderIcon className="h-3.5 w-3.5 shrink-0 text-[var(--md-accent)]" />
                        ) : (
                          <RefreshIcon className="h-3.5 w-3.5 shrink-0 text-[var(--md-text-2)]" />
                        )}
                        <span className="truncate">
                          {loadingOlder ? tr("list.loadingOlder") : tr("list.loadOlder")}
                        </span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Conditional Active Filter Status Bar */}
        {quickFilter !== "all" && checkedIds.size === 0 && (
          <div className="mt-1.5 flex items-center justify-between gap-2 rounded-[10px] bg-[var(--md-selected)] px-2.5 py-0.5 text-[0.75rem]">
            <span className="truncate font-medium text-[var(--md-text)]">
              {tr("list.activeFilterPrefix")}
              {quickFilter === "unread"
                ? tr("list.filterUnread")
                : tr("list.filterAttachments")}
            </span>
            <button
              type="button"
              onClick={() => onChangeQuickFilter("all")}
              aria-label={tr("list.clearFilter")}
              title={tr("list.clearFilter")}
              className="-mr-1.5 inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-md text-[var(--md-text-2)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)] md:mr-0 md:min-h-[28px] md:min-w-[28px]"
            >
              <CloseIcon className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Conditional Batch Action Bar */}
        {checkedIds.size > 0 && (
          <div className="mt-1.5 flex items-center justify-between rounded-[10px] border border-[var(--md-selected-bar)]/40 bg-[var(--md-selected)] px-2.5 py-1 text-[0.6875rem]">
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
        )}
      </div>

      {/* Scrollable Message Rows */}
      <div
        ref={listScrollRef}
        className="flex-1 divide-y divide-[var(--md-border-soft)] overflow-y-auto overflow-x-hidden pb-[calc(env(safe-area-inset-bottom)+6rem)] md:pb-0"
      >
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

        {/* Pagination Footer: IntersectionObserver sentinel + Load More + Fetch Older from Server */}
        {messages.length > 0 && (
          <div className="space-y-2 px-3.5 py-3">
            {hasMore ? (
              <div className="space-y-1.5">
                <div ref={loadMoreSentinelRef} aria-hidden="true" className="h-1 w-full" />
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => onLoadMore?.()}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-[10px] border border-[var(--md-border)] bg-[var(--md-surface)] px-3 py-2 text-[0.75rem] font-medium text-[var(--md-text)] transition hover:bg-[var(--md-hover)] disabled:opacity-60"
                >
                  {loadingMore && <LoaderIcon className="h-3.5 w-3.5" />}
                  <span className="tabular-nums">
                    {loadingMore
                      ? tr("list.loadingMore")
                      : locale === "en"
                        ? `${tr("list.loadMore")} (${tr("list.shownPrefix")} ${messages.length} / ${Math.max(total, messages.length)})`
                        : `${tr("list.loadMore")}（${tr("list.shownPrefix")} ${messages.length} / ${Math.max(total, messages.length)}）`}
                  </span>
                </button>
              </div>
            ) : (
              total > 0 && (
                <div className="py-1 text-center tabular-nums text-[0.6875rem] text-[var(--md-text-3)]">
                  {tr("list.allShownPrefix")} {messages.length} / {Math.max(total, messages.length)}{" "}
                  {tr("list.allShownSuffix")}
                </div>
              )
            )}

            {accountsCount > 0 && onLoadOlder && (
              <button
                type="button"
                disabled={loadingOlder}
                onClick={onLoadOlder}
                title={tr("list.loadOlderTitle")}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-[10px] px-3 py-1.5 text-[0.75rem] font-medium text-[var(--md-text-2)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)] disabled:opacity-50 md:min-h-[32px]"
              >
                {loadingOlder ? (
                  <LoaderIcon className="h-3.5 w-3.5" />
                ) : (
                  <RefreshIcon className="h-3.5 w-3.5" />
                )}
                <span>{loadingOlder ? tr("list.loadingOlder") : tr("list.loadOlder")}</span>
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
