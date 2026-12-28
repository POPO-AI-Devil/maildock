import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET as getMessageBodyRoute } from "@/app/api/messages/[id]/body/route";
import { getDbContext } from "@/db";
import { accounts, messages } from "@/db/schema";
import { I18N_DICTIONARY, getTranslator, t } from "@/lib/client/i18n";
import {
  DEFAULT_SIDEBAR_SECTIONS,
  MORE_FOLDER_IDS,
  PRIMARY_FOLDER_IDS,
  SIDEBAR_SECTIONS_STORAGE_KEY,
  computeEffectiveSidebarSections,
  getSidebarSectionsSnapshot,
  isMoreMailboxFolder,
  parseSidebarSections,
  readSidebarSections,
  resetSidebarSectionsFallbackForTest,
  shouldShowFolderCount,
  subscribeSidebarSections,
  writeSidebarSections,
} from "@/lib/client/sidebar-sections";
import {
  DARK_THEMES,
  LIGHT_THEMES,
  THEME_IDS as CLIENT_THEME_IDS,
  THEME_LIST as CLIENT_THEME_LIST,
  THEMES as CLIENT_THEMES,
  migrateLegacyThemeId as clientMigrateLegacyThemeId,
  resolveStrictThemeId as clientResolveStrictThemeId,
} from "@/lib/client/theme";
import { encryptSecret } from "@/lib/security/crypto";
import { buildSandboxedEmailDocument } from "@/lib/security/email-sanitizer";
import {
  DENSITIES,
  LOCALES,
  THEME_EARLY_INIT_SCRIPT,
  THEME_IDS,
  THEME_LIST,
  THEMES,
  isValidThemeId,
  migrateLegacyThemeId,
  resolveDefaultView,
  resolveDensity,
  resolveLocale,
  resolveShortcutsEnabled,
  resolveStrictThemeId,
} from "@/lib/themes";
import { createIsolatedTestEnv, type IsolatedTestEnv } from "../helpers/test-env";

