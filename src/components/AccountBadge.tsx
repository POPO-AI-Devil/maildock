"use client";

import { ACCOUNT_BADGE_THEMES, type AccountBadgeColorKey } from "@/lib/presets";

function resolveSafeBadgeKey(colorKey: AccountBadgeColorKey | string): AccountBadgeColorKey {
  return colorKey in ACCOUNT_BADGE_THEMES ? (colorKey as AccountBadgeColorKey) : "slate";
}

export function AccountDot({
  colorKey,
  isDark = false,
  size = 8,
}: {
  colorKey: AccountBadgeColorKey | string;
  isDark?: boolean;
  size?: number;
}) {
  const safeKey = resolveSafeBadgeKey(colorKey);
  const fallback = ACCOUNT_BADGE_THEMES[safeKey];
  const fallbackDot = isDark ? fallback.darkDot : fallback.lightDot;

  return (
    <span
      className="inline-block shrink-0 rounded-full"
      style={{
        width: `${size}px`,
        height: `${size}px`,
        backgroundColor: `var(--md-badge-${safeKey}-text, ${fallbackDot})`,
      }}
      aria-hidden="true"
    />
  );
}

export function AccountBadge({
  label,
  colorKey,
  isDark = false,
}: {
  label: string;
  colorKey: AccountBadgeColorKey | string;
  isDark?: boolean;
}) {
  const safeKey = resolveSafeBadgeKey(colorKey);
  const fallback = ACCOUNT_BADGE_THEMES[safeKey];

  return (
    <span
      className="inline-flex max-w-[140px] shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[0.6875rem] font-medium leading-none"
      style={{
        color: `var(--md-badge-${safeKey}-text, ${isDark ? fallback.darkText : fallback.lightText})`,
        backgroundColor: `var(--md-badge-${safeKey}-bg, ${isDark ? fallback.darkBg : fallback.lightBg})`,
      }}
    >
      <AccountDot colorKey={safeKey} isDark={isDark} size={6} />
      <span className="truncate">{label}</span>
    </span>
  );
}
