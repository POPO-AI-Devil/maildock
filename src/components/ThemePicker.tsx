"use client";

import { useEffect, useId, useRef, useState } from "react";
import { getTranslator } from "@/lib/client/i18n";
import { useMaildockPreferences } from "@/lib/client/preferences";
import {
  DARK_THEMES,
  LIGHT_THEMES,
  useMaildockTheme,
  type ThemeDefinition,
  type ThemeId,
} from "@/lib/client/theme";
import { CheckIcon, ChevronDownIcon, MoonIcon, PaletteIcon, SunIcon } from "./Icons";

export function ThemePicker({ compact = false }: { compact?: boolean }) {
  const { themeId, theme, isDark, setTheme, toggleDayNight } = useMaildockTheme();
  const { locale } = useMaildockPreferences();
  const tr = getTranslator(locale);
  const isEn = locale === "en";

  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const menuId = useId();

  const allOrderedThemes = [...LIGHT_THEMES, ...DARK_THEMES];
  const lightGroupLabel = isEn
    ? `Featured Light (${LIGHT_THEMES.length})`
    : `主打浅色（${LIGHT_THEMES.length}）`;
  const darkGroupLabel = isEn
    ? `Classic Dark (${DARK_THEMES.length})`
    : `经典深色（${DARK_THEMES.length}）`;

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  const handleMenuKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.nativeEvent.isComposing) return;
    const count = allOrderedThemes.length;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      itemRefs.current[(idx + 1) % count]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      itemRefs.current[(idx - 1 + count) % count]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      itemRefs.current[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      itemRefs.current[count - 1]?.focus();
    }
  };

  const handleSelectTheme = (id: ThemeId) => {
    setTheme(id);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const renderGroup = (label: string, items: ThemeDefinition[], baseOffset: number) => (
    <div role="group" aria-label={label} className="space-y-1.5">
      <div className="px-2 pt-1 text-[0.6875rem] font-semibold tracking-wide text-[var(--md-text-3)]">
        {label}
      </div>
      <div className="space-y-1">
        {items.map((item, localIdx) => {
          const flatIdx = baseOffset + localIdx;
          const active = item.id === themeId;
          const primaryName = isEn ? item.nameEn : item.nameZh;
          const secondaryName = isEn ? item.nameZh : item.nameEn;
          const [ambStart, ambMid, ambEnd] = item.ambientPreview;

          return (
            <button
              key={item.id}
              ref={(el) => {
                itemRefs.current[flatIdx] = el;
              }}
              type="button"
              role="menuitemradio"
              aria-checked={active}
              onClick={() => handleSelectTheme(item.id)}
              onKeyDown={(e) => handleMenuKeyDown(e, flatIdx)}
              className={`flex min-h-[44px] w-full items-center justify-between gap-3 rounded-[10px] px-2.5 py-2 text-left transition ${
                active
                  ? "bg-[var(--md-selected)] text-[var(--md-text)]"
                  : "text-[var(--md-text-2)] hover:bg-[var(--md-hover)] hover:text-[var(--md-text)]"
              }`}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                {/* Ambient soft-glow gradient preview strip + surface & accent chips */}
                <span
                  className="relative flex h-7 w-10 shrink-0 items-center justify-between overflow-hidden rounded-[8px] border border-[var(--md-border)] px-1 shadow-xs"
                  style={{
                    background: `linear-gradient(135deg, ${ambStart} 0%, ${ambMid} 52%, ${ambEnd} 100%)`,
                  }}
                  aria-hidden="true"
                >
                  <span
                    className="h-4 w-4 rounded-[4px] border border-black/10"
                    style={{ backgroundColor: item.tokens.surface }}
                  />
                  <span
                    className="h-2.5 w-2.5 rounded-full ring-1 ring-white/50"
                    style={{ backgroundColor: item.tokens.accent }}
                  />
                </span>

                <div className="min-w-0">
                  <div className="truncate text-[0.8125rem] font-medium leading-tight text-[var(--md-text)]">
                    {primaryName}
                  </div>
                  <div className="truncate text-[0.6875rem] leading-tight text-[var(--md-text-3)]">
                    {secondaryName}
                  </div>
                </div>
              </div>

              {active && (
                <CheckIcon className="h-4 w-4 shrink-0 text-[var(--md-selected-bar)]" />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );

  const currentLabel = isEn ? theme.nameEn : theme.nameZh;

  return (
    <div ref={containerRef} className="relative inline-flex items-center gap-1.5">
      {/* Quick Day / Night switch button */}
      <button
        type="button"
        onClick={toggleDayNight}
        title={isDark ? tr("theme.quickToggleToLight") : tr("theme.quickToggleToDark")}
        aria-label={tr("theme.quickDayNightAria")}
        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] border border-[var(--md-border)] bg-[var(--md-surface)] text-[var(--md-text-2)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)] md:h-8 md:min-h-0 md:w-8 md:min-w-0"
      >
        {isDark ? <SunIcon className="h-4 w-4" /> : <MoonIcon className="h-4 w-4" />}
      </button>

      {/* 6-Theme Apple Palette Picker Trigger */}
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={tr("theme.pickerAria")}
        onClick={() => setOpen((prev) => !prev)}
        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 text-[0.75rem] font-medium text-[var(--md-text-2)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)] md:h-8 md:min-h-0"
      >
        <PaletteIcon className="h-3.5 w-3.5 shrink-0 text-[var(--md-accent)]" />
        <span className="hidden items-center gap-0.5 sm:inline-flex" aria-hidden="true">
          <span
            className="h-2.5 w-2.5 rounded-full border border-[var(--md-border)]"
            style={{ backgroundColor: theme.tokens.bg }}
          />
          <span
            className="h-2.5 w-2.5 rounded-full border border-[var(--md-border)]"
            style={{ backgroundColor: theme.tokens.accent }}
          />
        </span>
        {!compact && (
          <span className="hidden max-w-[96px] truncate text-[var(--md-text)] lg:inline">
            {currentLabel}
          </span>
        )}
        <ChevronDownIcon
          className={`h-3 w-3 shrink-0 transition-transform duration-150 ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {/* High-Contrast Opaque Theme Popover (Zero Glass-on-Glass) */}
      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label={tr("theme.menuTitle")}
          style={{ boxShadow: "var(--md-shadow-popover)" }}
          className="absolute right-0 top-full z-50 mt-2 w-[316px] rounded-[22px] border border-[var(--md-border)] bg-[var(--md-surface)] p-3 sm:w-[344px]"
        >
          <div className="mb-2 flex items-center justify-between border-b border-[var(--md-border-soft)] pb-2">
            <div className="flex items-center gap-1.5">
              <PaletteIcon className="h-3.5 w-3.5 text-[var(--md-accent)]" />
              <span className="text-[0.8125rem] font-semibold tracking-apple text-[var(--md-text)]">
                {tr("theme.menuTitle")}
              </span>
            </div>
            <button
              type="button"
              onClick={toggleDayNight}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-full border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-0.5 text-[0.6875rem] font-medium text-[var(--md-text-2)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)] md:min-h-[28px]"
            >
              {isDark ? <SunIcon className="h-3 w-3" /> : <MoonIcon className="h-3 w-3" />}
              <span>
                {isDark ? tr("theme.quickToggleToLight") : tr("theme.quickToggleToDark")}
              </span>
            </button>
          </div>

          <div className="max-h-[70vh] space-y-3 overflow-y-auto pr-0.5">
            {renderGroup(lightGroupLabel, LIGHT_THEMES, 0)}
            <div className="border-t border-[var(--md-border-soft)] pt-2">
              {renderGroup(darkGroupLabel, DARK_THEMES, LIGHT_THEMES.length)}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
