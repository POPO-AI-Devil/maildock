"use client";

import { useState } from "react";
import { exportBackupApi, type ClientAccount } from "@/lib/client/api";
import { getTranslator } from "@/lib/client/i18n";
import { useMaildockPreferences } from "@/lib/client/preferences";
import {
  DARK_THEMES,
  LIGHT_THEMES,
  useMaildockTheme,
  type ThemeDefinition,
} from "@/lib/client/theme";
import type { Density, Locale } from "@/lib/themes";
import { BrandLogo } from "./BrandLogo";
import {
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
import { RulesSettingsPanel } from "./RulesSettingsPanel";
import { SecurityCenterPanel } from "./SecurityCenterPanel";
import { StorageSettingsPanel } from "./StorageSettingsPanel";

export type SettingsTab =
  | "appearance"
  | "language"
  | "reading"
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
  const { themeId, setTheme } = useMaildockTheme();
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

  const tabs: Array<{ id: SettingsTab; label: string; icon: typeof PaletteIcon }> = [
    { id: "appearance", label: tr("settings.tab.appearance"), icon: PaletteIcon },
    { id: "language", label: tr("settings.tab.language"), icon: GlobeIcon },
    { id: "reading", label: tr("settings.tab.reading"), icon: SlidersIcon },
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
    <div className="space-y-2">
      <div className="text-[11.5px] font-semibold text-[var(--md-text-2)]">{title}</div>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {items.map((item) => {
          const selected = item.id === themeId;
          const primaryName = locale === "en" ? item.nameEn : item.nameZh;
          const secondaryName = locale === "en" ? item.nameZh : item.nameEn;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTheme(item.id)}
              aria-pressed={selected}
              className={`group flex flex-col gap-2.5 rounded-xl border p-3 text-left transition ${
                selected
                  ? "border-[var(--md-selected-bar)] bg-[var(--md-selected)]"
                  : "border-[var(--md-border)] bg-[var(--md-bg)] hover:bg-[var(--md-hover)]"
              }`}
            >
              {/* Mini 3-pane visual preview */}
              <div
                className="flex h-12 w-full overflow-hidden rounded-lg border"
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
                  <div className="truncate text-[13px] font-semibold text-[var(--md-text)]">
                    {primaryName}
                  </div>
                  <div className="truncate text-[11px] text-[var(--md-text-3)]">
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
        style={{ boxShadow: "var(--md-shadow-modal)" }}
        className="md-glass-panel flex h-[580px] max-h-[86vh] w-[740px] max-w-[94vw] flex-col overflow-hidden rounded-2xl border border-[var(--md-border)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--md-border)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--md-surface-2)] text-[var(--md-accent)]">
              <SettingsIcon className="h-4 w-4" />
            </div>
            <div>
              <h2
                id="settings-modal-title"
                className="text-[15px] font-semibold tracking-apple text-[var(--md-text)]"
              >
                {tr("settings.title")}
              </h2>
              <p className="text-[11.5px] text-[var(--md-text-3)]">{tr("settings.subtitle")}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[var(--md-text-3)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)]"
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
            className="flex shrink-0 gap-1 overflow-x-auto border-b border-[var(--md-border)] bg-[var(--md-sidebar)]/70 p-2.5 md:w-48 md:flex-col md:overflow-x-visible md:overflow-y-auto md:border-b-0 md:border-r"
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
                  className={`flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2 text-[12.5px] transition md:w-full ${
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

          {/* Right Content Panel */}
          <div className="min-h-0 min-w-0 flex-1 overflow-y-auto p-5">
            {activeTab === "appearance" && (
              <div className="space-y-6">
                <div className="space-y-3">
                  <div>
                    <h3 className="text-[14px] font-semibold text-[var(--md-text)]">
                      {tr("settings.appearance.themeHeading")}
                    </h3>
                    <p className="mt-0.5 text-[12px] text-[var(--md-text-2)]">
                      {tr("settings.appearance.themeDesc")}
                    </p>
                  </div>

                  {renderThemeGrid(tr("settings.appearance.lightSection"), LIGHT_THEMES)}
                  {renderThemeGrid(tr("settings.appearance.darkSection"), DARK_THEMES)}
                </div>

                <div className="space-y-2.5 border-t border-[var(--md-border-soft)] pt-5">
                  <div>
                    <h3 className="text-[14px] font-semibold text-[var(--md-text)]">
                      {tr("settings.appearance.densityHeading")}
                    </h3>
                    <p className="mt-0.5 text-[12px] text-[var(--md-text-2)]">
                      {tr("settings.appearance.densityDesc")}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {densityOptions.map((opt) => {
                      const active = density === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setDensity(opt.id)}
                          aria-pressed={active}
                          className={`flex flex-col items-start gap-1 rounded-xl border px-3.5 py-2.5 text-left transition ${
                            active
                              ? "border-[var(--md-selected-bar)] bg-[var(--md-selected)]"
                              : "border-[var(--md-border)] bg-[var(--md-bg)] hover:bg-[var(--md-hover)]"
                          }`}
                        >
                          <div className="flex w-full items-center justify-between gap-2">
                            <span className="text-[12.5px] font-semibold text-[var(--md-text)]">
                              {opt.label}
                            </span>
                            {active && (
                              <CheckIcon className="h-3.5 w-3.5 shrink-0 text-[var(--md-selected-bar)]" />
                            )}
                          </div>
                          <span className="text-[11px] text-[var(--md-text-3)]">{opt.desc}</span>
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
                  <h3 className="text-[14px] font-semibold text-[var(--md-text)]">
                    {tr("settings.language.heading")}
                  </h3>
                  <p className="mt-0.5 text-[12px] text-[var(--md-text-2)]">
                    {tr("settings.language.desc")}
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {localeOptions.map((opt) => {
                    const active = locale === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setLocale(opt.id)}
                        aria-pressed={active}
                        className={`flex items-start justify-between gap-3 rounded-xl border p-4 text-left transition ${
                          active
                            ? "border-[var(--md-selected-bar)] bg-[var(--md-selected)]"
                            : "border-[var(--md-border)] bg-[var(--md-bg)] hover:bg-[var(--md-hover)]"
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] text-[13px] font-semibold text-[var(--md-accent)]">
                            {opt.badge}
                          </span>
                          <div>
                            <div className="text-[13.5px] font-semibold text-[var(--md-text)]">
                              {opt.label}
                            </div>
                            <div className="mt-0.5 text-[11.5px] text-[var(--md-text-3)]">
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
            )}

            {activeTab === "reading" && (
              <div className="space-y-5">
                {/* Default email view */}
                <div className="space-y-2.5">
                  <div>
                    <h3 className="text-[14px] font-semibold text-[var(--md-text)]">
                      {tr("settings.reading.defaultViewHeading")}
                    </h3>
                    <p className="mt-0.5 text-[12px] text-[var(--md-text-2)]">
                      {tr("settings.reading.defaultViewDesc")}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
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
                          className={`flex items-start justify-between gap-2 rounded-xl border p-3.5 text-left transition ${
                            active
                              ? "border-[var(--md-selected-bar)] bg-[var(--md-selected)]"
                              : "border-[var(--md-border)] bg-[var(--md-bg)] hover:bg-[var(--md-hover)]"
                          }`}
                        >
                          <div>
                            <div className="text-[13px] font-semibold text-[var(--md-text)]">
                              {opt.label}
                            </div>
                            <div className="mt-0.5 text-[11.5px] text-[var(--md-text-3)]">
                              {opt.desc}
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

                {/* Remote image privacy policy status */}
                <div
                  style={{
                    borderColor: "var(--md-ok-border)",
                    backgroundColor: "var(--md-ok-bg)",
                  }}
                  className="rounded-xl border p-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ShieldCheckIcon
                        className="h-4 w-4 shrink-0"
                        style={{ color: "var(--md-ok-icon)" }}
                      />
                      <span className="text-[13px] font-semibold text-[var(--md-text)]">
                        {tr("settings.reading.privacyHeading")}
                      </span>
                    </div>
                    <span
                      style={{ color: "var(--md-ok-text)" }}
                      className="rounded-full border border-current/25 px-2.5 py-0.5 text-[11px] font-semibold"
                    >
                      {tr("settings.reading.privacyBadge")}
                    </span>
                  </div>
                  <p className="mt-2 text-[12px] leading-relaxed text-[var(--md-text-2)]">
                    {tr("settings.reading.privacyDesc")}
                  </p>
                </div>

                {/* Keyboard shortcuts switch */}
                <div className="flex items-center justify-between gap-4 rounded-xl border border-[var(--md-border)] bg-[var(--md-bg)] p-4">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--md-text)]">
                      <KeyboardIcon className="h-4 w-4 text-[var(--md-accent)]" />
                      <span>{tr("settings.reading.shortcutsHeading")}</span>
                    </div>
                    <p className="text-[12px] text-[var(--md-text-2)]">
                      {tr("settings.reading.shortcutsDesc")}
                    </p>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={shortcutsEnabled}
                    aria-label={tr("settings.reading.shortcutsHeading")}
                    onClick={() => setShortcutsEnabled(!shortcutsEnabled)}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                      shortcutsEnabled
                        ? "border-transparent bg-[var(--md-accent)]"
                        : "border-[var(--md-border)] bg-[var(--md-surface-2)]"
                    }`}
                  >
                    <span
                      className={`inline-block h-4.5 w-4.5 transform rounded-full border bg-white shadow-sm transition-transform ${
                        shortcutsEnabled
                          ? "translate-x-5.5 border-black/10"
                          : "translate-x-0.5 border-[var(--md-text-3)]/45"
                      }`}
                    />
                  </button>
                </div>
              </div>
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
                {/* Version & Mode card */}
                <div className="rounded-xl border border-[var(--md-border)] bg-[var(--md-bg)] p-4 space-y-3">
                  <div className="flex items-center gap-2.5">
                    <BrandLogo size="md" />
                    <div>
                      <h3 className="text-[13.5px] font-semibold text-[var(--md-text)]">
                        {tr("settings.system.versionHeading")}
                      </h3>
                    </div>
                  </div>

                  <dl className="divide-y divide-[var(--md-border-soft)] text-[12.5px]">
                    <div className="flex items-center justify-between py-2">
                      <dt className="text-[var(--md-text-2)]">{tr("settings.system.versionLabel")}</dt>
                      <dd className="font-mono font-medium tabular-nums text-[var(--md-text)]">
                        Maildock v2.0.0
                      </dd>
                    </div>
                    <div className="flex items-center justify-between py-2">
                      <dt className="text-[var(--md-text-2)]">{tr("settings.system.modeLabel")}</dt>
                      <dd className="font-medium text-[var(--md-text)]">
                        {authMode === "online"
                          ? tr("settings.system.modeOnline")
                          : tr("settings.system.modeLocal")}
                      </dd>
                    </div>
                    {authMode === "online" && username && (
                      <div className="flex items-center justify-between py-2">
                        <dt className="text-[var(--md-text-2)]">
                          {tr("settings.system.userLabel")}
                        </dt>
                        <dd className="font-medium text-[var(--md-text)]">{username}</dd>
                      </div>
                    )}
                  </dl>
                </div>

                {/* Encryption & Sandbox details */}
                <div className="rounded-xl border border-[var(--md-border)] bg-[var(--md-bg)] p-4 space-y-2">
                  <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--md-text)]">
                    <LockIcon className="h-4 w-4 text-[var(--md-ok-icon)]" />
                    <span>{tr("settings.system.encryptionHeading")}</span>
                  </div>
                  <p className="text-[12px] leading-relaxed text-[var(--md-text-2)]">
                    {tr("settings.system.encryptionDesc")}
                  </p>
                </div>

                {/* Non-sensitive Backup Export */}
                <div className="rounded-xl border border-[var(--md-border)] bg-[var(--md-bg)] p-4 space-y-2.5">
                  <div className="text-[13px] font-semibold text-[var(--md-text)]">
                    {tr("settings.system.backupHeading")}
                  </div>
                  <p className="text-[12px] leading-relaxed text-[var(--md-text-2)]">
                    {tr("settings.system.backupDesc")}
                  </p>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      disabled={exportingBackup}
                      onClick={() => void handleExportBackup()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-3.5 py-2 text-[12.5px] font-medium text-[var(--md-text)] transition hover:bg-[var(--md-hover)] disabled:opacity-50"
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
                        className="text-[12px]"
                      >
                        {backupNotice.text}
                      </span>
                    )}
                  </div>
                </div>

                {/* Quick actions */}
                <div className="space-y-2">
                  <div className="text-[12px] font-semibold text-[var(--md-text-2)]">
                    {tr("settings.system.quickLinksHeading")}
                  </div>
                  <div className="flex flex-wrap gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenAccounts();
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-3.5 py-2 text-[12.5px] font-medium text-[var(--md-text)] transition hover:bg-[var(--md-hover)]"
                    >
                      <MailIcon className="h-3.5 w-3.5 text-[var(--md-accent)]" />
                      <span>{tr("settings.system.manageAccounts")}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenShortcuts();
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-3.5 py-2 text-[12.5px] font-medium text-[var(--md-text)] transition hover:bg-[var(--md-hover)]"
                    >
                      <KeyboardIcon className="h-3.5 w-3.5 text-[var(--md-accent)]" />
                      <span>{tr("settings.system.viewShortcuts")}</span>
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