describe("Multi-Theme System, Preferences Allowlist & i18n", () => {
  it("defines 7 complete Apple themes (5 light + 2 dark) with all required tokens and provider badges", () => {
    expect(THEME_IDS).toHaveLength(7);
    expect(THEME_LIST).toHaveLength(7);
    expect(CLIENT_THEME_IDS).toEqual(THEME_IDS);
    expect(CLIENT_THEME_LIST).toHaveLength(7);
    expect(LIGHT_THEMES).toHaveLength(5);
    expect(DARK_THEMES).toHaveLength(2);

    expect(LIGHT_THEMES.map((item) => item.id)).toEqual([
      "mono-light",
      "paper-light",
      "rose-pine-dawn",
      "arc-frost",
      "apple-mint",
    ]);
    expect(DARK_THEMES.map((item) => item.id)).toEqual([
      "graphite-dark",
      "tokyo-night",
    ]);

    const hexRe = /^#[0-9a-f]{6}$/i;
    const tokenKeys = [
      "bg",
      "sidebar",
      "list",
      "surface",
      "surface2",
      "hover",
      "selected",
      "selectedBar",
      "border",
      "borderSoft",
      "text",
      "text2",
      "text3",
      "primary",
      "primaryFg",
      "primaryHover",
      "accent",
      "warnBg",
      "warnBorder",
      "warnText",
    ] as const;

    const globalsCss = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/globals.css"),
      "utf8"
    );

    for (const id of THEME_IDS) {
      const def = THEMES[id];
      expect(def).toBeDefined();
      expect(CLIENT_THEMES[id]).toEqual(def);
      expect(def.nameZh.trim().length).toBeGreaterThan(0);
      expect(def.nameEn.trim().length).toBeGreaterThan(0);
      expect(def.previewSwatches).toHaveLength(4);

      for (const k of tokenKeys) {
        expect(def.tokens[k]).toMatch(hexRe);
      }
      for (const provider of ["163", "gmail", "qq"] as const) {
        expect(def.badges[provider].text).toMatch(hexRe);
        expect(def.badges[provider].bg).toMatch(hexRe);
      }

      // Verify CSS definitions exist for all 8 themes
      expect(globalsCss).toContain(`html[data-theme="${id}"]`);
      expect(globalsCss).toContain(`--md-bg: ${def.tokens.bg}`);
      expect(globalsCss).toContain(`--md-badge-emerald-text: ${def.badges["163"].text}`);
      expect(globalsCss).toContain(`--md-badge-coral-text: ${def.badges.gmail.text}`);
      expect(globalsCss).toContain(`--md-badge-sky-text: ${def.badges.qq.text}`);
    }

    // Spot-check key WCAG-calibrated Apple theme hex colors
    expect(THEMES["mono-light"].tokens.bg).toBe("#ffffff");
    expect(THEMES["mono-light"].tokens.accent).toBe("#18181b");
    expect(THEMES["mono-light"].tokens.text).toBe("#111113");
    expect(THEMES["paper-light"].tokens.bg).toBe("#ffffff");
    expect(THEMES["paper-light"].tokens.accent).toBe("#0062cc");
    expect(THEMES["rose-pine-dawn"].tokens.accent).toBe("#9c3f5a");
    expect(THEMES["arc-frost"].tokens.sidebar).toBe("#f3f6fa");
    expect(THEMES["arc-frost"].tokens.accent).toBe("#2864a8");
    expect(THEMES["apple-mint"].tokens.selectedBar).toBe("#0a765b");
    expect(THEMES["graphite-dark"].tokens.bg).toBe("#111317");
    expect(THEMES["graphite-dark"].tokens.accent).toBe("#52a9ff");
    expect(THEMES["tokyo-night"].tokens.surface).toBe("#1f2335");
  });

  it("migrates legacy themes seamlessly and keeps early init script intact", () => {
    expect(migrateLegacyThemeId("light")).toBe("paper-light");
    expect(migrateLegacyThemeId("dark")).toBe("graphite-dark");
    expect(migrateLegacyThemeId("catppuccin-latte")).toBe("apple-mint");
    expect(migrateLegacyThemeId("catppuccin-mocha")).toBe("tokyo-night");
    expect(migrateLegacyThemeId("everforest-dark")).toBe("graphite-dark");
    expect(clientMigrateLegacyThemeId("light")).toBe("paper-light");
    expect(clientMigrateLegacyThemeId("dark")).toBe("graphite-dark");
    expect(clientMigrateLegacyThemeId("catppuccin-latte")).toBe("apple-mint");
    expect(clientMigrateLegacyThemeId("catppuccin-mocha")).toBe("tokyo-night");
    expect(clientMigrateLegacyThemeId("everforest-dark")).toBe("graphite-dark");

    for (const id of THEME_IDS) {
      expect(migrateLegacyThemeId(id)).toBe(id);
      expect(isValidThemeId(id)).toBe(true);
    }

    expect(migrateLegacyThemeId(null)).toBe("paper-light");
    expect(migrateLegacyThemeId(undefined)).toBe("paper-light");
    expect(migrateLegacyThemeId("unknown-theme")).toBe("paper-light");

    // Early init script uses strict hasOwnProperty legacy mapping (zero prototype lookup) + all 6 themes
    expect(THEME_EARLY_INIT_SCRIPT).toContain("Object.prototype.hasOwnProperty.call(m,r)");
    expect(THEME_EARLY_INIT_SCRIPT).toContain('"catppuccin-latte":"apple-mint"');
    expect(THEME_EARLY_INIT_SCRIPT).toContain('"catppuccin-mocha":"tokyo-night"');
    expect(THEME_EARLY_INIT_SCRIPT).toContain('"everforest-dark":"graphite-dark"');
    expect(THEME_EARLY_INIT_SCRIPT).toContain("maildock.glass");
    for (const id of THEME_IDS) {
      expect(THEME_EARLY_INIT_SCRIPT).toContain(id);
    }

    // Execute early init script in an isolated VM to verify prototype-key safety and DOM-first order
    const runEarlyInit = (
      initialStorage: Record<string, string>,
      options: { throwOnSetItem?: boolean } = {}
    ) => {
      const store = new Map<string, string>(Object.entries(initialStorage));
      const events: string[] = [];
      const classes = new Set<string>();
      const root = {
        lang: "",
        dataset: {} as Record<string, string>,
        style: {} as Record<string, string>,
        classList: {
          toggle(name: string, force?: boolean) {
            if (force) classes.add(name);
            else classes.delete(name);
            return classes.has(name);
          },
        },
      };
      const localStorageMock = {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, val: string) => {
          events.push(`setItem:${k}=${val}`);
          if (options.throwOnSetItem) throw new Error("QuotaExceededError");
          store.set(k, val);
        },
      };
      const datasetProxy = new Proxy(root.dataset, {
        set(target, prop, value) {
          events.push(`dataset.${String(prop)}=${String(value)}`);
          target[String(prop)] = String(value);
          return true;
        },
      });
      root.dataset = datasetProxy;

      vm.runInNewContext(THEME_EARLY_INIT_SCRIPT, {
        localStorage: localStorageMock,
        document: { documentElement: root },
      });
      return { root, store, classes, events };
    };

    // Prototype pollution strings must fall back to paper-light (never resolve Function/Object methods)
    for (const protoKey of ["constructor", "toString", "valueOf", "hasOwnProperty", "__proto__"]) {
      const res = runEarlyInit({ maildock_theme: protoKey });
      expect(res.root.dataset.theme).toBe("paper-light");
      expect(res.root.dataset.scheme).toBe("light");
      expect(res.root.style.colorScheme).toBe("light");
      expect(res.classes.has("dark")).toBe(false);
    }

    // Legacy "dark" applies DOM attributes BEFORE localStorage.setItem, even if storage writes fail
    const legacyDark = runEarlyInit({ maildock_theme: "dark" }, { throwOnSetItem: true });
    expect(legacyDark.root.dataset.theme).toBe("graphite-dark");
    expect(legacyDark.root.dataset.scheme).toBe("dark");
    expect(legacyDark.root.style.colorScheme).toBe("dark");
    expect(legacyDark.classes.has("dark")).toBe(true);
    expect(legacyDark.events.indexOf("dataset.theme=graphite-dark")).toBeLessThan(
      legacyDark.events.indexOf("setItem:maildock_theme=graphite-dark")
    );

    const legacyLight = runEarlyInit({ maildock_theme: "light" });
    expect(legacyLight.root.dataset.theme).toBe("paper-light");
    expect(legacyLight.store.get("maildock_theme")).toBe("paper-light");

    const customValid = runEarlyInit({
      maildock_theme: "tokyo-night",
      maildock_locale: "en",
      maildock_density: "compact",
    });
    expect(customValid.root.dataset.theme).toBe("tokyo-night");
    expect(customValid.root.dataset.scheme).toBe("dark");
    expect(customValid.root.lang).toBe("en");
    expect(customValid.root.dataset.density).toBe("compact");
    expect(customValid.classes.has("dark")).toBe(true);
  });

  it("strictly allowlists theme IDs to prevent CSS injection in sanitizer", () => {
    const evilPayloads = [
      "tokyo-night; } body { background: url(https://evil.test/leak) }",
      'paper-light" onload="alert(1)',
      "light",
      "dark",
      "<script>alert(1)</script>",
      "../../etc/passwd",
      "",
      null,
      undefined,
      123,
    ];

    for (const payload of evilPayloads) {
      expect(resolveStrictThemeId(payload)).toBe("paper-light");
      expect(clientResolveStrictThemeId(payload)).toBe("paper-light");
      expect(isValidThemeId(payload)).toBe(false);

      const doc = buildSandboxedEmailDocument("<p>Hello</p>", {
        allowRemoteImages: false,
        theme: payload,
      });
      expect(doc).toContain('data-theme="paper-light"');
      expect(doc).not.toContain("evil.test");
      expect(doc).not.toContain("onload");
      expect(doc).toContain("script-src 'none'");
    }

    // Valid dark theme applies surface/text tokens and adapts dark inline text cleanly
    const darkDoc = buildSandboxedEmailDocument(
      '<p style="color: #111111">Dark ink text</p><a href="https://example.com">Link</a>',
      { allowRemoteImages: false, theme: "tokyo-night" }
    );
    expect(darkDoc).toContain('data-theme="tokyo-night"');
    expect(darkDoc).toContain("background: #1f2335");
    expect(darkDoc).toContain("color: #c8d3f5");
    expect(darkDoc).toContain("a { color: #7aa2f7;");
    expect(darkDoc).toContain('style="color: #c8d3f5"');
    expect(darkDoc).toContain("script-src 'none'");

    // Explicit light background card keeps dark ink inside card
    const lightCardInDarkDoc = buildSandboxedEmailDocument(
      '<div style="background-color: #ffffff"><p style="color: #222222">Card text</p></div>',
      { allowRemoteImages: false, theme: "graphite-dark" }
    );
    expect(lightCardInDarkDoc).toContain("background-color: #ffffff; color: #18181b");
    expect(lightCardInDarkDoc).toContain("color: #222222");
  });

  it("validates locale, density, defaultView, and shortcutsEnabled with strict allowlists", () => {
    expect(LOCALES).toEqual(["zh-CN", "en"]);
    expect(resolveLocale("zh-CN")).toBe("zh-CN");
    expect(resolveLocale("en")).toBe("en");
    expect(resolveLocale("ja")).toBe("zh-CN");
    expect(resolveLocale("<script>")).toBe("zh-CN");
    expect(resolveLocale(null)).toBe("zh-CN");

    expect(DENSITIES).toEqual(["compact", "comfortable", "relaxed"]);
    expect(resolveDensity("compact")).toBe("compact");
    expect(resolveDensity("comfortable")).toBe("comfortable");
    expect(resolveDensity("relaxed")).toBe("relaxed");
    expect(resolveDensity("ultra-wide")).toBe("comfortable");
    expect(resolveDensity(undefined)).toBe("comfortable");

    expect(resolveDefaultView("html")).toBe("html");
    expect(resolveDefaultView("text")).toBe("text");
    expect(resolveDefaultView("raw-js")).toBe("html");
    expect(resolveDefaultView(null)).toBe("html");

    expect(resolveShortcutsEnabled(true)).toBe(true);
    expect(resolveShortcutsEnabled("true")).toBe(true);
    expect(resolveShortcutsEnabled(false)).toBe(false);
    expect(resolveShortcutsEnabled("false")).toBe(false);
    expect(resolveShortcutsEnabled("0")).toBe(false);
    expect(resolveShortcutsEnabled("tampered")).toBe(true);
  });

  it("keeps zh-CN and en i18n dictionaries 100% symmetric with non-empty strings", () => {
    const zhKeys = Object.keys(I18N_DICTIONARY["zh-CN"]).sort();
    const enKeys = Object.keys(I18N_DICTIONARY.en).sort();

    expect(zhKeys.length).toBeGreaterThan(100);
    expect(zhKeys).toEqual(enKeys);

    for (const key of zhKeys) {
      const k = key as keyof (typeof I18N_DICTIONARY)["zh-CN"];
      expect(typeof I18N_DICTIONARY["zh-CN"][k]).toBe("string");
      expect(typeof I18N_DICTIONARY.en[k]).toBe("string");
      // Allow empty suffix keys only if intentionally empty in English (e.g., quickReplySentSuffix)
      expect(I18N_DICTIONARY["zh-CN"][k].trim().length).toBeGreaterThan(0);
      if (k !== "workspace.toastQuickReplySentSuffix" && k !== "list.daySuffix") {
        expect(I18N_DICTIONARY.en[k].trim().length).toBeGreaterThan(0);
      }
    }

    const trZh = getTranslator("zh-CN");
    const trEn = getTranslator("invalid-locale"); // falls back to zh-CN
    expect(trZh("settings.title")).toBe("系统设置");
    expect(trEn("settings.title")).toBe("系统设置");
    expect(t("en", "settings.title")).toBe("System Settings");

    // Ensure bilingual theme count labels stay synchronized with 7 themes (5 light + 2 dark)
    expect(trZh("settings.appearance.themeDesc")).toContain(String(THEME_IDS.length));
    expect(t("en", "settings.appearance.themeDesc")).toContain(String(THEME_IDS.length));
    expect(trZh("settings.appearance.lightSection")).toContain(String(LIGHT_THEMES.length));
    expect(t("en", "settings.appearance.lightSection")).toContain(String(LIGHT_THEMES.length));
    expect(trZh("settings.appearance.darkSection")).toContain(String(DARK_THEMES.length));
    expect(t("en", "settings.appearance.darkSection")).toContain(String(DARK_THEMES.length));
    expect(trZh("theme.lightGroup")).toContain(String(LIGHT_THEMES.length));
    expect(t("en", "theme.lightGroup")).toContain(String(LIGHT_THEMES.length));
    expect(trZh("theme.darkGroup")).toContain(String(DARK_THEMES.length));
    expect(t("en", "theme.darkGroup")).toContain(String(DARK_THEMES.length));
  });

  it("locks SettingsModal dimensions, keeps workspace topbar free of ThemePicker, and preserves LoginForm ThemePicker", () => {
    const settingsSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/SettingsModal.tsx"),
      "utf8"
    );
    expect(settingsSrc).toContain("w-[740px]");
    expect(settingsSrc).toContain("max-w-[94vw]");
    expect(settingsSrc).toContain("h-[580px]");
    expect(settingsSrc).toContain("max-h-[86vh]");
    expect(settingsSrc).toContain("min-h-0 flex-1");
    expect(settingsSrc).toContain("md:w-48");
    expect(settingsSrc).toContain("overflow-y-auto");

    const workspaceSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/MaildockWorkspace.tsx"),
      "utf8"
    );
    expect(workspaceSrc).not.toContain("ThemePicker");

    const loginSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/LoginForm.tsx"),
      "utf8"
    );
    expect(loginSrc).toContain("<ThemePicker");
  });

  it("enforces Plan B Apple Mail minimal topbar, single-row list header, streamlined reader toolbar, and unified portal popover coordination", () => {
    const workspaceSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/MaildockWorkspace.tsx"),
      "utf8"
    );
    const listSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/MessageListPane.tsx"),
      "utf8"
    );
    const readerSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/MessageReaderPane.tsx"),
      "utf8"
    );
    const popoverSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/AnchoredPopover.tsx"),
      "utf8"
    );
    const iconsSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/Icons.tsx"),
      "utf8"
    );
    const mobileDrawerSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/MobileDrawer.tsx"),
      "utf8"
    );
    const shortcutsSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/ShortcutsModal.tsx"),
      "utf8"
    );

    // 1. Icons.tsx exports MoreHorizontalIcon and FilterIcon
    expect(iconsSrc).toContain("export function MoreHorizontalIcon");
    expect(iconsSrc).toContain("export function FilterIcon");

    // 2. AnchoredPopover: Portal to document.body at z-40 (above MobileBottomBar z-30),
    //    solid high-contrast surface (no glass-on-glass), dynamic getBoundingClientRect positioning,
    //    pointerdown outside click, Escape focus restoration
    expect(popoverSrc).toContain("createPortal(");
    expect(popoverSrc).toContain("document.body");
    expect(popoverSrc).toContain("fixed z-40");
    expect(popoverSrc).toContain("bg-[var(--md-surface)]");
    expect(popoverSrc).not.toContain("md-glass-panel");
    expect(popoverSrc).not.toContain("backdrop-blur");
    expect(popoverSrc).toContain("getBoundingClientRect()");
    expect(popoverSrc).toContain("overflow-y-auto");
    expect(popoverSrc).toContain('"pointerdown"');
    expect(popoverSrc).not.toContain('"mousedown"');
    expect(popoverSrc).toContain("triggerRef.current?.focus()");

    // 3. Topbar: no duplicate ONLINE/LOCAL header badge, no compose text "(C)" inside button,
    //    tablet-only 44x44 drawer button, no glass-on-glass inside header, emoji-safe initial
    const headerMatch = workspaceSrc.match(/<header[\s\S]*?<\/header>/);
    expect(headerMatch).not.toBeNull();
    const headerSrc = headerMatch![0];
    expect(headerSrc).not.toContain('initialAuthMode === "online" ? "ONLINE" : "LOCAL"');
    expect(headerSrc).not.toContain('<span>{tr("workspace.composeBtn")}</span>');
    expect(headerSrc).not.toContain("md-glass-panel");
    expect(headerSrc).toContain("<AnchoredPopover");
    expect(headerSrc).toContain('title={tr("workspace.composeBtn")}');
    expect(headerSrc).toContain('aria-label={tr("workspace.composeLabel")}');
    expect(headerSrc).toContain("min-h-[44px] min-w-[44px]");
    expect(headerSrc).toContain("md:inline-flex lg:hidden");
    expect(headerSrc).toContain('role="menu"');
    expect(headerSrc).toContain('tr("workspace.securityCenter")');
    expect(headerSrc).toContain('tr("workspace.manageAccounts")');
    expect(headerSrc).toContain('tr("workspace.shortcutsLabel")');
    expect(headerSrc).toContain("var(--md-danger-text)");
    expect(workspaceSrc).toContain("Array.from(userDisplayName)[0]");

    // Desktop sidebar no longer duplicates the Settings button (unified in top-right menu & , shortcut)
    const asideMatch = workspaceSrc.match(/<aside[\s\S]*?<\/aside>/);
    expect(asideMatch).not.toBeNull();
    expect(asideMatch![0]).not.toContain('tr("workspace.settings")');
    expect(asideMatch![0]).not.toContain("<kbd");
    expect(mobileDrawerSrc).not.toContain("<kbd");

    // Coordinated single-popover state + Escape + single-key shortcut suppression while popover open
    expect(workspaceSrc).toContain('"account" | "list-filter" | "reader-more" | null');
    expect(workspaceSrc).toContain("if (activePopover !== null)");
    expect(workspaceSrc).toMatch(/drawerOpen\s*\|\|\s*activePopover !== null/);

    // Preserve Cmd/Ctrl + , and plain , shortcuts in workspace and documentation in ShortcutsModal
    expect(workspaceSrc).toContain(
      '(e.metaKey || e.ctrlKey) && !e.altKey && !e.isComposing && e.key === ","'
    );
    expect(workspaceSrc).toContain('if (e.key === ",")');
    expect(shortcutsSrc).toContain('keys: [","], labelKey: "shortcuts.item.comma"');

    // 4. MessageListPane: single-row header + FilterIcon portal popover (menuitemradio + loadOlder) + bottom loadOlder
    expect(listSrc).toContain("<FilterIcon");
    expect(listSrc).toContain("<AnchoredPopover");
    expect(listSrc).not.toContain("md-glass-panel");
    expect(listSrc).toContain('role="menu"');
    expect(listSrc).toContain('role="menuitemradio"');
    expect(listSrc).toContain('tr("list.syncSection")');
    expect(listSrc).toContain('tr("list.activeFilterPrefix")');
    expect(listSrc).toContain('tr("list.clearFilter")');
    // loadOlder appears both in the filter/view popover and in the bottom pagination footer
    expect((listSrc.match(/tr\("list\.loadOlder"\)/g) ?? []).length).toBeGreaterThanOrEqual(2);

    // 5. MessageReaderPane: zero-wrap single-row icon toolbar, no inline E/U/S/# <kbd> tags,
    //    MoreHorizontalIcon (...) dialog popover with accessible group/radiogroup semantics, merged thread toggle
    expect(readerSrc).toContain("<MoreHorizontalIcon");
    expect(readerSrc).toContain("<AnchoredPopover");
    expect(readerSrc).not.toContain("md-glass-panel");
    expect(readerSrc).toContain("flex-nowrap items-center justify-between");
    expect(readerSrc).toContain('role="dialog"');
    expect(readerSrc).toContain('role="group"');
    expect(readerSrc).toContain('role="radiogroup"');
    expect(readerSrc).toContain('role="radio"');
    expect(readerSrc).toContain('aria-label={tr("reader.snoozeCustom")}');
    expect(readerSrc).toContain('aria-label={tr("workspace.customFolderPlaceholder")}');
    expect(readerSrc).toContain('tr("reader.safeHtmlMode")');
    expect(readerSrc).toContain('tr("reader.plainTextMode")');
    expect(readerSrc).toContain('tr("reader.exportEmlFull")');
    expect(readerSrc).toContain("allThreadExpanded ? collapseOlderInThread : expandAllInThread");
    // No inline single-letter shortcut <kbd>E</kbd>, U, S, # in reader toolbar
    expect(readerSrc).not.toMatch(/<kbd[^>]*>\s*[EUS#]\s*<\/kbd>/);

    // Zero visible <kbd> shortcut badges on any button, menu, search bar, or workspace surface
    // (only ShortcutsModal.tsx renders the keyboard shortcuts reference sheet)
    const componentsDir = path.resolve(process.cwd(), "src/components");
    for (const entry of fs.readdirSync(componentsDir)) {
      if (!entry.endsWith(".tsx") || entry === "ShortcutsModal.tsx") continue;
      const src = fs.readFileSync(path.join(componentsDir, entry), "utf8");
      expect(src, `${entry} should not render visible <kbd> shortcut badges`).not.toContain("<kbd");
    }
    expect(shortcutsSrc).toContain("<kbd");

    // 6. Required Plan B i18n keys are non-empty in both zh-CN and en
    const planBKeys = [
      "workspace.composeLabel",
      "workspace.accountMenuAria",
      "workspace.modeOnlineLabel",
      "workspace.modeLocalLabel",
      "workspace.securityCenter",
      "workspace.manageAccounts",
      "workspace.shortcutsLabel",
      "list.filterViewAria",
      "list.filterSection",
      "list.viewSection",
      "list.syncSection",
      "list.activeFilterPrefix",
      "list.clearFilter",
      "reader.moreActions",
      "reader.replyGroupAria",
      "reader.safeHtmlMode",
      "reader.plainTextMode",
      "reader.exportEmlFull",
    ] as const;
    for (const key of planBKeys) {
      expect(I18N_DICTIONARY["zh-CN"][key].trim().length).toBeGreaterThan(0);
      expect(I18N_DICTIONARY.en[key].trim().length).toBeGreaterThan(0);
    }
  });

  it("enforces Apple HIG collapsible sidebar sections, action-oriented counts, compact iCloud storage meter, and full MobileDrawer parity", () => {
    // 1. Sidebar disclosure section persistence & effective visibility helpers
    expect(SIDEBAR_SECTIONS_STORAGE_KEY).toBe("maildock.sidebar.sections");
    expect(PRIMARY_FOLDER_IDS).toEqual(["inbox", "starred", "snoozed", "sent", "drafts"]);
    expect(MORE_FOLDER_IDS).toEqual(["archive", "junk", "trash"]);
    expect(DEFAULT_SIDEBAR_SECTIONS).toEqual({
      moreMailboxes: false,
      folders: true,
      accounts: true,
    });

    // Action-oriented count discipline: hide noisy historical totals on sent/archive/trash
    expect(shouldShowFolderCount("inbox")).toBe(true);
    expect(shouldShowFolderCount("starred")).toBe(true);
    expect(shouldShowFolderCount("snoozed")).toBe(true);
    expect(shouldShowFolderCount("drafts")).toBe(true);
    expect(shouldShowFolderCount("junk")).toBe(true);
    expect(shouldShowFolderCount("sent")).toBe(false);
    expect(shouldShowFolderCount("archive")).toBe(false);
    expect(shouldShowFolderCount("trash")).toBe(false);

    expect(isMoreMailboxFolder("archive")).toBe(true);
    expect(isMoreMailboxFolder("junk")).toBe(true);
    expect(isMoreMailboxFolder("trash")).toBe(true);
    expect(isMoreMailboxFolder("inbox")).toBe(false);

    // Safe parsing of persisted localStorage payloads
    expect(parseSidebarSections(null)).toEqual(DEFAULT_SIDEBAR_SECTIONS);
    expect(parseSidebarSections("{invalid json")).toEqual(DEFAULT_SIDEBAR_SECTIONS);
    expect(parseSidebarSections("[]")).toEqual(DEFAULT_SIDEBAR_SECTIONS);
    expect(
      parseSidebarSections(
        JSON.stringify({ moreMailboxes: true, folders: false, accounts: "bad" })
      )
    ).toEqual({
      moreMailboxes: true,
      folders: false,
      accounts: true,
    });

    // Default fresh view: moreMailboxes collapsed, empty folders collapsed (no wasted row), accounts open
    expect(
      computeEffectiveSidebarSections(DEFAULT_SIDEBAR_SECTIONS, {
        activeFolder: "inbox",
        activeCustomFolder: null,
        customFoldersCount: 0,
        creatingFolder: false,
      })
    ).toEqual({
      moreMailboxes: false,
      folders: false,
      accounts: true,
    });

    // Browsing archive/junk/trash auto-expands More Mailboxes; creatingFolder auto-expands Folders
    expect(
      computeEffectiveSidebarSections(
        { moreMailboxes: false, folders: false, accounts: true },
        {
          activeFolder: "archive",
          activeCustomFolder: null,
          customFoldersCount: 0,
          creatingFolder: true,
        }
      )
    ).toEqual({
      moreMailboxes: true,
      folders: true,
      accounts: true,
    });

    // Existing custom folders obey user collapse unless currently browsing one
    expect(
      computeEffectiveSidebarSections(
        { moreMailboxes: false, folders: false, accounts: true },
        {
          activeFolder: "inbox",
          activeCustomFolder: null,
          customFoldersCount: 3,
          creatingFolder: false,
        }
      ).folders
    ).toBe(false);
    expect(
      computeEffectiveSidebarSections(
        { moreMailboxes: false, folders: false, accounts: true },
        {
          activeFolder: "inbox",
          activeCustomFolder: "Invoices",
          customFoldersCount: 3,
          creatingFolder: false,
        }
      ).folders
    ).toBe(true);

    // 2. Desktop sidebar structural, A11y, rem typography, and popover checks
    const workspaceSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/MaildockWorkspace.tsx"),
      "utf8"
    );
    const asideMatch = workspaceSrc.match(/<aside[\s\S]*?<\/aside>/);
    expect(asideMatch).not.toBeNull();
    const asideSrc = asideMatch![0];

    expect(asideSrc).toContain('aria-label={tr("workspace.sidebarNavAria")}');
    expect(asideSrc).toContain("lg:w-[212px] xl:w-[224px]");
    expect(asideSrc).toContain("min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain");
    expect(asideSrc).toContain("shrink-0");
    expect(asideSrc).toContain('aria-controls="sidebar-more-mailboxes"');
    expect(asideSrc).toContain('aria-controls="sidebar-custom-folders"');
    expect(asideSrc).toContain('aria-controls="sidebar-accounts"');
    expect(asideSrc).toContain('aria-current={active ? "page" : undefined}');
    expect(asideSrc).toContain("aria-pressed={selected}");
    expect(asideSrc).toContain("var(--md-star)");
    expect(asideSrc).toContain("<MoreHorizontalIcon");
    expect(asideSrc).toContain("onContextMenu=");
    expect(asideSrc).toContain("<AnchoredPopover");
    expect(asideSrc).toContain("AlertTriangleIcon");
    expect(asideSrc).toContain("md-touch-visible");
    expect(asideSrc).toContain("md-sidebar-row-action");
    expect(asideSrc).not.toContain("md-sidebar-row-meta");
    expect(asideSrc).not.toContain("md-sidebar-row-actions");
    // Stale popover validation & 1024px (lg) breakpoint cleanup
    expect(workspaceSrc).toContain('window.matchMedia("(min-width: 1024px)")');
    expect(workspaceSrc).toContain("customFolders.some((f) => f.name === rawActivePopover.folderName)");
    expect(workspaceSrc).toContain("accounts.some((a) => a.id === rawActivePopover.accountId)");
    // No duplicate static security card, no glass-on-glass, no hardcoded px font sizes in sidebar
    expect(asideSrc).not.toContain("LockIcon");
    expect(asideSrc).not.toContain("workspace.securityOnline");
    expect(asideSrc).not.toContain("workspace.securityLocal");
    expect(asideSrc).not.toContain("md-glass-panel");
    expect(asideSrc).not.toContain("backdrop-blur");
    expect(asideSrc).not.toMatch(/text-\[\d+(?:\.\d+)?px\]/);
    // Scheduled send cancellation requires confirmation
    expect(workspaceSrc).toContain("workspace.cancelScheduledConfirmPrefix");
    expect(workspaceSrc).toContain("window.confirm(");

    // 2b. globals.css keeps touch visibility & sidebar row flex expansion inside @layer components
    const globalsCss = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/globals.css"),
      "utf8"
    );
    const layerComponentsStart = globalsCss.indexOf("@layer components {");
    const touchMediaIndex = globalsCss.indexOf("@media (hover: none), (pointer: coarse)");
    const reducedTransIndex = globalsCss.indexOf("@media (prefers-reduced-transparency: reduce)");
    expect(layerComponentsStart).toBeGreaterThan(-1);
    expect(touchMediaIndex).toBeGreaterThan(layerComponentsStart);
    expect(touchMediaIndex).toBeLessThan(reducedTransIndex);
    const betweenTouchAndReduced = globalsCss.slice(touchMediaIndex, reducedTransIndex);
    // Ensure @media (hover: none) is closed inside @layer components (its own "}" + "@layer components" closing "}")
    expect(betweenTouchAndReduced).toContain(".md-sidebar-row-action");
    expect(globalsCss).not.toContain(".md-sidebar-row-actions");

    // 3. StorageMeterCard Apple iCloud compact bar checks
    const storageCardSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/StorageMeterCard.tsx"),
      "utf8"
    );
    expect(storageCardSrc).toContain('variant = "compact"');
    expect(storageCardSrc).toContain("0.5px solid var(--md-separator)");
    expect(storageCardSrc).toContain("h-[3px]");
    expect(storageCardSrc).toContain("min-h-[44px]");
    expect(storageCardSrc).toContain('tr("storage.compactTitle")');
    expect(storageCardSrc).toContain('"var(--md-danger-text)"');
    expect(storageCardSrc).not.toMatch(/text-\[\d+(?:\.\d+)?px\]/);

    // 4. MobileDrawer 100% parity & zero-duplication checks
    const drawerSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/MobileDrawer.tsx"),
      "utf8"
    );
    expect(drawerSrc).not.toContain('"ONLINE"');
    expect(drawerSrc).not.toContain('"LOCAL"');
    expect(drawerSrc).not.toContain('tr("workspace.settings")');
    expect(drawerSrc).not.toContain("LockIcon");
    expect(drawerSrc).not.toContain("workspace.securityOnline");
    expect(drawerSrc).not.toContain("LogOutIcon");
    expect(drawerSrc).not.toContain("md-glass-panel");
    expect(drawerSrc).not.toMatch(/text-\[\d+(?:\.\d+)?px\]/);
    expect(drawerSrc).toContain('aria-controls="drawer-more-mailboxes"');
    expect(drawerSrc).toContain('aria-controls="drawer-custom-folders"');
    expect(drawerSrc).toContain('aria-controls="drawer-accounts"');
    expect(drawerSrc).toContain('aria-controls="drawer-scheduled-list"');
    expect(drawerSrc).toContain('aria-current={active ? "page" : undefined}');
    expect(drawerSrc).toContain("aria-pressed={selected}");
    expect(drawerSrc).toContain("<MoreHorizontalIcon");
    expect(drawerSrc).toContain("onContextMenu=");
    expect(drawerSrc).toContain("<StorageMeterCard");
    expect(drawerSrc).toContain('zIndexClassName="z-[60]"');
    expect(drawerSrc).toContain("if (activeRowPopover !== null) return;");
    expect(drawerSrc).toContain("customFolders.some((f) => f.name === activeRowPopover.folderName)");

    // 5. AnchoredPopover supports custom zIndexClassName and anchorPoint for context menus
    const popoverSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/AnchoredPopover.tsx"),
      "utf8"
    );
    expect(popoverSrc).toContain("zIndexClassName?: string");
    expect(popoverSrc).toContain("anchorPoint?: { x: number; y: number } | null");

    // 6. All newly added sidebar i18n keys are non-empty in both zh-CN and en
    const sidebarKeys = [
      "workspace.sidebarNavAria",
      "workspace.moreMailboxes",
      "workspace.foldersShort",
      "workspace.addAccount",
      "workspace.accountActionsAria",
      "workspace.folderActionsAria",
      "workspace.syncAccountNow",
      "workspace.accountSettingsAndEdit",
      "workspace.deleteFolder",
      "workspace.accountShortcutHintPrefix",
      "workspace.accountShortcutHintSuffix",
      "workspace.cancelScheduledConfirmPrefix",
      "workspace.cancelScheduledConfirmSuffix",
      "storage.compactTitle",
    ] as const;
    for (const key of sidebarKeys) {
      expect(I18N_DICTIONARY["zh-CN"][key].trim().length).toBeGreaterThan(0);
      expect(I18N_DICTIONARY.en[key].trim().length).toBeGreaterThan(0);
    }
  });

  it("falls back cleanly to in-memory sidebar section state when localStorage throws", () => {
    const originalWindow = globalThis.window;
    const target = new EventTarget();

    const makeMockWindow = (storage: { getItem: () => string | null; setItem: () => void }) =>
      ({
        localStorage: storage,
        addEventListener: target.addEventListener.bind(target),
        removeEventListener: target.removeEventListener.bind(target),
        dispatchEvent: target.dispatchEvent.bind(target),
      }) as unknown as Window & typeof globalThis;

    try {
      // Scenario A: both getItem and setItem throw (strict privacy / disabled storage)
      resetSidebarSectionsFallbackForTest();
      globalThis.window = makeMockWindow({
        getItem: () => {
          throw new Error("SecurityError: storage disabled");
        },
        setItem: () => {
          throw new Error("SecurityError: storage disabled");
        },
      });

      let notifications = 0;
      const unsubscribe = subscribeSidebarSections(() => {
        notifications += 1;
      });

      expect(readSidebarSections()).toEqual(DEFAULT_SIDEBAR_SECTIONS);
      expect(getSidebarSectionsSnapshot()).toEqual(DEFAULT_SIDEBAR_SECTIONS);

      // Expand More Mailboxes — must update memory fallback and notify subscribers
      writeSidebarSections({ moreMailboxes: true, folders: true, accounts: true });
      expect(notifications).toBe(1);
      expect(readSidebarSections()).toEqual({
        moreMailboxes: true,
        folders: true,
        accounts: true,
      });
      const snap1 = getSidebarSectionsSnapshot();
      const snap2 = getSidebarSectionsSnapshot();
      expect(snap1).toEqual({ moreMailboxes: true, folders: true, accounts: true });
      expect(snap1).toBe(snap2); // Referential stability for useSyncExternalStore

      // Toggle Accounts off and More Mailboxes back off
      writeSidebarSections({ moreMailboxes: false, folders: true, accounts: false });
      expect(notifications).toBe(2);
      expect(getSidebarSectionsSnapshot()).toEqual({
        moreMailboxes: false,
        folders: true,
        accounts: false,
      });
      unsubscribe();

      // Scenario B: getItem returns null while setItem throws QuotaExceededError
      resetSidebarSectionsFallbackForTest();
      globalThis.window = makeMockWindow({
        getItem: () => null,
        setItem: () => {
          throw new Error("QuotaExceededError");
        },
      });

      let quotaNotifications = 0;
      const unsubQuota = subscribeSidebarSections(() => {
        quotaNotifications += 1;
      });
      writeSidebarSections({ moreMailboxes: true, folders: false, accounts: true });
      expect(quotaNotifications).toBe(1);
      expect(readSidebarSections()).toEqual({
        moreMailboxes: true,
        folders: false,
        accounts: true,
      });
      expect(getSidebarSectionsSnapshot()).toEqual({
        moreMailboxes: true,
        folders: false,
        accounts: true,
      });
      unsubQuota();
    } finally {
      resetSidebarSectionsFallbackForTest();
      globalThis.window = originalWindow;
    }
  });
});

