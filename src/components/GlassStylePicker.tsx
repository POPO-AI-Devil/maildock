"use client";

import { useCallback, useEffect, useId, useRef, useSyncExternalStore } from "react";
import { useMaildockPreferences } from "@/lib/client/preferences";
import {
  AMBIENT_BACKDROP_OPTIONS,
  DEFAULT_AMBIENT_BACKDROP,
  DEFAULT_GLASS_STYLE,
  GLASS_STYLE_OPTIONS,
  applyAmbientBackdrop,
  applyGlassStyleToDocument,
  readAmbientBackdrop,
  readGlassStyle,
  setMaildockAmbientBackdrop,
  setMaildockGlassStyle,
  subscribeAmbientBackdrop,
  subscribeGlassStyle,
  type AmbientBackdropId,
  type GlassStyle,
  type Locale,
  type PreferenceWriteOptions,
} from "@/lib/themes";
import { CheckIcon } from "./Icons";

function getServerGlassStyleSnapshot(): GlassStyle {
  return DEFAULT_GLASS_STYLE;
}

function getServerAmbientBackdropSnapshot(): AmbientBackdropId {
  return DEFAULT_AMBIENT_BACKDROP;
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

  const setGlassStyle = useCallback(
    (next: GlassStyle, options?: PreferenceWriteOptions) => {
      setMaildockGlassStyle(next, options);
    },
    []
  );

  return { glassStyle, setGlassStyle };
}

export function useMaildockAmbientBackdrop() {
  const ambientBackdrop = useSyncExternalStore(
    subscribeAmbientBackdrop,
    readAmbientBackdrop,
    getServerAmbientBackdropSnapshot
  );

  useEffect(() => {
    applyAmbientBackdrop(ambientBackdrop);
  }, [ambientBackdrop]);

  const setAmbientBackdrop = useCallback(
    (next: AmbientBackdropId, options?: PreferenceWriteOptions) => {
      setMaildockAmbientBackdrop(next, options);
    },
    []
  );

  return { ambientBackdrop, setAmbientBackdrop };
}

export interface GlassStylePickerProps {
  value?: GlassStyle;
  onChange?: (next: GlassStyle) => void;
  locale?: Locale;
  disabled?: boolean;
  className?: string;
}

