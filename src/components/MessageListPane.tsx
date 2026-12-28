"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { ClientMessageSummary } from "@/lib/client/api";
import { getTranslator } from "@/lib/client/i18n";
import { useMaildockPreferences } from "@/lib/client/preferences";
import type { Density, Locale } from "@/lib/themes";
import { AccountBadge } from "./AccountBadge";
import { AnchoredPopover } from "./AnchoredPopover";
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

export const MAILDOCK_DRAG_MIME = "application/x-maildock-message-ids";
export const MAX_DRAGGED_MESSAGE_IDS = 100;
const MAX_DRAG_PAYLOAD_CHARS = 32_768;
const MAX_SINGLE_ID_CHARS = 128;

const ESTIMATED_ROW_HEIGHT_BY_DENSITY: Record<Density, number> = {
  compact: 76,
  comfortable: 88,
  relaxed: 102,
};

function sanitizeMessageId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_SINGLE_ID_CHARS || /[\r\n\0]/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

/**
 * Resolves the batch of message IDs carried when dragging a row:
 * - If the dragged row is part of the current checked selection, carries all checked IDs.
 * - Otherwise carries only the dragged row's ID.
 */
export function resolveDraggedMessageIds(
  draggedId: string,
  checkedIds: ReadonlySet<string>
): string[] {
  const safeDraggedId = sanitizeMessageId(draggedId);
  if (!safeDraggedId) return [];

  if (checkedIds.has(safeDraggedId)) {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const id of checkedIds) {
      const safe = sanitizeMessageId(id);
      if (!safe || seen.has(safe)) continue;
      seen.add(safe);
      out.push(safe);
      if (out.length >= MAX_DRAGGED_MESSAGE_IDS) break;
    }
    return out.length > 0 ? out : [safeDraggedId];
  }

  return [safeDraggedId];
}

/**
 * Serializes message IDs into a deduplicated, bounded JSON array for HTML5 Drag-and-Drop.
 */
export function serializeDraggedMessageIds(ids: readonly string[]): string {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    const safe = sanitizeMessageId(id);
    if (!safe || seen.has(safe)) continue;
    seen.add(safe);
    out.push(safe);
    if (out.length >= MAX_DRAGGED_MESSAGE_IDS) break;
  }
  return JSON.stringify(out);
}

/**
 * Safely parses a `MAILDOCK_DRAG_MIME` payload into a validated, deduplicated array of IDs.
 * Rejects malformed JSON, non-arrays, control characters, oversized payloads, and excess items.
 */
