"use client";

import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { useMaildockPreferences } from "@/lib/client/preferences";
import {
  DEFAULT_GLASS_STYLE,
  GLASS_STYLE_OPTIONS,
  applyGlassStyleToDocument,
  readGlassStyle,
  setMaildockGlassStyle,
  subscribeGlassStyle,
  type GlassStyle,
  type Locale,
} from "@/lib/themes";
import { CheckIcon } from "./Icons";

function getServerGlassStyleSnapshot(): GlassStyle {
  return DEFAULT_GLASS_STYLE;
}

export function useMaildockGlassStyle() {
  const glassStyle = useSyncExternalStore(
    subscribeGlassStyle,
    readGlassStyle,
    getServerGlassStyleSnapshot
  );

  useEffect(() => {
    applyGlassStyleToDocument(glassStyle);
  }, [glassStyle]);

  const setGlassStyle = useCallback((next: GlassStyle) => {
    setMaildockGlassStyle(next);
  }, []);

  return { glassStyle, setGlassStyle };
}

export interface GlassStylePickerProps {
  value?: GlassStyle;
  onChange?: (next: GlassStyle) => void;
  locale?: Locale;
  className?: string;
}

function GlassPreviewThumbnail({ styleId }: { styleId: GlassStyle }) {
  if (styleId === "liquid") {
    return (
      <div
        aria-hidden="true"
        className="relative h-14 w-full overflow-hidden rounded-[10px] border border-[var(--md-border-soft)] p-1.5"
        style={{ background: "var(--md-ambient-canvas)" }}
      >
        <div
          className="pointer-events-none absolute -left-2 -top-2 h-9 w-9 rounded-full blur-md"
          style={{ background: "var(--md-ambient-orb-1)", opacity: 0.9 }}
        />
        <div
          className="pointer-events-none absolute -bottom-2 right-1 h-9 w-9 rounded-full blur-md"
          style={{ background: "var(--md-ambient-orb-2)", opacity: 0.85 }}
        />
        <div className="relative flex h-full gap-1">
          <div
            className="h-full w-4 shrink-0 rounded-[5px] border"
            style={{
              backgroundColor: "var(--md-glass-surface)",
              borderColor: "var(--md-glass-border)",
              boxShadow: "inset 0 1px 0 var(--md-glass-highlight)",
            }}
          />
          <div
            className="h-full w-7 shrink-0 rounded-[5px] border p-1"
            style={{
              backgroundColor: "var(--md-list-glass-bg)",
              borderColor: "var(--md-glass-border)",
            }}
          >
            <div
              className="mb-1 h-1.5 w-full rounded-full"
              style={{ backgroundColor: "var(--md-selected)" }}
            />
            <div
              className="h-1 w-3/4 rounded-full opacity-45"
              style={{ backgroundColor: "var(--md-text-3)" }}
            />
          </div>
          <div
            className="h-full flex-1 rounded-[5px] border p-1"
            style={{
              backgroundColor: "var(--md-card-glass-bg)",
              borderColor: "var(--md-glass-border)",
            }}
          >
            <div
              className="mb-1 h-1.5 w-2/3 rounded-full"
              style={{ backgroundColor: "var(--md-accent)" }}
            />
            <div
              className="h-1 w-full rounded-full opacity-35"
              style={{ backgroundColor: "var(--md-text-2)" }}
            />
          </div>
        </div>
      </div>
    );
  }

  if (styleId === "mica") {
    return (
      <div
        aria-hidden="true"
        className="relative h-14 w-full overflow-hidden rounded-[10px] border border-[var(--md-border-soft)] p-1.5"
        style={{ background: "var(--md-ambient-canvas)" }}
      >
        <div
          className="pointer-events-none absolute inset-0 opacity-45 blur-lg"
          style={{ background: "var(--md-ambient-orb-3)" }}
        />
        <div className="relative flex h-full gap-1">
          <div
            className="h-full w-4 shrink-0 rounded-[5px] border"
            style={{
              backgroundColor: "var(--md-mica-surface)",
              borderColor: "var(--md-glass-border)",
            }}
          />
          <div
            className="h-full w-7 shrink-0 rounded-[5px] border p-1"
            style={{
              backgroundColor: "var(--md-mica-list-bg)",
              borderColor: "var(--md-glass-border)",
            }}
          >
            <div
              className="mb-1 h-1.5 w-full rounded-full"
              style={{ backgroundColor: "var(--md-selected)" }}
            />
            <div
              className="h-1 w-3/4 rounded-full opacity-45"
              style={{ backgroundColor: "var(--md-text-3)" }}
            />
          </div>
          <div
            className="h-full flex-1 rounded-[5px] border p-1"
            style={{
              backgroundColor: "var(--md-mica-card-bg)",
              borderColor: "var(--md-glass-border)",
            }}
          >
            <div
              className="mb-1 h-1.5 w-2/3 rounded-full"
              style={{ backgroundColor: "var(--md-accent)" }}
            />
            <div
              className="h-1 w-full rounded-full opacity-35"
              style={{ backgroundColor: "var(--md-text-2)" }}
            />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      aria-hidden="true"
      className="flex h-14 w-full overflow-hidden rounded-[10px] border border-[var(--md-border)]"
      style={{ backgroundColor: "var(--md-bg)" }}
    >
      <div
        className="h-full w-4 shrink-0 border-r"
        style={{
          backgroundColor: "var(--md-sidebar)",
          borderColor: "var(--md-border-soft)",
        }}
      />
      <div
        className="h-full w-8 shrink-0 border-r p-1.5"
        style={{
          backgroundColor: "var(--md-list)",
          borderColor: "var(--md-border-soft)",
        }}
      >
        <div
          className="mb-1 h-1.5 w-full rounded-full"
          style={{ backgroundColor: "var(--md-selected)" }}
        />
        <div
          className="h-1 w-3/4 rounded-full opacity-45"
          style={{ backgroundColor: "var(--md-text-3)" }}
        />
      </div>
      <div
        className="h-full flex-1 p-1.5"
        style={{ backgroundColor: "var(--md-surface)" }}
      >
        <div
          className="mb-1 h-1.5 w-2/3 rounded-full"
          style={{ backgroundColor: "var(--md-accent)" }}
        />
        <div
          className="h-1 w-full rounded-full opacity-35"
          style={{ backgroundColor: "var(--md-text-2)" }}
        />
      </div>
    </div>
  );
}

export function GlassStylePicker({
  value,
  onChange,
  locale: localeProp,
  className = "",
}: GlassStylePickerProps) {
  const { glassStyle: storedGlassStyle, setGlassStyle } = useMaildockGlassStyle();
  const { locale: storedLocale } = useMaildockPreferences();

  const currentStyle = value ?? storedGlassStyle;
  const locale = localeProp ?? storedLocale;
  const isEn = locale === "en";
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleSelect = (next: GlassStyle) => {
    if (onChange) {
      onChange(next);
    } else {
      setGlassStyle(next);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.nativeEvent.isComposing) return;
    const count = GLASS_STYLE_OPTIONS.length;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault();
      const nextIdx = (idx + 1) % count;
      handleSelect(GLASS_STYLE_OPTIONS[nextIdx]!.id);
      optionRefs.current[nextIdx]?.focus();
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault();
      const prevIdx = (idx - 1 + count) % count;
      handleSelect(GLASS_STYLE_OPTIONS[prevIdx]!.id);
      optionRefs.current[prevIdx]?.focus();
    }
  };

  return (
    <div
      role="radiogroup"
      aria-label={isEn ? "Glass material style" : "玻璃材质风格"}
      className={`grid grid-cols-1 gap-2.5 sm:grid-cols-3 ${className}`.trim()}
    >
      {GLASS_STYLE_OPTIONS.map((opt, idx) => {
        const active = currentStyle === opt.id;
        const label = isEn ? opt.labelEn : opt.labelZh;
        const badge = isEn ? opt.badgeEn : opt.badgeZh;
        const desc = isEn ? opt.descEn : opt.descZh;

        return (
          <button
            key={opt.id}
            ref={(el) => {
              optionRefs.current[idx] = el;
            }}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            onClick={() => handleSelect(opt.id)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className={`group flex min-h-[44px] flex-col gap-2 rounded-[14px] border p-2.5 text-left transition ${
              active
                ? "border-[var(--md-selected-bar)] bg-[var(--md-selected)]/70 shadow-xs"
                : "border-[var(--md-border)] bg-[var(--md-surface)] hover:bg-[var(--md-hover)]/65"
            }`}
          >
            <GlassPreviewThumbnail styleId={opt.id} />

            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[0.8125rem] font-semibold leading-tight text-[var(--md-text)]">
                    {label}
                  </span>
                  {badge && (
                    <span className="inline-flex items-center rounded-full bg-[var(--md-selected)] px-1.5 py-0.5 text-[0.6875rem] font-medium leading-none text-[var(--md-accent)]">
                      {badge}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[0.75rem] leading-snug text-[var(--md-text-3)]">
                  {desc}
                </p>
              </div>
              {active && (
                <CheckIcon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--md-selected-bar)]" />
              )}
            </div>
          </button>
        );
      })}
    </div>
  );
}
