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

  return (
    <nav
      aria-label={tr("mobile.bottomNavAria")}
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      className="md-glass-bar z-30 shrink-0 border-t border-[var(--md-border)] md:hidden"
    >
      <div className="grid grid-cols-5 items-center px-1.5 py-1">
        <button
          type="button"
          onClick={onSelectInbox}
          className={`relative flex min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[10.5px] transition ${
            inboxActive
              ? "font-semibold text-[var(--md-accent)]"
              : "text-[var(--md-text-2)] hover:text-[var(--md-text)]"
          }`}
        >
          <span className="relative">
            <InboxIcon className="h-[18px] w-[18px]" />
            {inboxUnread > 0 && (
              <span className="absolute -right-2.5 -top-1.5 inline-flex min-w-[16px] items-center justify-center rounded-full bg-[var(--md-accent)] px-1 text-[9.5px] font-semibold leading-[15px] text-white tabular-nums">
                {inboxUnread > 99 ? "99+" : inboxUnread}
              </span>
            )}
          </span>
          <span className="truncate">{tr("mobile.navInbox")}</span>
        </button>

        <button
          type="button"
          onClick={onSelectStarred}
          className={`flex min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[10.5px] transition ${
            starredActive
              ? "font-semibold text-[var(--md-accent)]"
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
          className="flex min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[10.5px] font-medium text-[var(--md-primary-fg)]"
        >
          <span className="inline-flex h-9 w-12 items-center justify-center rounded-full bg-[var(--md-primary)] text-[var(--md-primary-fg)] shadow-xs transition active:scale-95">
            <ComposeIcon className="h-4 w-4" />
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenDrawer}
          className={`flex min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[10.5px] transition ${
            drawerOpen || Boolean(activeAccountId)
              ? "font-semibold text-[var(--md-accent)]"
              : "text-[var(--md-text-2)] hover:text-[var(--md-text)]"
          }`}
        >
          <MenuIcon className="h-[18px] w-[18px]" />
          <span className="truncate">{tr("mobile.navAccounts")}</span>
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          className="flex min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[10.5px] text-[var(--md-text-2)] transition hover:text-[var(--md-text)]"
        >
          <SettingsIcon className="h-[18px] w-[18px]" />
          <span className="truncate">{tr("mobile.navSettings")}</span>
        </button>
      </div>
    </nav>
  );
}
