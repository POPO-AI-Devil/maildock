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
  it("defines 8 complete themes (4 light + 4 dark) with all required tokens and provider badges", () => {
    expect(THEME_IDS).toHaveLength(8);
    expect(THEME_LIST).toHaveLength(8);
    expect(CLIENT_THEME_IDS).toEqual(THEME_IDS);
    expect(CLIENT_THEME_LIST).toHaveLength(8);
    expect(LIGHT_THEMES).toHaveLength(4);
    expect(DARK_THEMES).toHaveLength(4);

    expect(LIGHT_THEMES.map((item) => item.id)).toEqual([
      "paper-light",
      "rose-pine-dawn",
      "catppuccin-latte",
      "arc-frost",
    ]);
    expect(DARK_THEMES.map((item) => item.id)).toEqual([
      "graphite-dark",
      "catppuccin-mocha",
      "tokyo-night",
      "everforest-dark",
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

    // Spot-check key WCAG-calibrated theme hex colors
    expect(THEMES["paper-light"].tokens.bg).toBe("#ffffff");
    expect(THEMES["paper-light"].tokens.accent).toBe("#0062ce");
    expect(THEMES["rose-pine-dawn"].tokens.accent).toBe("#9e445e");
    expect(THEMES["catppuccin-latte"].tokens.selectedBar).toBe("#314ef5");
    expect(THEMES["arc-frost"].tokens.sidebar).toBe("#eceff4");
    expect(THEMES["arc-frost"].tokens.accent).toBe("#3e5f87");
    expect(THEMES["graphite-dark"].tokens.bg).toBe("#111317");
    expect(THEMES["catppuccin-mocha"].tokens.primary).toBe("#cba6f7");
    expect(THEMES["tokyo-night"].tokens.surface).toBe("#1f2335");
    expect(THEMES["everforest-dark"].tokens.warnText).toBe("#dbbc7f");
  });

  it("migrates legacy light/dark themes seamlessly and keeps early init script intact", () => {
    expect(migrateLegacyThemeId("light")).toBe("paper-light");
    expect(migrateLegacyThemeId("dark")).toBe("graphite-dark");
    expect(clientMigrateLegacyThemeId("light")).toBe("paper-light");
    expect(clientMigrateLegacyThemeId("dark")).toBe("graphite-dark");

    for (const id of THEME_IDS) {
      expect(migrateLegacyThemeId(id)).toBe(id);
      expect(isValidThemeId(id)).toBe(true);
    }

    expect(migrateLegacyThemeId(null)).toBe("paper-light");
    expect(migrateLegacyThemeId(undefined)).toBe("paper-light");
    expect(migrateLegacyThemeId("unknown-theme")).toBe("paper-light");

    // Early init script uses explicit legacy comparison (no prototype property lookup) + all 8 themes
    expect(THEME_EARLY_INIT_SCRIPT).toContain('r==="light"?"paper-light":r==="dark"?"graphite-dark":r');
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
    expect(darkDoc).toContain("color: #c0caf5");
    expect(darkDoc).toContain("a { color: #7aa2f7;");
    expect(darkDoc).toContain("style=\"color: #c0caf5\"");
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

  it("omits comma kbd badge on sidebar settings button while keeping comma shortcuts and ShortcutsModal help", () => {
    const workspaceSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/MaildockWorkspace.tsx"),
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

    const sidebarSettingsBtnMatch = workspaceSrc.match(
      /<button(?:(?!<button|<\/button>)[\s\S])*?<span>\{tr\("workspace\.settings"\)\}<\/span>(?:(?!<\/button>)[\s\S])*?<\/button>/
    );
    expect(sidebarSettingsBtnMatch).not.toBeNull();
    expect(sidebarSettingsBtnMatch?.[0]).not.toContain("<kbd");
    expect(workspaceSrc).not.toMatch(/<kbd[^>]*>\s*,\s*<\/kbd>/);
    expect(mobileDrawerSrc).not.toContain("<kbd");

    // Preserve Cmd/Ctrl + , and plain , shortcuts in workspace and documentation in ShortcutsModal
    expect(workspaceSrc).toContain(
      '(e.metaKey || e.ctrlKey) && !e.altKey && !e.isComposing && e.key === ","'
    );
    expect(workspaceSrc).toContain('if (e.key === ",")');
    expect(shortcutsSrc).toContain('keys: [","], labelKey: "shortcuts.item.comma"');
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
    expect(darkHtml).toContain("color: #c0caf5");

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
    expect(dawnHtml).toContain("color: #494468");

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
