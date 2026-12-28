"use client";

import { useEffect, useRef, useState } from "react";
import { ApiRequestError, exportBackupApi, type ClientAccount } from "@/lib/client/api";
import { getTranslator } from "@/lib/client/i18n";
import { useMaildockPreferences } from "@/lib/client/preferences";
import {
  DARK_THEMES,
  LIGHT_THEMES,
  useMaildockTheme,
  type ThemeDefinition,
} from "@/lib/client/theme";
import {
  fetchPreferencesApi,
  updatePreferencesApi,
} from "@/lib/client/v22-undo-api";
import {
  AMBIENT_BACKDROP_STORAGE_KEY,
  GLASS_STYLE_STORAGE_KEY,
  type AmbientBackdropId,
  type Density,
  type GlassStyle,
  type Locale,
} from "@/lib/themes";
import {
  DEFAULT_UNDO_SEND_SECONDS,
  UNDO_SEND_OPTIONS,
  type UndoSendSeconds,
} from "@/lib/v22-types";
import { BrandLogo } from "./BrandLogo";
import {
  AmbientBackdropPicker,
  GlassStylePicker,
  useMaildockAmbientBackdrop,
  useMaildockGlassStyle,
} from "./GlassStylePicker";
import {
  BellIcon,
  CheckCircleIcon,
  CheckIcon,
  CloseIcon,
  DownloadIcon,
  FilterIcon,
  GlobeIcon,
  HardDriveIcon,
  InfoCircleIcon,
  KeyboardIcon,
  LoaderIcon,
  LockIcon,
  MailIcon,
  PaletteIcon,
  SettingsIcon,
  ShieldCheckIcon,
  SlidersIcon,
} from "./Icons";
import { NotificationSettingsPanel } from "./NotificationSettingsPanel";
import { RulesSettingsPanel } from "./RulesSettingsPanel";
import { SecurityCenterPanel } from "./SecurityCenterPanel";
import { StorageSettingsPanel } from "./StorageSettingsPanel";

export type SettingsTab =
  | "appearance"
  | "language"
  | "reading"
  | "notifications"
  | "rules"
  | "storage"
  | "security"
  | "system";

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  authMode: "local" | "online";
  username: string | null;
  accounts?: ClientAccount[];
  demoMode?: boolean;
  undoSendSeconds?: UndoSendSeconds;
  onUndoSendSecondsChange?: (next: UndoSendSeconds) => void;
  initialTab?: SettingsTab;
  onOpenAccounts: () => void;
  onOpenShortcuts: () => void;
  onRulesApplied?: () => void;
}

export function SettingsModal(props: SettingsModalProps) {
  if (!props.open) return null;
  return <SettingsModalContent key={props.initialTab ?? "appearance"} {...props} />;
}