describe("API /api/messages/[id]/body?theme=... Allowlist Security", () => {
  let env: IsolatedTestEnv;
  let msgId: string;

  beforeEach(() => {
    env = createIsolatedTestEnv("maildock-theme-api-");
    const ctx = getDbContext();
    const accId = crypto.randomUUID();
    msgId = crypto.randomUUID();
    const now = Date.now();

    ctx.db
      .insert(accounts)
      .values({
        id: accId,
        email: "theme@163.com",
        displayName: "Theme Test",
        provider: "163",
        imapHost: "imap.163.com",
        imapPort: 993,
        imapSecurity: "tls",
        smtpHost: "smtp.163.com",
        smtpPort: 465,
        smtpSecurity: "tls",
        username: "theme@163.com",
        encryptedSecret: encryptSecret("auth-code", `account:${accId}:secret`),
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.db
      .insert(messages)
      .values({
        id: msgId,
        accountId: accId,
        folderRole: "inbox",
        remoteFolder: "INBOX",
        imapUid: 1,
        subject: "主题沙箱测试",
        fromName: "Tester",
        fromAddress: "sender@example.com",
        textBody: "正文内容",
        rawHtmlBody: '<p style="color: #111111">沙箱邮件正文</p><a href="https://example.com">链接</a>',
        dateMs: now,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  });

  afterEach(() => {
    env.cleanup();
  });

  it("renders allowlisted themes and safely falls back to paper-light on invalid or injected ?theme values", async () => {
    // 1. Valid dark theme
    const darkRes = await getMessageBodyRoute(
      new NextRequest(`http://127.0.0.1:3000/api/messages/${msgId}/body?allowRemote=0&theme=tokyo-night`, {
        headers: { host: "127.0.0.1:3000" },
      }),
      { params: Promise.resolve({ id: msgId }) }
    );
    expect(darkRes.status).toBe(200);
    expect(darkRes.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    expect(darkRes.headers.get("content-security-policy")).toContain(
      "sandbox allow-popups allow-popups-to-escape-sandbox"
    );
    expect(darkRes.headers.get("content-security-policy")).toContain("script-src 'none'");
    const darkHtml = await darkRes.text();
    expect(darkHtml).toContain('data-theme="tokyo-night"');
    expect(darkHtml).toContain("background: #1f2335");
    expect(darkHtml).toContain("color: #c8d3f5");

    // 2. Valid warm light theme
    const dawnRes = await getMessageBodyRoute(
      new NextRequest(
        `http://127.0.0.1:3000/api/messages/${msgId}/body?allowRemote=0&theme=rose-pine-dawn`,
        { headers: { host: "127.0.0.1:3000" } }
      ),
      { params: Promise.resolve({ id: msgId }) }
    );
    expect(dawnRes.status).toBe(200);
    const dawnHtml = await dawnRes.text();
    expect(dawnHtml).toContain('data-theme="rose-pine-dawn"');
    expect(dawnHtml).toContain("background: #fffaf3");
    expect(dawnHtml).toContain("color: #433d5e");

    // 2b. Valid Classic Mono theme
    const monoRes = await getMessageBodyRoute(
      new NextRequest(
        `http://127.0.0.1:3000/api/messages/${msgId}/body?allowRemote=0&theme=mono-light`,
        { headers: { host: "127.0.0.1:3000" } }
      ),
      { params: Promise.resolve({ id: msgId }) }
    );
    expect(monoRes.status).toBe(200);
    expect(monoRes.headers.get("content-security-policy")).toContain("script-src 'none'");
    const monoHtml = await monoRes.text();
    expect(monoHtml).toContain('data-theme="mono-light"');
    expect(monoHtml).toContain("background: #ffffff");
    expect(monoHtml).toContain("color: #111113");
    expect(monoHtml).toContain("a { color: #18181b;");

    // 3. CSS-injection attempt strictly falls back to paper-light and is never echoed
    const injectedTheme = encodeURIComponent("tokyo-night;}body{background:url(//attacker.evil)}");
    const evilRes = await getMessageBodyRoute(
      new NextRequest(
        `http://127.0.0.1:3000/api/messages/${msgId}/body?allowRemote=0&theme=${injectedTheme}`,
        { headers: { host: "127.0.0.1:3000" } }
      ),
      { params: Promise.resolve({ id: msgId }) }
    );
    expect(evilRes.status).toBe(200);
    const evilHtml = await evilRes.text();
    expect(evilHtml).toContain('data-theme="paper-light"');
    expect(evilHtml).toContain("background: #ffffff");
    expect(evilHtml).not.toContain("attacker.evil");
    expect(evilHtml).not.toContain("tokyo-night");
  });
});