export function parseDraggedMessageIds(raw: string | null | undefined): string[] {
  if (typeof raw !== "string") return [];
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_DRAG_PAYLOAD_CHARS) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return [];
  }

  if (!Array.isArray(parsed)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of parsed) {
    const safe = sanitizeMessageId(item);
    if (!safe || seen.has(safe)) continue;
    seen.add(safe);
    out.push(safe);
    if (out.length >= MAX_DRAGGED_MESSAGE_IDS) break;
  }
  return out;
}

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
  onDragMessagesStart,
  onDragMessagesEnd,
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
  onDragMessagesStart?: (ids: string[]) => void;
  onDragMessagesEnd?: () => void;
}) {
  const { locale, density } = useMaildockPreferences();
  const tr = getTranslator(locale);
  const allChecked = messages.length > 0 && messages.every((m) => checkedIds.has(m.id));
  const listScrollRef = useRef<HTMLDivElement>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement>(null);
  const filterMenuTriggerRef = useRef<HTMLButtonElement>(null);
  const [internalFilterOpen, setInternalFilterOpen] = useState(false);
  const [draggingIdSet, setDraggingIdSet] = useState<ReadonlySet<string> | null>(null);

  const estimatedRowHeight = ESTIMATED_ROW_HEIGHT_BY_DENSITY[density] ?? 88;
  // eslint-disable-next-line react-hooks/incompatible-library
  const rowVirtualizer = useVirtualizer({
    count: messages.length,
    getScrollElement: () => listScrollRef.current,
    estimateSize: () => estimatedRowHeight,
    overscan: 8,
    getItemKey: (index) => messages[index]?.id ?? index,
  });

  const prevDensityRef = useRef<Density>(density);
  useEffect(() => {
    if (prevDensityRef.current !== density) {
      prevDensityRef.current = density;
      rowVirtualizer.measure();
    }
  }, [density, rowVirtualizer]);

  const prevSelectedIdRef = useRef<string | null>(selectedId);
  useEffect(() => {
    if (!selectedId || selectedId === prevSelectedIdRef.current) {
      prevSelectedIdRef.current = selectedId;
      return;
    }
    prevSelectedIdRef.current = selectedId;
    const selectedIndex = messages.findIndex((m) => m.id === selectedId);
    if (selectedIndex >= 0) {
      rowVirtualizer.scrollToIndex(selectedIndex, { align: "auto" });
    }
  }, [messages, rowVirtualizer, selectedId]);

  const virtualItems = rowVirtualizer.getVirtualItems();
  const lastVirtualItemIndex =
    virtualItems.length > 0 ? virtualItems[virtualItems.length - 1]!.index : -1;

  useEffect(() => {
    if (!hasMore || loadingMore || loading || !onLoadMore) return;
    if (messages.length === 0 || lastVirtualItemIndex < 0) return;
    if (lastVirtualItemIndex >= messages.length - 5) {
      onLoadMore();
    }
  }, [hasMore, lastVirtualItemIndex, loading, loadingMore, messages.length, onLoadMore]);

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
  const closeFilterMenu = useCallback(() => setFilterMenuOpen(false), [setFilterMenuOpen]);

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
      } md-island-list max-md:rounded-none max-md:border-x-0 max-md:border-y-0 w-full min-w-0 shrink-0 flex-col overflow-hidden md:w-[300px] lg:w-[344px]`}
    >
      {/* Single-Row Minimal List Header (~46px default) + Conditional Active Filter / Batch Bars */}
      <div className="border-b border-[var(--md-border)] px-3 py-1.5 md:px-3.5 md:py-2">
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

            {/* Filter & View Popover Trigger (Portaled to document.body at z-40) */}
            <div className="relative">
              <button
                ref={filterMenuTriggerRef}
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

              <AnchoredPopover
                open={isFilterMenuOpen}
                triggerRef={filterMenuTriggerRef}
                onClose={closeFilterMenu}
                role="menu"
                ariaLabel={tr("list.filterViewAria")}
                widthClassName="w-60"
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
                    <div className="px-2.5 pb-1 pt-0.5 text-[0.6875rem] font-semibold text-[var(--md-text-3)]">
                      {tr("list.syncSection")}
                    </div>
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
              </AnchoredPopover>
            </div>
          </div>
        </div>

        {/* Conditional Active Filter Status Bar */}
        {quickFilter !== "all" && checkedIds.size === 0 && (
          <div className="mt-1.5 flex items-center justify-between gap-2 rounded-[10px] bg-[var(--md-glass-selected)] px-2.5 py-0.5 text-[0.75rem]">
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
              className="-mr-1.5 inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-md text-[var(--md-text-2)] transition hover:bg-[var(--md-glass-hover)] hover:text-[var(--md-text)] md:mr-0 md:min-h-[28px] md:min-w-[28px]"
            >
              <CloseIcon className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Conditional Batch Action Bar */}
        {checkedIds.size > 0 && (
          <div className="mt-1.5 flex items-center justify-between rounded-[10px] border border-[var(--md-selected-bar)]/40 bg-[var(--md-glass-selected)] px-2.5 py-1 text-[0.6875rem]">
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

      {/* Scrollable Virtualized Message Rows */}
      <div
        ref={listScrollRef}
        style={{ contain: "content" }}
        className="flex-1 overflow-y-auto overflow-x-hidden pb-[calc(env(safe-area-inset-bottom)+6rem)] md:pb-0"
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
          <div
            style={{
              height: `${rowVirtualizer.getTotalSize()}px`,
              width: "100%",
              position: "relative",
            }}
          >
            {virtualItems.map((virtualRow) => {
              const msg = messages[virtualRow.index];
              if (!msg) return null;

              const selected = msg.id === selectedId;
              const checked = checkedIds.has(msg.id);
              const isDragging = Boolean(draggingIdSet?.has(msg.id));
              const senderLabel = msg.fromName || msg.fromAddress || tr("common.unknownSender");
              const isUnread =
                groupMode === "thread" && msg.threadUnreadCount !== undefined
                  ? msg.threadUnreadCount > 0
                  : !msg.isRead;
              const threadCount = msg.threadCount ?? 1;

              return (
                <div
                  key={virtualRow.key}
                  data-index={virtualRow.index}
                  ref={rowVirtualizer.measureElement}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    transform: `translateY(${virtualRow.start}px)`,
                  }}
                  className="border-b border-[var(--md-border-soft)]"
                >
                  <div
                    role="button"
                    tabIndex={0}
                    draggable={true}
                    data-dragging={isDragging ? "true" : undefined}
                    onDragStart={(e) => {
                      const ids = resolveDraggedMessageIds(msg.id, checkedIds);
                      if (ids.length === 0) {
                        e.preventDefault();
                        return;
                      }
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData(MAILDOCK_DRAG_MIME, serializeDraggedMessageIds(ids));
                      e.dataTransfer.setData("text/plain", ids.join(","));
                      setDraggingIdSet(new Set(ids));
                      onDragMessagesStart?.(ids);
                    }}
                    onDragEnd={() => {
                      setDraggingIdSet(null);
                      onDragMessagesEnd?.();
                    }}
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
                        ? "border-l-[var(--md-selected-bar)] bg-[var(--md-glass-selected)]"
                        : "border-l-transparent hover:bg-[var(--md-glass-hover)]"
                    } ${isDragging ? "opacity-60 ring-1 ring-inset ring-[var(--md-accent)]/40" : ""}`}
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
                </div>
              );
            })}
          </div>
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