function SettingsModalContent({
  onClose,
  authMode,
  username,
  accounts,
  demoMode = false,
  undoSendSeconds: propUndoSendSeconds,
  onUndoSendSecondsChange,
  initialTab = "appearance",
  onOpenAccounts,
  onOpenShortcuts,
  onRulesApplied,
}: SettingsModalProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [exportingBackup, setExportingBackup] = useState(false);
  const [backupNotice, setBackupNotice] = useState<{ type: "ok" | "err"; text: string } | null>(
    null
  );
  const [undoSendSeconds, setUndoSendSeconds] = useState<UndoSendSeconds>(
    propUndoSendSeconds ?? DEFAULT_UNDO_SEND_SECONDS
  );
  const [savingUndo, setSavingUndo] = useState(false);
  const [undoNotice, setUndoNotice] = useState<{ type: "ok" | "warn" | "err"; text: string } | null>(
    null
  );
  const [glassNotice, setGlassNotice] = useState<{ type: "warn" | "err"; text: string } | null>(
    null
  );
  const [backdropNotice, setBackdropNotice] = useState<{
    type: "warn" | "err";
    text: string;
  } | null>(null);
  const undoOptionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const glassReqSeqRef = useRef(0);
  const glassRollbackRef = useRef<{ prev: GlassStyle; hadLocal: boolean } | null>(null);
  const backdropReqSeqRef = useRef(0);
  const backdropRollbackRef = useRef<{ prev: AmbientBackdropId; hadLocal: boolean } | null>(null);
  const { themeId, isDark, setTheme } = useMaildockTheme();
  const { glassStyle, setGlassStyle } = useMaildockGlassStyle();
  const { ambientBackdrop, setAmbientBackdrop } = useMaildockAmbientBackdrop();
  const {
    locale,
    setLocale,
    density,
    setDensity,
    defaultView,
    setDefaultView,
    shortcutsEnabled,
    setShortcutsEnabled,
  } = useMaildockPreferences();

  const tr = getTranslator(locale);

  useEffect(() => {
    let active = true;
    fetchPreferencesApi()
      .then((prefs) => {
        if (!active) return;
        setUndoSendSeconds(prefs.undoSendSeconds);
        onUndoSendSecondsChange?.(prefs.undoSendSeconds);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [onUndoSendSecondsChange]);

  const hasStoredKey = (key: string): boolean => {
    if (typeof window === "undefined") return false;
    try {
      return window.localStorage.getItem(key) !== null;
    } catch {
      return false;
    }
  };

  const handleGlassStyleChange = async (next: GlassStyle) => {
    const seq = ++glassReqSeqRef.current;
    if (glassRollbackRef.current === null) {
      glassRollbackRef.current = {
        prev: glassStyle,
        hadLocal: hasStoredKey(GLASS_STYLE_STORAGE_KEY),
      };
    }
    setGlassStyle(next);
    setGlassNotice(null);
    if (demoMode) {
      glassRollbackRef.current = null;
      setGlassNotice({ type: "warn", text: tr("settings.appearance.glassDemoLocalOnly") });
      return;
    }
    try {
      await updatePreferencesApi({ glassStyle: next });
      if (seq === glassReqSeqRef.current) {
        glassRollbackRef.current = null;
      }
    } catch (err) {
      if (seq !== glassReqSeqRef.current) return;
      const snap = glassRollbackRef.current;
      glassRollbackRef.current = null;
      if (err instanceof ApiRequestError && err.status === 403) {
        setGlassNotice({ type: "warn", text: tr("settings.appearance.glassDemoLocalOnly") });
      } else {
        if (snap) {
          const prev = snap.prev;
          if (snap.hadLocal) {
            setGlassStyle(prev);
          } else {
            setGlassStyle(prev, { persist: false, clearStorage: true });
          }
        }
        setGlassNotice({
          type: "err",
          text: err instanceof Error ? err.message : tr("workspace.toastActionFail"),
        });
      }
    }
  };

  const handleAmbientBackdropChange = async (next: AmbientBackdropId) => {
    const seq = ++backdropReqSeqRef.current;
    if (backdropRollbackRef.current === null) {
      backdropRollbackRef.current = {
        prev: ambientBackdrop,
        hadLocal: hasStoredKey(AMBIENT_BACKDROP_STORAGE_KEY),
      };
    }
    setAmbientBackdrop(next);
    setBackdropNotice(null);
    if (demoMode) {
      backdropRollbackRef.current = null;
      setBackdropNotice({ type: "warn", text: tr("settings.appearance.backdropDemoLocalOnly") });
      return;
    }
    try {
      await updatePreferencesApi({ ambientBackdrop: next });
      if (seq === backdropReqSeqRef.current) {
        backdropRollbackRef.current = null;
      }
    } catch (err) {
      if (seq !== backdropReqSeqRef.current) return;
      const snap = backdropRollbackRef.current;
      backdropRollbackRef.current = null;
      if (err instanceof ApiRequestError && err.status === 403) {
        setBackdropNotice({
          type: "warn",
          text: tr("settings.appearance.backdropDemoLocalOnly"),
        });
      } else {
        if (snap) {
          const prev = snap.prev;
          if (snap.hadLocal) {
            setAmbientBackdrop(prev);
          } else {
            setAmbientBackdrop(prev, { persist: false, clearStorage: true });
          }
        }
        setBackdropNotice({
          type: "err",
          text: err instanceof Error ? err.message : tr("workspace.toastActionFail"),
        });
      }
    }
  };

  const handleUndoSendChange = async (next: UndoSendSeconds) => {
    if (savingUndo) return;
    const prev = undoSendSeconds;
    setUndoSendSeconds(next);
    onUndoSendSecondsChange?.(next);
    setUndoNotice(null);
    if (demoMode) {
      setUndoNotice({ type: "warn", text: tr("settings.reading.undoDemoHint") });
      return;
    }
    setSavingUndo(true);
    try {
      const updated = await updatePreferencesApi({ undoSendSeconds: next });
      setUndoSendSeconds(updated.undoSendSeconds);
      onUndoSendSecondsChange?.(updated.undoSendSeconds);
      setUndoNotice({ type: "ok", text: tr("settings.reading.undoSaved") });
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 403) {
        setUndoNotice({ type: "warn", text: tr("settings.reading.undoDemoHint") });
      } else {
        setUndoSendSeconds(prev);
        onUndoSendSecondsChange?.(prev);
        setUndoNotice({
          type: "err",
          text: err instanceof Error ? err.message : tr("workspace.toastActionFail"),
        });
      }
    } finally {
      setSavingUndo(false);
    }
  };

  const handleUndoRadioKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.nativeEvent.isComposing || savingUndo) return;
    const count = UNDO_SEND_OPTIONS.length;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault();
      const nextIdx = (idx + 1) % count;
      void handleUndoSendChange(UNDO_SEND_OPTIONS[nextIdx]!);
      undoOptionRefs.current[nextIdx]?.focus();
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault();
      const prevIdx = (idx - 1 + count) % count;
      void handleUndoSendChange(UNDO_SEND_OPTIONS[prevIdx]!);
      undoOptionRefs.current[prevIdx]?.focus();
    }
  };

  const tabs: Array<{ id: SettingsTab; label: string; icon: typeof PaletteIcon }> = [
    { id: "appearance", label: tr("settings.tab.appearance"), icon: PaletteIcon },
    { id: "language", label: tr("settings.tab.language"), icon: GlobeIcon },
    { id: "reading", label: tr("settings.tab.reading"), icon: SlidersIcon },
    { id: "notifications", label: tr("settings.tab.notifications"), icon: BellIcon },
    { id: "rules", label: tr("settings.tab.rules"), icon: FilterIcon },
    { id: "storage", label: tr("settings.tab.storage"), icon: HardDriveIcon },
    { id: "security", label: tr("settings.tab.security"), icon: ShieldCheckIcon },
    { id: "system", label: tr("settings.tab.system"), icon: InfoCircleIcon },
  ];

  const handleExportBackup = async () => {
    setExportingBackup(true);
    setBackupNotice(null);
    try {
      const { blob, filename } = await exportBackupApi();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setBackupNotice({ type: "ok", text: tr("settings.system.exportBackupDone") });
    } catch (err) {
      setBackupNotice({
        type: "err",
        text: err instanceof Error ? err.message : tr("settings.system.exportBackupFail"),
      });
    } finally {
      setExportingBackup(false);
    }
  };

  const renderThemeGrid = (title: string, items: ThemeDefinition[]) => (
    <div className="space-y-2 p-3.5">
      <div className="text-[0.75rem] font-semibold text-[var(--md-text-2)]">{title}</div>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {items.map((item, idx) => {
          const selected = item.id === themeId;
          const isFeaturedHero = items.length % 2 === 1 && idx === 0;
          const primaryName = locale === "en" ? item.nameEn : item.nameZh;
          const secondaryName = locale === "en" ? item.nameZh : item.nameEn;
          const tagline = locale === "en" ? item.taglineEn : item.taglineZh;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTheme(item.id)}
              aria-pressed={selected}
              className={`group flex flex-col gap-2 rounded-[10px] border p-2.5 text-left transition active:scale-[0.98] ${
                isFeaturedHero ? "sm:col-span-2" : ""
              } ${
                selected
                  ? "border-[var(--md-selected-bar)] bg-[var(--md-selected)]"
                  : "border-[var(--md-border)] bg-[var(--md-bg)] hover:bg-[var(--md-hover)]"
              }`}
            >
              {/* Mini 3-pane visual preview */}
              <div
                className="flex h-11 w-full overflow-hidden rounded-[6px] border"
                style={{
                  borderColor: item.tokens.border,
                  backgroundColor: item.tokens.bg,
                }}
                aria-hidden="true"
              >
                <div
                  className="flex w-1/4 flex-col gap-1 border-r p-1.5"
                  style={{
                    backgroundColor: item.tokens.sidebar,
                    borderColor: item.tokens.border,
                  }}
                >
                  <span
                    className="h-1.5 w-3/4 rounded-full"
                    style={{ backgroundColor: item.tokens.accent }}
                  />
                  <span
                    className="h-1 w-full rounded-full opacity-40"
                    style={{ backgroundColor: item.tokens.text2 }}
                  />
                  <span
                    className="h-1 w-2/3 rounded-full opacity-30"
                    style={{ backgroundColor: item.tokens.text3 }}
                  />
                </div>
                <div
                  className="flex w-1/3 flex-col gap-1 border-r p-1.5"
                  style={{
                    backgroundColor: item.tokens.list,
                    borderColor: item.tokens.border,
                  }}
                >
                  <div
                    className="rounded px-1 py-0.5"
                    style={{
                      backgroundColor: item.tokens.selected,
                      borderLeft: `2px solid ${item.tokens.selectedBar}`,
                    }}
                  >
                    <div
                      className="h-1 w-4/5 rounded-full"
                      style={{ backgroundColor: item.tokens.text }}
                    />
                  </div>
                  <div
                    className="h-1 w-2/3 rounded-full opacity-35"
                    style={{ backgroundColor: item.tokens.text3 }}
                  />
                </div>
                <div
                  className="flex flex-1 flex-col justify-between p-1.5"
                  style={{ backgroundColor: item.tokens.surface }}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span
                      className="h-1.5 w-1/2 rounded-full"
                      style={{ backgroundColor: item.tokens.text }}
                    />
                    <span
                      className="h-2 w-4 rounded-full"
                      style={{ backgroundColor: item.badges["163"].bg }}
                    />
                  </div>
                  <div className="flex items-center gap-1">
                    <span
                      className="h-1.5 w-6 rounded-full"
                      style={{ backgroundColor: item.tokens.primary }}
                    />
                    <span
                      className="h-1 w-8 rounded-full opacity-35"
                      style={{ backgroundColor: item.tokens.text3 }}
                    />
                  </div>
                </div>
              </div>

              {/* Theme metadata */}
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-baseline gap-2">
                    <span className="truncate text-[0.8125rem] font-semibold text-[var(--md-text)]">
                      {primaryName}
                    </span>
                    {isFeaturedHero && (
                      <span className="hidden truncate text-[0.6875rem] text-[var(--md-text-3)] sm:inline">
                        {tagline}
                      </span>
                    )}
                  </div>
                  <div className="truncate text-[0.6875rem] text-[var(--md-text-3)]">
                    {secondaryName}
                  </div>
                </div>
                {selected && (
                  <CheckCircleIcon className="h-4 w-4 shrink-0 text-[var(--md-selected-bar)]" />
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );

  const densityOptions: Array<{ id: Density; label: string; desc: string }> = [
    {
      id: "compact",
      label: tr("settings.density.compact"),
      desc: tr("settings.density.compactDesc"),
    },
    {
      id: "comfortable",
      label: tr("settings.density.comfortable"),
      desc: tr("settings.density.comfortableDesc"),
    },
    {
      id: "relaxed",
      label: tr("settings.density.relaxed"),
      desc: tr("settings.density.relaxedDesc"),
    },
  ];

  const localeOptions: Array<{ id: Locale; badge: string; label: string; desc: string }> = [
    {
      id: "zh-CN",
      badge: "简",
      label: tr("settings.language.zhLabel"),
      desc: tr("settings.language.zhDesc"),
    },
    {
      id: "en",
      badge: "En",
      label: tr("settings.language.enLabel"),
      desc: tr("settings.language.enDesc"),
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
        style={{ boxShadow: "var(--md-shadow-modal)" }}
        className="flex h-[580px] max-h-[86vh] w-[740px] max-w-[94vw] flex-col overflow-hidden rounded-[22px] border border-[var(--md-border)] bg-[var(--md-surface)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--md-border)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-[10px] bg-[var(--md-surface-2)] text-[var(--md-accent)]">
              <SettingsIcon className="h-4 w-4" />
            </div>
            <div>
              <h2
                id="settings-modal-title"
                className="text-[0.9375rem] font-semibold tracking-apple text-[var(--md-text)]"
              >
                {tr("settings.title")}
              </h2>
              <p className="text-[0.75rem] text-[var(--md-text-3)]">{tr("settings.subtitle")}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] text-[var(--md-text-3)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)] md:min-h-[32px] md:min-w-[32px]"
            aria-label={tr("common.close")}
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        {/* Body: Apple System Settings 2-Column Split */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
          {/* Left Navigation Rail */}
          <nav
            role="tablist"
            aria-label={tr("settings.title")}
            className="flex shrink-0 gap-1 overflow-x-auto border-b border-[var(--md-border)] bg-[var(--md-sidebar)]/80 p-2.5 md:w-48 md:flex-col md:overflow-x-visible md:overflow-y-auto md:border-b-0 md:border-r"
          >
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex min-h-[44px] shrink-0 items-center gap-2.5 rounded-[10px] px-3 py-2 text-[0.78125rem] transition md:min-h-[34px] md:w-full ${
                    active
                      ? "bg-[var(--md-selected)] font-semibold text-[var(--md-text)]"
                      : "text-[var(--md-text-2)] hover:bg-[var(--md-hover)] hover:text-[var(--md-text)]"
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      active ? "text-[var(--md-selected-bar)]" : "text-[var(--md-text-3)]"
                    }`}
                  />
                  <span className="truncate">{tab.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right Content Panel (Apple Grouped Inset List Canvas) */}
          <div className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-[var(--md-grouped)] p-5">
            {activeTab === "appearance" && (
              <div className="space-y-5">
                <div>
                  <div className="md-inset-section-title">
                    {tr("settings.appearance.themeHeading")}
                  </div>
                  <p className="mb-2.5 px-3.5 text-[0.75rem] text-[var(--md-text-2)]">
                    {tr("settings.appearance.themeDesc")}
                  </p>
                  <div className="md-inset-group">
                    {renderThemeGrid(tr("settings.appearance.lightSection"), LIGHT_THEMES)}
                    <div className="mx-3.5 border-t border-[var(--md-separator)]" />
                    {renderThemeGrid(tr("settings.appearance.darkSection"), DARK_THEMES)}
                  </div>
                </div>

                <div>
                  <div className="md-inset-section-title">
                    {tr("settings.appearance.glassHeading")}
                  </div>
                  <p className="mb-2.5 px-3.5 text-[0.75rem] text-[var(--md-text-2)]">
                    {tr("settings.appearance.glassDesc")}
                  </p>
                  <div className="md-inset-group p-3.5">
                    <GlassStylePicker
                      value={glassStyle}
                      onChange={(next) => void handleGlassStyleChange(next)}
                      locale={locale}
                    />
                    {glassNotice && (
                      <p
                        role={glassNotice.type === "err" ? "alert" : "status"}
                        style={{
                          color:
                            glassNotice.type === "err"
                              ? "var(--md-danger-text)"
                              : "var(--md-warn-text)",
                        }}
                        className="mt-2.5 text-[0.75rem] font-medium"
                      >
                        {glassNotice.text}
                      </p>
                    )}

                    <div className="my-3.5 border-t border-[var(--md-separator)]" />

                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[0.75rem] font-semibold text-[var(--md-text-2)]">
                          {tr("settings.appearance.backdropHeading")}
                        </span>
                        <span className="text-[0.6875rem] text-[var(--md-text-3)]">
                          {glassStyle === "solid"
                            ? tr("settings.appearance.backdropSolidHint")
                            : tr("settings.appearance.backdropDesc")}
                        </span>
                      </div>
                      <AmbientBackdropPicker
                        value={ambientBackdrop}
                        onChange={(next) => void handleAmbientBackdropChange(next)}
                        locale={locale}
                        isDark={isDark}
                        disabled={glassStyle === "solid"}
                      />
                      {backdropNotice && (
                        <p
                          role={backdropNotice.type === "err" ? "alert" : "status"}
                          style={{
                            color:
                              backdropNotice.type === "err"
                                ? "var(--md-danger-text)"
                                : "var(--md-warn-text)",
                          }}
                          className="text-[0.75rem] font-medium"
                        >
                          {backdropNotice.text}
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                <div>
                  <div className="md-inset-section-title">
                    {tr("settings.appearance.densityHeading")}
                  </div>
                  <p className="mb-2.5 px-3.5 text-[0.75rem] text-[var(--md-text-2)]">
                    {tr("settings.appearance.densityDesc")}
                  </p>
                  <div className="md-inset-group">
                    {densityOptions.map((opt) => {
                      const active = density === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setDensity(opt.id)}
                          aria-pressed={active}
                          className={`md-inset-row w-full text-left transition ${
                            active
                              ? "bg-[var(--md-selected)]/65"
                              : "hover:bg-[var(--md-hover)]/65"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-[0.8125rem] font-semibold text-[var(--md-text)]">
                              {opt.label}
                            </div>
                            <div className="text-[0.75rem] text-[var(--md-text-3)]">{opt.desc}</div>
                          </div>
                          {active && (
                            <CheckIcon className="h-4 w-4 shrink-0 text-[var(--md-selected-bar)]" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {activeTab === "language" && (
              <div className="space-y-4">
                <div>
                  <div className="md-inset-section-title">{tr("settings.language.heading")}</div>
                  <p className="mb-2.5 px-3.5 text-[0.75rem] text-[var(--md-text-2)]">
                    {tr("settings.language.desc")}
                  </p>
                  <div className="md-inset-group">
                    {localeOptions.map((opt) => {
                      const active = locale === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setLocale(opt.id)}
                          aria-pressed={active}
                          className={`md-inset-row w-full text-left transition ${
                            active
                              ? "bg-[var(--md-selected)]/65"
                              : "hover:bg-[var(--md-hover)]/65"
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] text-[0.8125rem] font-semibold text-[var(--md-accent)]">
                              {opt.badge}
                            </span>
                            <div className="min-w-0">
                              <div className="text-[0.8125rem] font-semibold text-[var(--md-text)]">
                                {opt.label}
                              </div>
                              <div className="text-[0.75rem] text-[var(--md-text-3)]">
                                {opt.desc}
                              </div>
                            </div>
                          </div>
                          {active && (
                            <CheckCircleIcon className="h-4 w-4 shrink-0 text-[var(--md-selected-bar)]" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {activeTab === "reading" && (
              <div className="space-y-5">
                {/* Default email view */}
                <div>
                  <div className="md-inset-section-title">
                    {tr("settings.reading.defaultViewHeading")}
                  </div>
                  <p className="mb-2.5 px-3.5 text-[0.75rem] text-[var(--md-text-2)]">
                    {tr("settings.reading.defaultViewDesc")}
                  </p>

                  <div className="md-inset-group">
                    {(
                      [
                        {
                          id: "html",
                          label: tr("settings.reading.viewHtml"),
                          desc: tr("settings.reading.viewHtmlDesc"),
                        },
                        {
                          id: "text",
                          label: tr("settings.reading.viewText"),
                          desc: tr("settings.reading.viewTextDesc"),
                        },
                      ] as const
                    ).map((opt) => {
                      const active = defaultView === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setDefaultView(opt.id)}
                          aria-pressed={active}
                          className={`md-inset-row w-full text-left transition ${
                            active
                              ? "bg-[var(--md-selected)]/65"
                              : "hover:bg-[var(--md-hover)]/65"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-[0.8125rem] font-semibold text-[var(--md-text)]">
                              {opt.label}
                            </div>
                            <div className="text-[0.75rem] text-[var(--md-text-3)]">{opt.desc}</div>
                          </div>
                          {active && (
                            <CheckCircleIcon className="h-4 w-4 shrink-0 text-[var(--md-selected-bar)]" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Undo Send Grace Window (0 / 30 / 60 / 120s) */}
                <div>
                  <div className="md-inset-section-title">
                    {tr("settings.reading.undoSendHeading")}
                  </div>
                  <p className="mb-2.5 px-3.5 text-[0.75rem] text-[var(--md-text-2)]">
                    {tr("settings.reading.undoSendDesc")}
                  </p>
                  <div className="md-inset-group p-3.5">
                    <div
                      role="radiogroup"
                      aria-label={tr("settings.reading.undoSendHeading")}
                      className="grid grid-cols-2 gap-2 sm:grid-cols-4"
                    >
                      {UNDO_SEND_OPTIONS.map((sec, idx) => {
                        const active = undoSendSeconds === sec;
                        const label =
                          sec === 0
                            ? tr("settings.reading.undoOption0")
                            : sec === 30
                              ? tr("settings.reading.undoOption30")
                              : sec === 60
                                ? tr("settings.reading.undoOption60")
                                : tr("settings.reading.undoOption120");
                        return (
                          <button
                            key={sec}
                            ref={(el) => {
                              undoOptionRefs.current[idx] = el;
                            }}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            aria-disabled={savingUndo}
                            tabIndex={active ? 0 : -1}
                            onClick={() => void handleUndoSendChange(sec)}
                            onKeyDown={(e) => handleUndoRadioKeyDown(e, idx)}
                            className={`flex min-h-[44px] items-center justify-center rounded-[10px] border px-2.5 py-2 text-center text-[0.78125rem] font-medium tabular-nums transition aria-disabled:opacity-60 md:min-h-[36px] ${
                              active
                                ? "border-[var(--md-selected-bar)] bg-[var(--md-selected)] font-semibold text-[var(--md-text)]"
                                : "border-[var(--md-border)] bg-[var(--md-bg)] text-[var(--md-text-2)] hover:bg-[var(--md-hover)] hover:text-[var(--md-text)]"
                            }`}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                    {undoNotice && (
                      <p
                        role="status"
                        style={{
                          color:
                            undoNotice.type === "err"
                              ? "var(--md-danger-text)"
                              : undoNotice.type === "warn"
                                ? "var(--md-warn-text)"
                                : "var(--md-ok-text)",
                        }}
                        className="mt-2.5 text-[0.75rem] font-medium"
                      >
                        {undoNotice.text}
                      </p>
                    )}
                  </div>
                </div>

                {/* Privacy & Shortcuts grouped card */}
                <div className="md-inset-group">
                  <div className="md-inset-row flex-col items-stretch gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <ShieldCheckIcon
                          className="h-4 w-4 shrink-0"
                          style={{ color: "var(--md-ok-icon)" }}
                        />
                        <span className="text-[0.8125rem] font-semibold text-[var(--md-text)]">
                          {tr("settings.reading.privacyHeading")}
                        </span>
                      </div>
                      <span
                        style={{
                          color: "var(--md-ok-text)",
                          backgroundColor: "var(--md-ok-bg)",
                          borderColor: "var(--md-ok-border)",
                        }}
                        className="rounded-full border px-2.5 py-0.5 text-[0.6875rem] font-semibold"
                      >
                        {tr("settings.reading.privacyBadge")}
                      </span>
                    </div>
                    <p className="text-[0.75rem] leading-relaxed text-[var(--md-text-2)]">
                      {tr("settings.reading.privacyDesc")}
                    </p>
                  </div>

                  <div className="md-inset-row">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 text-[0.8125rem] font-semibold text-[var(--md-text)]">
                        <KeyboardIcon className="h-4 w-4 shrink-0 text-[var(--md-accent)]" />
                        <span>{tr("settings.reading.shortcutsHeading")}</span>
                      </div>
                      <p className="text-[0.75rem] text-[var(--md-text-2)]">
                        {tr("settings.reading.shortcutsDesc")}
                      </p>
                    </div>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={shortcutsEnabled}
                      aria-label={tr("settings.reading.shortcutsHeading")}
                      onClick={() => setShortcutsEnabled(!shortcutsEnabled)}
                      className="md-switch"
                    />
                  </div>
                </div>
              </div>
            )}

            {activeTab === "notifications" && (
              <NotificationSettingsPanel
                locale={locale}
                accounts={accounts}
                demoMode={demoMode}
              />
            )}

            {activeTab === "rules" && (
              <RulesSettingsPanel accounts={accounts} onRulesApplied={onRulesApplied} />
            )}

            {activeTab === "storage" && <StorageSettingsPanel />}

            {activeTab === "security" && (
              <SecurityCenterPanel
                authMode={authMode}
                username={username}
                onOpenAccounts={() => {
                  onClose();
                  onOpenAccounts();
                }}
              />
            )}

            {activeTab === "system" && (
              <div className="space-y-5">
                {/* Version & Mode grouped card */}
                <div>
                  <div className="md-inset-section-title">
                    {tr("settings.system.versionHeading")}
                  </div>
                  <div className="md-inset-group">
                    <div className="md-inset-row">
                      <div className="flex items-center gap-2.5">
                        <BrandLogo size="sm" />
                        <span className="text-[0.8125rem] text-[var(--md-text-2)]">
                          {tr("settings.system.versionLabel")}
                        </span>
                      </div>
                      <span className="font-mono text-[0.8125rem] font-medium tabular-nums text-[var(--md-text)]">
                        Maildock v2.2.0
                      </span>
                    </div>
                    <div className="md-inset-row">
                      <span className="text-[0.8125rem] text-[var(--md-text-2)]">
                        {tr("settings.system.modeLabel")}
                      </span>
                      <span className="text-[0.8125rem] font-medium text-[var(--md-text)]">
                        {authMode === "online"
                          ? tr("settings.system.modeOnline")
                          : tr("settings.system.modeLocal")}
                      </span>
                    </div>
                    {authMode === "online" && username && (
                      <div className="md-inset-row">
                        <span className="text-[0.8125rem] text-[var(--md-text-2)]">
                          {tr("settings.system.userLabel")}
                        </span>
                        <span className="text-[0.8125rem] font-medium text-[var(--md-text)]">
                          {username}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Encryption & Non-sensitive Backup Export grouped card */}
                <div>
                  <div className="md-inset-section-title">
                    {tr("settings.system.encryptionHeading")}
                  </div>
                  <div className="md-inset-group">
                    <div className="md-inset-row flex-col items-start gap-1.5">
                      <div className="flex items-center gap-2 text-[0.8125rem] font-semibold text-[var(--md-text)]">
                        <LockIcon className="h-4 w-4 text-[var(--md-ok-icon)]" />
                        <span>{tr("settings.system.encryptionHeading")}</span>
                      </div>
                      <p className="text-[0.75rem] leading-relaxed text-[var(--md-text-2)]">
                        {tr("settings.system.encryptionDesc")}
                      </p>
                    </div>

                    <div className="md-inset-row flex-col items-start gap-2.5">
                      <div>
                        <div className="text-[0.8125rem] font-semibold text-[var(--md-text)]">
                          {tr("settings.system.backupHeading")}
                        </div>
                        <p className="mt-0.5 text-[0.75rem] leading-relaxed text-[var(--md-text-2)]">
                          {tr("settings.system.backupDesc")}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          disabled={exportingBackup}
                          onClick={() => void handleExportBackup()}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-3.5 py-2 text-[0.78125rem] font-medium text-[var(--md-text)] transition hover:bg-[var(--md-hover)] active:scale-[0.98] disabled:opacity-50 md:min-h-[34px]"
                        >
                          {exportingBackup ? (
                            <LoaderIcon className="h-3.5 w-3.5" />
                          ) : (
                            <DownloadIcon className="h-3.5 w-3.5 text-[var(--md-accent)]" />
                          )}
                          <span>
                            {exportingBackup
                              ? tr("settings.system.exportingBackup")
                              : tr("settings.system.exportBackup")}
                          </span>
                        </button>
                        {backupNotice && (
                          <span
                            style={{
                              color:
                                backupNotice.type === "err"
                                  ? "var(--md-danger-text)"
                                  : "var(--md-ok-text)",
                            }}
                            className="text-[0.75rem]"
                          >
                            {backupNotice.text}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Quick actions */}
                <div>
                  <div className="md-inset-section-title">
                    {tr("settings.system.quickLinksHeading")}
                  </div>
                  <div className="md-inset-group">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenAccounts();
                      }}
                      className="md-inset-row w-full text-left text-[0.8125rem] font-medium text-[var(--md-text)] transition hover:bg-[var(--md-hover)]/65"
                    >
                      <span className="flex items-center gap-2.5">
                        <MailIcon className="h-4 w-4 text-[var(--md-accent)]" />
                        <span>{tr("settings.system.manageAccounts")}</span>
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenShortcuts();
                      }}
                      className="md-inset-row w-full text-left text-[0.8125rem] font-medium text-[var(--md-text)] transition hover:bg-[var(--md-hover)]/65"
                    >
                      <span className="flex items-center gap-2.5">
                        <KeyboardIcon className="h-4 w-4 text-[var(--md-accent)]" />
                        <span>{tr("settings.system.viewShortcuts")}</span>
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