function GlassPreviewThumbnail({ styleId }: { styleId: GlassStyle }) {
  if (styleId === "crystal") {
    return (
      <div
        aria-hidden="true"
        className="relative h-14 w-full overflow-hidden rounded-[10px] border border-[var(--md-border-soft)] p-1.5"
        style={{ background: "var(--md-ambient-canvas)" }}
      >
        <div
          className="pointer-events-none absolute -inset-2 -rotate-6 blur-sm"
          style={{ background: "var(--md-ambient-ribbon)", opacity: 0.95 }}
        />
        <div
          className="pointer-events-none absolute -left-2 -top-2 h-10 w-10 rounded-full blur-sm"
          style={{ background: "var(--md-ambient-orb-1)", opacity: 0.95 }}
        />
        <div
          className="pointer-events-none absolute -bottom-2 right-0 h-10 w-10 rounded-full blur-sm"
          style={{ background: "var(--md-ambient-orb-2)", opacity: 0.92 }}
        />
        <div className="relative flex h-full gap-1">
          <div
            className="h-full w-4 shrink-0 rounded-[5px] border"
            style={{
              backgroundColor: "var(--md-crystal-surface)",
              borderColor: "var(--md-glass-highlight)",
              boxShadow: "inset 0 1px 0 var(--md-glass-highlight)",
            }}
          />
          <div
            className="h-full w-7 shrink-0 rounded-[5px] border p-1"
            style={{
              backgroundColor: "var(--md-crystal-list-bg)",
              borderColor: "var(--md-glass-highlight)",
              boxShadow: "inset 0 1px 0 var(--md-glass-highlight)",
            }}
          >
            <div
              className="mb-1 h-1.5 w-full rounded-full"
              style={{ backgroundColor: "var(--md-glass-selected)" }}
            />
            <div
              className="h-1 w-3/4 rounded-full opacity-55"
              style={{ backgroundColor: "var(--md-text-3)" }}
            />
          </div>
          <div
            className="flex h-full flex-1 flex-col rounded-[5px] border p-1"
            style={{
              backgroundColor: "var(--md-crystal-card-bg)",
              borderColor: "var(--md-glass-highlight)",
              boxShadow: "inset 0 1px 0 var(--md-glass-highlight)",
            }}
          >
            <div
              className="mb-1 h-1 w-2/3 rounded-full"
              style={{ backgroundColor: "var(--md-accent)" }}
            />
            <div
              className="flex-1 rounded-[3px] p-0.5"
              style={{ backgroundColor: "var(--md-surface)" }}
            >
              <div
                className="h-1 w-4/5 rounded-full opacity-40"
                style={{ backgroundColor: "var(--md-text-2)" }}
              />
            </div>
          </div>
        </div>
      </div>
    );
  }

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
            className="flex h-full flex-1 flex-col rounded-[5px] border p-1"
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
          className="pointer-events-none absolute inset-0 opacity-50 blur-lg"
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
  disabled = false,
  className = "",
}: GlassStylePickerProps) {
  const { glassStyle: storedGlassStyle, setGlassStyle } = useMaildockGlassStyle();
  const { locale: storedLocale } = useMaildockPreferences();

  const currentStyle = value ?? storedGlassStyle;
  const locale = localeProp ?? storedLocale;
  const isEn = locale === "en";
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleSelect = (next: GlassStyle) => {
    if (disabled) return;
    if (onChange) {
      onChange(next);
    } else {
      setGlassStyle(next);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.nativeEvent.isComposing || disabled) return;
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
      className={`grid grid-cols-1 gap-2.5 sm:grid-cols-2 ${className}`.trim()}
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
            aria-disabled={disabled}
            tabIndex={active ? 0 : -1}
            onClick={() => handleSelect(opt.id)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className={`group flex min-h-[44px] flex-col gap-2 rounded-[14px] border p-2.5 text-left transition aria-disabled:opacity-60 ${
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

export interface AmbientBackdropPickerProps {
  value?: AmbientBackdropId;
  onChange?: (next: AmbientBackdropId) => void;
  locale?: Locale;
  isDark?: boolean;
  disabled?: boolean;
  className?: string;
}

export function AmbientBackdropPicker({
  value,
  onChange,
  locale: localeProp,
  isDark = false,
  disabled = false,
  className = "",
}: AmbientBackdropPickerProps) {
  const { ambientBackdrop: storedBackdrop, setAmbientBackdrop } = useMaildockAmbientBackdrop();
  const { locale: storedLocale } = useMaildockPreferences();

  const currentBackdrop = value ?? storedBackdrop;
  const locale = localeProp ?? storedLocale;
  const isEn = locale === "en";
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const idPrefix = useId();

  const handleSelect = (next: AmbientBackdropId) => {
    if (disabled) return;
    if (onChange) {
      onChange(next);
    } else {
      setAmbientBackdrop(next);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.nativeEvent.isComposing || disabled) return;
    const count = AMBIENT_BACKDROP_OPTIONS.length;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault();
      const nextIdx = (idx + 1) % count;
      handleSelect(AMBIENT_BACKDROP_OPTIONS[nextIdx]!.id);
      optionRefs.current[nextIdx]?.focus();
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault();
      const prevIdx = (idx - 1 + count) % count;
      handleSelect(AMBIENT_BACKDROP_OPTIONS[prevIdx]!.id);
      optionRefs.current[prevIdx]?.focus();
    }
  };

  return (
    <div
      role="radiogroup"
      aria-label={isEn ? "Ambient backdrop scene" : "底布光景预设"}
      className={`grid grid-cols-2 gap-2 sm:grid-cols-4 ${className}`.trim()}
    >
      {AMBIENT_BACKDROP_OPTIONS.map((opt, idx) => {
        const active = currentBackdrop === opt.id;
        const label = isEn ? opt.labelEn : opt.labelZh;
        const desc = isEn ? opt.descEn : opt.descZh;
        const descId = `${idPrefix}-backdrop-desc-${opt.id}`;
        const [c1, c2, c3] = isDark ? opt.previewDark : opt.previewLight;

        return (
          <button
            key={opt.id}
            ref={(el) => {
              optionRefs.current[idx] = el;
            }}
            type="button"
            role="radio"
            aria-checked={active}
            aria-disabled={disabled}
            aria-describedby={descId}
            tabIndex={active ? 0 : -1}
            title={desc}
            onClick={() => handleSelect(opt.id)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className={`group flex min-h-[44px] flex-col gap-1.5 rounded-[12px] border p-2 text-left transition aria-disabled:cursor-not-allowed aria-disabled:opacity-55 ${
              active && !disabled
                ? "border-[var(--md-selected-bar)] bg-[var(--md-selected)]/70 shadow-xs"
                : "border-[var(--md-border)] bg-[var(--md-surface)] hover:bg-[var(--md-hover)]/65"
            }`}
          >
            <span id={descId} className="sr-only">
              {desc}
            </span>
            {/* Color swatch preview bar */}
            <div
              aria-hidden="true"
              className="relative h-7 w-full overflow-hidden rounded-[7px] border border-[var(--md-border-soft)]"
              style={{
                background: `linear-gradient(135deg, ${c1} 0%, ${c2} 52%, ${c3} 100%)`,
              }}
            >
              <div
                className="absolute inset-x-1.5 bottom-1 h-2.5 rounded-[4px] border"
                style={{
                  backgroundColor: isDark
                    ? "rgba(14, 17, 23, 0.42)"
                    : "rgba(255, 255, 255, 0.46)",
                  borderColor: isDark
                    ? "rgba(255, 255, 255, 0.25)"
                    : "rgba(255, 255, 255, 0.8)",
                }}
              />
            </div>

            <div className="flex items-center justify-between gap-1">
              <span className="truncate text-[0.75rem] font-semibold leading-tight text-[var(--md-text)]">
                {label}
              </span>
              {active && !disabled && (
                <CheckIcon className="h-3.5 w-3.5 shrink-0 text-[var(--md-selected-bar)]" />
              )}
            </div>
          </button>
        );
      })}
    </div>
  );
}
