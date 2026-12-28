"use client";

import { useCallback, useEffect, useRef } from "react";
import type { ClientAccount, CustomFolderSummary } from "@/lib/client/api";
import { getTranslator, type I18nKey } from "@/lib/client/i18n";
import { useMaildockPreferences } from "@/lib/client/preferences";
import {
  MORE_FOLDER_IDS,
  PRIMARY_FOLDER_IDS,
  shouldShowFolderCount,
  type SidebarFolderId,
  type SidebarSectionsState,
} from "@/lib/client/sidebar-sections";
import type { ScheduledSendRecord } from "@/lib/v2-types";
import { AccountDot } from "./AccountBadge";
import { AnchoredPopover } from "./AnchoredPopover";
import { BrandLogo } from "./BrandLogo";
import {
  AlertTriangleIcon,
  CheckIcon,
  ChevronDownIcon,
  ClockIcon,
  CloseIcon,
  FolderIcon,
  InboxIcon,
  MoreHorizontalIcon,
  PlusIcon,
  RefreshIcon,
  SettingsIcon,
  TrashIcon,
} from "./Icons";
import { StorageMeterCard } from "./StorageMeterCard";

export type DrawerFolderId = SidebarFolderId;

export type DrawerRowPopover =
  | {
      kind: "sidebar-account";
      accountId: string;
      surface: "drawer";
      point?: { x: number; y: number } | null;
    }
  | {
      kind: "sidebar-folder";
      folderName: string;
      surface: "drawer";
      point?: { x: number; y: number } | null;
    };

