"use client";

import { getTranslator } from "@/lib/client/i18n";
import { useMaildockPreferences } from "@/lib/client/preferences";
import { ComposeIcon, InboxIcon, MenuIcon, SettingsIcon, StarIcon } from "./Icons";
import type { DrawerFolderId } from "./MobileDrawer";

export function MobileBottomBar({
  activeFolder,
  activeAccountId,
  inboxUnread,
  drawerOpen,
  onSelectInbox,
  onSelectStarred,
  onOpenCompose,
  onOpenDrawer,
  onOpenSettings,
}: {
  activeFolder: DrawerFolderId;
  activeAccountId: string | null;
  inboxUnread: number;
  drawerOpen: boolean;
  onSelectInbox: () => void;
  onSelectStarred: () => void;
  onOpenCompose: () => void;
  onOpenDrawer: () => void;
  onOpenSettings: () => void;
}) {
  const { locale } = useMaildockPreferences();
  const tr = getTranslator(locale);

  const inboxActive = activeFolder === "inbox" && !activeAccountId && !drawerOpen;
  const starredActive = activeFolder === "starred" && !drawerOpen;
  const accountsActive = drawerOpen || Boolean(activeAccountId);

  return (
    <nav
      aria-label={tr("mobile.bottomNavAria")}
      style={{ bottom: "calc(env(safe-area-inset-bottom) + 8px)" }}
      className="md-glass-pill fixed left-1/2 z-30 w-[min(92vw,360px)] -translate-x-1/2 rounded-[28px] p-1 md:hidden"
    >
      <div className="grid grid-cols-5 items-center gap-0.5">
        <button
          type="button"
          onClick={onSelectInbox}
          aria-current={inboxActive ? "page" : undefined}
          className={`relative flex min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-0.5 rounded-[22px] px-1 text-[0.6875rem] leading-tight transition ${
            inboxActive
              ? "bg-[var(--md-selected)]/80 font-semibold text-[var(--md-accent)]"
              : "text-[var(--md-text-2)] hover:text-[var(--md-text)]"
          }`}
        >
          <span className="relative">
            <InboxIcon className="h-[18px] w-[18px]" />
            {inboxUnread > 0 && (
              <span
                style={{ backgroundColor: "var(--md-danger-fill)" }}
                className="absolute -right-3 -top-2 inline-flex min-w-[18px] items-center justify-center rounded-full px-1 py-0.5 text-[0.6875rem] font-semibold leading-none text-white tabular-nums"
              >
                {inboxUnread > 99 ? "99+" : inboxUnread}
              </span>
            )}
          </span>
          <span className="truncate">{tr("mobile.navInbox")}</span>
        </button>

        <button
          type="button"
          onClick={onSelectStarred}
          aria-current={starredActive ? "page" : undefined}
          className={`flex min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-0.5 rounded-[22px] px-1 text-[0.6875rem] leading-tight transition ${
            starredActive
              ? "bg-[var(--md-selected)]/80 font-semibold text-[var(--md-accent)]"
              : "text-[var(--md-text-2)] hover:text-[var(--md-text)]"
          }`}
        >
          <StarIcon filled={starredActive} className="h-[18px] w-[18px]" />
          <span className="truncate">{tr("mobile.navStarred")}</span>
        </button>

        <button
          type="button"
          onClick={onOpenCompose}
          aria-label={tr("mobile.navCompose")}
          className="flex min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-0.5 rounded-[22px] px-1 text-[0.6875rem] font-medium text-[var(--md-primary-fg)]"
        >
          <span className="inline-flex h-10 w-12 items-center justify-center rounded-full bg-[var(--md-primary)] text-[var(--md-primary-fg)] shadow-xs transition active:scale-95">
            <ComposeIcon className="h-4 w-4" />
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenDrawer}
          aria-current={accountsActive ? "page" : undefined}
          className={`flex min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-0.5 rounded-[22px] px-1 text-[0.6875rem] leading-tight transition ${
            accountsActive
              ? "bg-[var(--md-selected)]/80 font-semibold text-[var(--md-accent)]"
              : "text-[var(--md-text-2)] hover:text-[var(--md-text)]"
          }`}
        >
          <MenuIcon className="h-[18px] w-[18px]" />
          <span className="truncate">{tr("mobile.navAccounts")}</span>
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          className="flex min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-0.5 rounded-[22px] px-1 text-[0.6875rem] leading-tight text-[var(--md-text-2)] transition hover:text-[var(--md-text)]"
        >
          <SettingsIcon className="h-[18px] w-[18px]" />
          <span className="truncate">{tr("mobile.navSettings")}</span>
        </button>
      </div>
    </nav>
  );
}
