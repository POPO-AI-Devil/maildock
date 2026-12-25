"use client";

import { ACCOUNT_BADGE_THEMES, type AccountBadgeColorKey } from "@/lib/presets";

export function AccountDot({
  colorKey,
  isDark,
  size = 8,
}: {
  colorKey: AccountBadgeColorKey | string;
  isDark: boolean;
  size?: number;
}) {
  const theme =
    ACCOUNT_BADGE_THEMES[colorKey as AccountBadgeColorKey] ?? ACCOUNT_BADGE_THEMES.slate;
  const dotColor = isDark ? theme.darkDot : theme.lightDot;

  return (
    <span
      className="inline-block shrink-0 rounded-full"
      style={{
        width: `${size}px`,
        height: `${size}px`,
        backgroundColor: dotColor,
      }}
      aria-hidden="true"
    />
  );
}

export function AccountBadge({
  label,
  colorKey,
  isDark,
}: {
  label: string;
  colorKey: AccountBadgeColorKey | string;
  isDark: boolean;
}) {
  const theme =
    ACCOUNT_BADGE_THEMES[colorKey as AccountBadgeColorKey] ?? ACCOUNT_BADGE_THEMES.slate;

  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[11px] font-medium leading-none shrink-0 max-w-[140px]"
      style={{
        color: isDark ? theme.darkText : theme.lightText,
        backgroundColor: isDark ? theme.darkBg : theme.lightBg,
      }}
    >
      <AccountDot colorKey={colorKey} isDark={isDark} size={6} />
      <span className="truncate">{label}</span>
    </span>
  );
}