export function MobileDrawer({
  open,
  onClose,
  activeFolder,
  activeCustomFolder,
  activeRemoteFolderPath = null,
  activeAccountId,
  hasSearchQuery,
  folderItems,
  getFolderCount,
  customFolders,
  remoteCustomFolders = [],
  creatingFolder,
  newFolderName,
  onChangeNewFolderName,
  onStartCreateFolder,
  onCancelCreateFolder,
  onCreateCustomFolder,
  onSelectCustomFolder,
  onSelectRemoteFolder,
  onDeleteCustomFolder,
  accounts,
  isDark,
  pendingScheduled,
  showScheduledList,
  onToggleScheduledList,
  onCancelScheduledSend,
  sections,
  onToggleMoreMailboxes,
  onToggleFolders,
  onToggleAccounts,
  activeRowPopover,
  onRowPopoverChange,
  storageRefreshToken,
  onSelectFolder,
  onSelectAccount,
  onOpenWizard,
  onSyncAccount,
  onOpenStorageSettings,
}: {
  open: boolean;
  onClose: () => void;
  activeFolder: DrawerFolderId;
  activeCustomFolder: string | null;
  activeRemoteFolderPath?: string | null;
  activeAccountId: string | null;
  hasSearchQuery: boolean;
  folderItems: Array<{ id: DrawerFolderId; labelKey: I18nKey; icon: typeof InboxIcon }>;
  getFolderCount: (id: DrawerFolderId) => number;
  customFolders: CustomFolderSummary[];
  remoteCustomFolders?: Array<{
    accountId: string;
    accountLabel: string;
    name: string;
    path: string;
  }>;
  creatingFolder: boolean;
  newFolderName: string;
  onChangeNewFolderName: (value: string) => void;
  onStartCreateFolder: () => void;
  onCancelCreateFolder: () => void;
  onCreateCustomFolder: () => void;
  onSelectCustomFolder: (name: string) => void;
  onSelectRemoteFolder?: (folder: { accountId: string; path: string; name: string }) => void;
  onDeleteCustomFolder: (name: string) => void;
  accounts: ClientAccount[];
  isDark: boolean;
  pendingScheduled: ScheduledSendRecord[];
  showScheduledList: boolean;
  onToggleScheduledList: () => void;
  onCancelScheduledSend: (item: ScheduledSendRecord) => void;
  sections: SidebarSectionsState;
  onToggleMoreMailboxes: () => void;
  onToggleFolders: () => void;
  onToggleAccounts: () => void;
  activeRowPopover: DrawerRowPopover | null;
  onRowPopoverChange: (next: DrawerRowPopover | null) => void;
  storageRefreshToken: number;
  onSelectFolder: (id: DrawerFolderId) => void;
  onSelectAccount: (accountId: string | null) => void;
  onOpenWizard: (editAccount: ClientAccount | null) => void;
  onSyncAccount: (accountId: string) => void;
  onOpenStorageSettings: () => void;
}) {
  const { locale } = useMaildockPreferences();
  const tr = getTranslator(locale);

  const accountTriggerRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const folderTriggerRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const activeTriggerRef = useRef<HTMLElement | null>(null);

  const closeRowPopover = useCallback(() => {
    onRowPopoverChange(null);
  }, [onRowPopoverChange]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") {
        // Let AnchoredPopover handle Escape first when a row menu is open
        if (activeRowPopover !== null) return;
        e.preventDefault();
        e.stopPropagation();
        if (creatingFolder) {
          onCancelCreateFolder();
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [activeRowPopover, creatingFolder, onCancelCreateFolder, onClose, open]);

  if (!open) return null;

  const primaryFolders = folderItems.filter((item) => PRIMARY_FOLDER_IDS.includes(item.id));
  const moreFolders = folderItems.filter((item) => MORE_FOLDER_IDS.includes(item.id));

  const popoverAccount =
    activeRowPopover?.kind === "sidebar-account"
      ? accounts.find((a) => a.id === activeRowPopover.accountId) ?? null
      : null;

  const popoverFolderName =
    activeRowPopover?.kind === "sidebar-folder" &&
    customFolders.some((f) => f.name === activeRowPopover.folderName)
      ? activeRowPopover.folderName
      : null;

  const renderFolderButton = (
    item: { id: DrawerFolderId; labelKey: I18nKey; icon: typeof InboxIcon },
    isMoreGroup = false
  ) => {
    const Icon = item.icon;
    const active =
      activeFolder === item.id &&
      !activeCustomFolder &&
      !activeRemoteFolderPath &&
      !hasSearchQuery;
    const count = getFolderCount(item.id);
    const showCount = shouldShowFolderCount(item.id) && count > 0;
    const isStarred = item.id === "starred";
    const isInbox = item.id === "inbox";

    return (
      <button
        key={item.id}
        type="button"
        aria-current={active ? "page" : undefined}
        onClick={() => {
          onRowPopoverChange(null);
          onSelectFolder(item.id);
          onClose();
        }}
        className={`flex min-h-[44px] w-full items-center justify-between rounded-[10px] px-3 py-2 text-[0.875rem] transition ${
          active
            ? "bg-[var(--md-selected)] font-semibold text-[var(--md-text)]"
            : "text-[var(--md-text-2)] hover:bg-[var(--md-hover)] hover:text-[var(--md-text)]"
        }`}
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <Icon
            filled={isStarred ? active : undefined}
            style={isStarred ? { color: "var(--md-star)" } : undefined}
            className={`h-4 w-4 shrink-0 ${
              !isStarred && active ? "text-[var(--md-selected-bar)]" : ""
            }`}
          />
          <span className="truncate">{tr(item.labelKey)}</span>
        </span>
        {showCount && (
          <span
            className={`tabular-nums text-[0.75rem] ${
              isInbox
                ? active
                  ? "font-semibold text-[var(--md-selected-bar)]"
                  : "font-semibold text-[var(--md-text)]"
                : isMoreGroup
                  ? "text-[var(--md-text-3)]"
                  : active
                    ? "font-semibold text-[var(--md-selected-bar)]"
                    : "text-[var(--md-text-3)]"
            }`}
          >
            {count}
          </span>
        )}
      </button>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex lg:hidden"
      role="dialog"
      aria-modal="true"
      aria-label={tr("mobile.openMenu")}
    >
      {/* Translucent backdrop scrim (no blur to avoid glass-on-glass) */}
      <button
        type="button"
        onClick={() => {
          onRowPopoverChange(null);
          onClose();
        }}
        aria-label={tr("mobile.closeMenu")}
        className="fixed inset-0 bg-black/45 transition-opacity"
      />

      {/* Slide-out drawer panel */}
      <aside
        aria-label={tr("workspace.sidebarNavAria")}
        style={{
          paddingTop: "env(safe-area-inset-top)",
          paddingBottom: "env(safe-area-inset-bottom)",
          boxShadow: "var(--md-shadow-modal)",
        }}
        className="md-glass-sidebar relative z-10 flex h-full min-h-0 w-[288px] max-w-[85vw] flex-col overflow-hidden border-r border-[var(--md-border)]"
      >
        {/* Header: BrandLogo + Maildock + Close (no duplicate ONLINE/LOCAL badge) */}
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--md-border-soft)] px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <BrandLogo size="sm" />
            <span className="truncate text-[0.9375rem] font-semibold tracking-apple text-[var(--md-text)]">
              Maildock
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              onRowPopoverChange(null);
              onClose();
            }}
            aria-label={tr("mobile.closeMenu")}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] text-[var(--md-text-2)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)]"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Navigation Body */}
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3">
          {/* Primary 5 System Mailboxes */}
          <nav className="space-y-0.5">
            {primaryFolders.map((item) => renderFolderButton(item, false))}

            {/* Collapsible More Mailboxes Group (Archive / Junk / Trash) */}
            <div className="pt-1">
              <button
                type="button"
                aria-expanded={sections.moreMailboxes}
                aria-controls="drawer-more-mailboxes"
                onClick={onToggleMoreMailboxes}
                className="flex min-h-[44px] w-full items-center gap-1.5 rounded-[10px] px-2.5 text-left text-[0.75rem] font-semibold text-[var(--md-text-3)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text-2)]"
              >
                <ChevronDownIcon
                  className={`h-3.5 w-3.5 shrink-0 transition-transform duration-150 ${
                    sections.moreMailboxes ? "rotate-0" : "-rotate-90"
                  }`}
                />
                <span>{tr("workspace.moreMailboxes")}</span>
              </button>

              {sections.moreMailboxes && (
                <div id="drawer-more-mailboxes" className="mt-0.5 space-y-0.5">
                  {moreFolders.map((item) => renderFolderButton(item, true))}
                </div>
              )}
            </div>
          </nav>

          {/* Collapsible Custom Folders Group */}
          <div className="space-y-1 border-t border-[var(--md-border-soft)] pt-2.5">
            <div className="flex items-center justify-between gap-1">
              <button
                type="button"
                aria-expanded={sections.folders}
                aria-controls="drawer-custom-folders"
                onClick={onToggleFolders}
                className="flex min-h-[44px] min-w-0 flex-1 items-center gap-1.5 rounded-[10px] px-2.5 text-left text-[0.75rem] font-semibold text-[var(--md-text-3)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text-2)]"
              >
                <ChevronDownIcon
                  className={`h-3.5 w-3.5 shrink-0 transition-transform duration-150 ${
                    sections.folders ? "rotate-0" : "-rotate-90"
                  }`}
                />
                <span className="truncate">{tr("workspace.foldersShort")}</span>
              </button>
              <button
                type="button"
                onClick={onStartCreateFolder}
                title={tr("workspace.newCustomFolder")}
                aria-label={tr("workspace.newCustomFolder")}
                className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[10px] text-[var(--md-accent)] transition hover:bg-[var(--md-selected)]"
              >
                <PlusIcon className="h-4 w-4" />
              </button>
            </div>

            {sections.folders && (
              <div id="drawer-custom-folders" className="space-y-1">
                {creatingFolder && (
                  <div className="flex items-center gap-1.5 px-1 py-0.5">
                    <input
                      type="text"
                      value={newFolderName}
                      onChange={(e) => onChangeNewFolderName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          onCreateCustomFolder();
                        } else if (e.key === "Escape") {
                          e.preventDefault();
                          e.stopPropagation();
                          onCancelCreateFolder();
                        }
                      }}
                      placeholder={tr("workspace.customFolderPlaceholder")}
                      className="min-h-[44px] min-w-0 flex-1 rounded-[10px] border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 text-[0.8125rem] text-[var(--md-text)] outline-none focus:border-[var(--md-accent)]"
                    />
                    <button
                      type="button"
                      onClick={onCreateCustomFolder}
                      className="min-h-[44px] shrink-0 rounded-[10px] bg-[var(--md-primary)] px-3 text-[0.75rem] font-medium text-[var(--md-primary-fg)]"
                    >
                      {tr("common.add")}
                    </button>
                  </div>
                )}

                {customFolders.map((folder) => {
                  const active = activeCustomFolder === folder.name && !hasSearchQuery;
                  const menuOpen =
                    activeRowPopover?.kind === "sidebar-folder" &&
                    activeRowPopover.folderName === folder.name;
                  return (
                    <div
                      key={folder.name}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        activeTriggerRef.current = folderTriggerRefs.current[folder.name] ?? null;
                        onRowPopoverChange({
                          kind: "sidebar-folder",
                          folderName: folder.name,
                          surface: "drawer",
                          point: { x: e.clientX, y: e.clientY },
                        });
                      }}
                      className={`flex min-h-[44px] items-center justify-between gap-1 rounded-[10px] pl-3 pr-1 text-[0.875rem] transition ${
                        active
                          ? "bg-[var(--md-selected)] font-semibold text-[var(--md-text)]"
                          : "text-[var(--md-text-2)] hover:bg-[var(--md-hover)] hover:text-[var(--md-text)]"
                      }`}
                    >
                      <button
                        type="button"
                        aria-current={active ? "page" : undefined}
                        onClick={() => {
                          onRowPopoverChange(null);
                          onSelectCustomFolder(folder.name);
                          onClose();
                        }}
                        className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2.5 text-left"
                      >
                        <FolderIcon
                          className={`h-4 w-4 shrink-0 ${
                            active ? "text-[var(--md-selected-bar)]" : ""
                          }`}
                        />
                        <span className="truncate">{folder.name}</span>
                      </button>

                      <div className="flex shrink-0 items-center gap-0.5">
                        {folder.count > 0 && (
                          <span className="mr-1 tabular-nums text-[0.75rem] text-[var(--md-text-3)]">
                            {folder.count}
                          </span>
                        )}
                        <button
                          ref={(el) => {
                            folderTriggerRefs.current[folder.name] = el;
                          }}
                          type="button"
                          aria-haspopup="menu"
                          aria-expanded={menuOpen}
                          aria-label={tr("workspace.folderActionsAria")}
                          onClick={(e) => {
                            activeTriggerRef.current = e.currentTarget;
                            onRowPopoverChange(
                              menuOpen
                                ? null
                                : {
                                    kind: "sidebar-folder",
                                    folderName: folder.name,
                                    surface: "drawer",
                                  }
                            );
                          }}
                          className="md-touch-visible inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] text-[var(--md-text-3)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)]"
                        >
                          <MoreHorizontalIcon className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}

                {remoteCustomFolders.length > 0 && (
                  <div className="space-y-0.5 pt-1">
                    <div className="px-3 pb-0.5 text-[0.6875rem] font-medium text-[var(--md-text-3)]">
                      {tr("workspace.remoteFoldersTitle")}
                    </div>
                    {remoteCustomFolders.map((rf) => {
                      const active =
                        activeRemoteFolderPath === rf.path &&
                        (!activeAccountId || activeAccountId === rf.accountId) &&
                        !hasSearchQuery;
                      return (
                        <button
                          key={`${rf.accountId}:${rf.path}`}
                          type="button"
                          aria-current={active ? "page" : undefined}
                          onClick={() => {
                            onRowPopoverChange(null);
                            if (onSelectRemoteFolder) {
                              onSelectRemoteFolder({
                                accountId: rf.accountId,
                                path: rf.path,
                                name: rf.name,
                              });
                            } else {
                              onSelectCustomFolder(rf.path);
                            }
                            onClose();
                          }}
                          className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[10px] px-3 py-2 text-left text-[0.8125rem] transition ${
                            active
                              ? "bg-[var(--md-selected)] font-semibold text-[var(--md-text)]"
                              : "text-[var(--md-text-2)] hover:bg-[var(--md-hover)] hover:text-[var(--md-text)]"
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-2.5">
                            <FolderIcon
                              className={`h-4 w-4 shrink-0 ${
                                active ? "text-[var(--md-selected-bar)]" : ""
                              }`}
                            />
                            <span className="truncate">{rf.name}</span>
                          </span>
                          <span className="max-w-[96px] shrink-0 truncate text-[0.6875rem] text-[var(--md-text-3)]">
                            {rf.accountLabel}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Collapsible Accounts Group */}
          <div className="space-y-1 border-t border-[var(--md-border-soft)] pt-2.5">
            <div className="flex items-center justify-between gap-1">
              <button
                type="button"
                aria-expanded={sections.accounts}
                aria-controls="drawer-accounts"
                onClick={onToggleAccounts}
                className="flex min-h-[44px] min-w-0 flex-1 items-center gap-1.5 rounded-[10px] px-2.5 text-left text-[0.75rem] font-semibold text-[var(--md-text-3)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text-2)]"
              >
                <ChevronDownIcon
                  className={`h-3.5 w-3.5 shrink-0 transition-transform duration-150 ${
                    sections.accounts ? "rotate-0" : "-rotate-90"
                  }`}
                />
                <span className="truncate">{tr("workspace.accountsTitle")}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onRowPopoverChange(null);
                  onClose();
                  onOpenWizard(null);
                }}
                title={tr("workspace.addAccount")}
                aria-label={tr("workspace.addAccount")}
                className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[10px] text-[var(--md-accent)] transition hover:bg-[var(--md-selected)]"
              >
                <PlusIcon className="h-4 w-4" />
              </button>
            </div>

            {sections.accounts && (
              <div id="drawer-accounts" className="space-y-1">
                {accounts.length > 1 && (
                  <button
                    type="button"
                    aria-pressed={activeAccountId === null}
                    onClick={() => {
                      onRowPopoverChange(null);
                      onSelectAccount(null);
                      onClose();
                    }}
                    className={`flex min-h-[44px] w-full items-center justify-between rounded-[10px] px-3 py-2 text-[0.875rem] transition ${
                      activeAccountId === null
                        ? "bg-[var(--md-selected)] font-semibold text-[var(--md-text)]"
                        : "text-[var(--md-text-2)] hover:bg-[var(--md-hover)]"
                    }`}
                  >
                    <span>{tr("mobile.allAccounts")}</span>
                    {activeAccountId === null && (
                      <CheckIcon className="h-4 w-4 shrink-0 text-[var(--md-selected-bar)]" />
                    )}
                  </button>
                )}

                {accounts.length === 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      onRowPopoverChange(null);
                      onClose();
                      onOpenWizard(null);
                    }}
                    className="min-h-[44px] w-full rounded-[10px] border border-dashed border-[var(--md-border)] p-3 text-left text-[0.75rem] text-[var(--md-text-3)] transition hover:border-[var(--md-accent)] hover:text-[var(--md-text-2)]"
                  >
                    {tr("workspace.noAccountsCard")}
                  </button>
                ) : (
                  accounts.map((acc) => {
                    const selected = activeAccountId === acc.id;
                    const hasError = acc.syncStatus === "error";
                    const menuOpen =
                      activeRowPopover?.kind === "sidebar-account" &&
                      activeRowPopover.accountId === acc.id;
                    return (
                      <div
                        key={acc.id}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          activeTriggerRef.current = accountTriggerRefs.current[acc.id] ?? null;
                          onRowPopoverChange({
                            kind: "sidebar-account",
                            accountId: acc.id,
                            surface: "drawer",
                            point: { x: e.clientX, y: e.clientY },
                          });
                        }}
                        className={`flex min-h-[44px] items-center justify-between gap-1 rounded-[10px] pl-3 pr-1 text-[0.875rem] transition ${
                          selected
                            ? "bg-[var(--md-selected)] font-semibold text-[var(--md-text)]"
                            : "text-[var(--md-text-2)] hover:bg-[var(--md-hover)] hover:text-[var(--md-text)]"
                        }`}
                      >
                        <button
                          type="button"
                          aria-pressed={selected}
                          onClick={() => {
                            onRowPopoverChange(null);
                            onSelectAccount(selected ? null : acc.id);
                            onClose();
                          }}
                          className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2.5 text-left"
                        >
                          <AccountDot colorKey={acc.badgeColor} isDark={isDark} size={9} />
                          <span className="truncate">{acc.displayName || acc.email}</span>
                        </button>

                        <div className="flex shrink-0 items-center gap-1">
                          {hasError && (
                            <span
                              title={acc.lastError || tr("workspace.syncError")}
                              aria-label={tr("workspace.syncError")}
                              style={{ color: "var(--md-danger-text)" }}
                              className="inline-flex shrink-0 items-center"
                            >
                              <AlertTriangleIcon className="h-3.5 w-3.5" />
                            </span>
                          )}
                          {acc.unreadCount > 0 && (
                            <span className="mr-0.5 tabular-nums text-[0.75rem] text-[var(--md-text-3)]">
                              {acc.unreadCount}
                            </span>
                          )}
                          <button
                            ref={(el) => {
                              accountTriggerRefs.current[acc.id] = el;
                            }}
                            type="button"
                            aria-haspopup="menu"
                            aria-expanded={menuOpen}
                            aria-label={tr("workspace.accountActionsAria")}
                            onClick={(e) => {
                              activeTriggerRef.current = e.currentTarget;
                              onRowPopoverChange(
                                menuOpen
                                  ? null
                                  : {
                                      kind: "sidebar-account",
                                      accountId: acc.id,
                                      surface: "drawer",
                                    }
                              );
                            }}
                            className="md-touch-visible inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] text-[var(--md-text-3)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)]"
                          >
                            <MoreHorizontalIcon className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>

          {/* Conditional Pending Scheduled Sends Queue */}
          {pendingScheduled.length > 0 && (
            <div className="space-y-1.5 border-t border-[var(--md-border-soft)] pt-2.5">
              <button
                type="button"
                aria-expanded={showScheduledList}
                aria-controls="drawer-scheduled-list"
                onClick={onToggleScheduledList}
                className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[10px] px-2.5 text-left text-[0.8125rem] font-medium text-[var(--md-text)] transition hover:bg-[var(--md-hover)]"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <ClockIcon className="h-4 w-4 shrink-0 text-[var(--md-accent)]" />
                  <span className="truncate">
                    {tr("workspace.scheduledBannerPrefix")}
                    {pendingScheduled.length} {tr("workspace.scheduledBannerSuffix")}
                  </span>
                </span>
                <ChevronDownIcon
                  className={`h-3.5 w-3.5 shrink-0 text-[var(--md-text-3)] transition-transform duration-150 ${
                    showScheduledList ? "rotate-0" : "-rotate-90"
                  }`}
                />
              </button>

              {showScheduledList && (
                <div id="drawer-scheduled-list" className="space-y-1 px-1">
                  {pendingScheduled.map((item) => (
                    <div
                      key={item.id}
                      className="flex min-h-[44px] items-center justify-between gap-2 rounded-[10px] bg-[var(--md-hover)]/60 pl-3 pr-1 py-1.5"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[0.8125rem] font-medium text-[var(--md-text)]">
                          {item.payload.subject || tr("workspace.untitledSubject")}
                        </div>
                        <div className="tabular-nums text-[0.6875rem] text-[var(--md-text-3)]">
                          {new Date(item.sendAt).toLocaleString(
                            locale === "en" ? "en-US" : "zh-CN",
                            {
                              month: "2-digit",
                              day: "2-digit",
                              hour: "2-digit",
                              minute: "2-digit",
                              hour12: false,
                            }
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onCancelScheduledSend(item)}
                        aria-label={tr("common.cancel")}
                        className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[10px] text-[var(--md-text-3)] transition hover:text-[var(--md-danger-text)]"
                      >
                        <CloseIcon className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer: Lightweight Apple iCloud Storage Bar (44px touch target) */}
        <div className="shrink-0 px-3 pb-3 pt-1">
          <StorageMeterCard
            variant="compact"
            refreshToken={storageRefreshToken}
            onOpenStorageSettings={() => {
              onRowPopoverChange(null);
              onClose();
              onOpenStorageSettings();
            }}
          />
        </div>
      </aside>

      {/* Portaled solid-surface row menu floating above z-50 drawer at z-[60] */}
      <AnchoredPopover
        open={popoverAccount !== null}
        triggerRef={activeTriggerRef}
        anchorPoint={activeRowPopover?.point ?? null}
        onClose={closeRowPopover}
        role="menu"
        ariaLabel={tr("workspace.accountActionsAria")}
        widthClassName="w-52"
        zIndexClassName="z-[60]"
      >
        {popoverAccount && (
          <div className="space-y-0.5">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onRowPopoverChange(null);
                onSyncAccount(popoverAccount.id);
              }}
              className="flex min-h-[44px] w-full items-center gap-2 rounded-[10px] px-2.5 py-2 text-left text-[0.8125rem] text-[var(--md-text)] transition hover:bg-[var(--md-hover)]"
            >
              <RefreshIcon className="h-4 w-4 shrink-0 text-[var(--md-text-2)]" />
              <span>{tr("workspace.syncAccountNow")}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onRowPopoverChange(null);
                onClose();
                onOpenWizard(popoverAccount);
              }}
              className="flex min-h-[44px] w-full items-center gap-2 rounded-[10px] px-2.5 py-2 text-left text-[0.8125rem] text-[var(--md-text)] transition hover:bg-[var(--md-hover)]"
            >
              <SettingsIcon className="h-4 w-4 shrink-0 text-[var(--md-text-2)]" />
              <span>{tr("workspace.accountSettingsAndEdit")}</span>
            </button>
          </div>
        )}
      </AnchoredPopover>

      <AnchoredPopover
        open={popoverFolderName !== null}
        triggerRef={activeTriggerRef}
        anchorPoint={activeRowPopover?.point ?? null}
        onClose={closeRowPopover}
        role="menu"
        ariaLabel={tr("workspace.folderActionsAria")}
        widthClassName="w-48"
        zIndexClassName="z-[60]"
      >
        {popoverFolderName && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const target = popoverFolderName;
              onRowPopoverChange(null);
              onDeleteCustomFolder(target);
            }}
            style={{ color: "var(--md-danger-text)" }}
            className="flex min-h-[44px] w-full items-center gap-2 rounded-[10px] px-2.5 py-2 text-left text-[0.8125rem] font-medium transition hover:bg-[var(--md-danger-bg)]"
          >
            <TrashIcon className="h-4 w-4 shrink-0" />
            <span>{tr("workspace.deleteFolder")}</span>
          </button>
        )}
      </AnchoredPopover>
    </div>
  );
}
