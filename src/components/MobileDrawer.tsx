"use client";

import { useEffect } from "react";
import type { ClientAccount } from "@/lib/client/api";
import { getTranslator, type I18nKey } from "@/lib/client/i18n";
import { useMaildockPreferences } from "@/lib/client/preferences";
import { AccountDot } from "./AccountBadge";
import { BrandLogo } from "./BrandLogo";
import {
  CloseIcon,
  InboxIcon,
  LockIcon,
  LogOutIcon,
  PlusIcon,
  RefreshIcon,
  SettingsIcon,
  UserIcon,
} from "./Icons";

export type DrawerFolderId =
  | "inbox"
  | "starred"
  | "snoozed"
  | "sent"
  | "drafts"
  | "archive"
  | "junk"
  | "trash";

export function MobileDrawer({
  open,
  onClose,
  authMode,
  username,
  loggingOut,
  onLogout,
  activeFolder,
  activeAccountId,
  hasSearchQuery,
  folderItems,
  getFolderCount,
  accounts,
  isDark,
  onSelectFolder,
  onSelectAccount,
  onOpenWizard,
  onSyncAccount,
  onOpenSettings,
}: {
  open: boolean;
  onClose: () => void;
  authMode: "local" | "online";
  username: string | null;
  loggingOut: boolean;
  onLogout: () => void;
  activeFolder: DrawerFolderId;
  activeAccountId: string | null;
  hasSearchQuery: boolean;
  folderItems: Array<{ id: DrawerFolderId; labelKey: I18nKey; icon: typeof InboxIcon }>;
  getFolderCount: (id: DrawerFolderId) => number;
  accounts: ClientAccount[];
  isDark: boolean;
  onSelectFolder: (id: DrawerFolderId) => void;
  onSelectAccount: (accountId: string | null) => void;
  onOpenWizard: (editAccount: ClientAccount | null) => void;
  onSyncAccount: (accountId: string) => void;
  onOpenSettings: () => void;
}) {
  const { locale } = useMaildockPreferences();
  const tr = getTranslator(locale);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, onClose]);

  if (!open) return null;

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
        onClick={onClose}
        aria-label={tr("mobile.closeMenu")}
        className="fixed inset-0 bg-black/45 transition-opacity"
      />

      {/* Slide-out drawer panel */}
      <aside
        style={{
          paddingTop: "env(safe-area-inset-top)",
          paddingBottom: "env(safe-area-inset-bottom)",
          boxShadow: "var(--md-shadow-modal)",
        }}
        className="md-glass-sidebar relative z-10 flex h-full w-[288px] max-w-[85vw] flex-col justify-between border-r border-[var(--md-border)]"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--md-border)] px-3.5 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <BrandLogo size="sm" />
            <span className="truncate text-[15px] font-semibold tracking-apple text-[var(--md-text)]">
              Maildock
            </span>
            <span className="rounded-full border border-[var(--md-border)] px-2 py-0.5 text-[0.6875rem] font-medium text-[var(--md-text-3)]">
              {authMode === "online" ? "ONLINE" : "LOCAL"}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={tr("mobile.closeMenu")}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--md-text-2)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)]"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Folders & Accounts */}
        <div className="flex-1 space-y-4 overflow-y-auto p-3">
          <nav className="space-y-1">
            {folderItems.map((item) => {
              const Icon = item.icon;
              const active = activeFolder === item.id && !hasSearchQuery;
              const count = getFolderCount(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectFolder(item.id);
                    onClose();
                  }}
                  className={`flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 py-2 text-[13.5px] transition ${
                    active
                      ? "bg-[var(--md-selected)] font-semibold text-[var(--md-text)]"
                      : "text-[var(--md-text-2)] hover:bg-[var(--md-hover)] hover:text-[var(--md-text)]"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        active ? "text-[var(--md-selected-bar)]" : ""
                      }`}
                    />
                    <span className="truncate">{tr(item.labelKey)}</span>
                  </span>
                  {count > 0 && (
                    <span
                      className={`tabular-nums text-[12px] ${
                        active
                          ? "font-semibold text-[var(--md-selected-bar)]"
                          : "text-[var(--md-text-3)]"
                      }`}
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Accounts Section */}
          <div className="space-y-2 border-t border-[var(--md-border)] pt-3">
            <div className="flex items-center justify-between px-2">
              <span className="text-[11.5px] font-semibold text-[var(--md-text-3)]">
                {tr("workspace.accountsTitle")}
              </span>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenWizard(null);
                }}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-lg px-2.5 text-[12px] font-medium text-[var(--md-accent)] transition hover:bg-[var(--md-selected)]"
              >
                <PlusIcon className="h-3.5 w-3.5" />
                <span>{tr("common.add")}</span>
              </button>
            </div>

            {accounts.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  onSelectAccount(null);
                  onClose();
                }}
                className={`flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 py-2 text-[13px] transition ${
                  activeAccountId === null
                    ? "bg-[var(--md-selected)] font-semibold text-[var(--md-text)]"
                    : "text-[var(--md-text-2)] hover:bg-[var(--md-hover)]"
                }`}
              >
                <span>{tr("mobile.allAccounts")}</span>
              </button>
            )}

            {accounts.length === 0 ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenWizard(null);
                }}
                className="min-h-[44px] w-full rounded-xl border border-dashed border-[var(--md-border)] p-3 text-left text-[12px] text-[var(--md-text-3)] transition hover:border-[var(--md-accent)] hover:text-[var(--md-text-2)]"
              >
                {tr("workspace.noAccountsCard")}
              </button>
            ) : (
              <div className="space-y-1">
                {accounts.map((acc) => {
                  const selected = activeAccountId === acc.id;
                  return (
                    <div
                      key={acc.id}
                      className={`flex min-h-[44px] items-center justify-between gap-1 rounded-xl px-2.5 py-1 text-[13px] transition ${
                        selected
                          ? "bg-[var(--md-selected)] font-semibold text-[var(--md-text)]"
                          : "text-[var(--md-text-2)] hover:bg-[var(--md-hover)] hover:text-[var(--md-text)]"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectAccount(selected ? null : acc.id);
                          onClose();
                        }}
                        className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2.5 text-left"
                      >
                        <AccountDot colorKey={acc.badgeColor} isDark={isDark} size={9} />
                        <span className="truncate">{acc.displayName || acc.email}</span>
                      </button>

                      <div className="flex shrink-0 items-center">
                        {acc.unreadCount > 0 && (
                          <span className="mr-1 tabular-nums text-[11.5px] text-[var(--md-text-3)]">
                            {acc.unreadCount}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => onSyncAccount(acc.id)}
                          aria-label={tr("workspace.syncThisAccount")}
                          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--md-text-3)] transition hover:text-[var(--md-accent)]"
                        >
                          <RefreshIcon className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenWizard(acc);
                          }}
                          aria-label={tr("workspace.accountSettings")}
                          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--md-text-3)] transition hover:text-[var(--md-text)]"
                        >
                          <SettingsIcon className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Footer: Settings + Online Sign Out + Security Banner */}
        <div className="space-y-2 border-t border-[var(--md-border)] p-3">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenSettings();
            }}
            className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[13.5px] text-[var(--md-text-2)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)]"
          >
            <SettingsIcon className="h-4 w-4 shrink-0 text-[var(--md-text-3)]" />
            <span>{tr("workspace.settings")}</span>
          </button>

          {authMode === "online" && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--md-border)] bg-[var(--md-surface)] px-3 py-1.5">
              <span className="flex min-w-0 items-center gap-2 text-[12px] text-[var(--md-text-2)]">
                <UserIcon className="h-3.5 w-3.5 shrink-0 text-[var(--md-text-3)]" />
                <span className="truncate font-medium">{username ?? "admin"}</span>
              </span>
              <button
                type="button"
                disabled={loggingOut}
                onClick={onLogout}
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-lg px-2.5 text-[12px] font-medium transition hover:bg-[var(--md-danger-bg)] disabled:opacity-50"
                style={{ color: "var(--md-danger-text)" }}
              >
                <LogOutIcon className="h-3.5 w-3.5" />
                <span>{loggingOut ? tr("workspace.loggingOut") : tr("workspace.logout")}</span>
              </button>
            </div>
          )}

          <div className="flex items-center gap-2 rounded-xl border border-[var(--md-border)] bg-[var(--md-surface)] px-3 py-2 text-[11px] text-[var(--md-text-3)]">
            <LockIcon
              className="h-3.5 w-3.5 shrink-0"
              style={{ color: "var(--md-ok-icon)" }}
            />
            <span className="leading-snug">
              {authMode === "online"
                ? tr("workspace.securityOnline")
                : tr("workspace.securityLocal")}
            </span>
          </div>
        </div>
      </aside>
    </div>
  );
}
