import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET as getMessageBodyRoute } from "@/app/api/messages/[id]/body/route";
import { getDbContext } from "@/db";
import { accounts, messages } from "@/db/schema";
import { encryptSecret } from "@/lib/security/crypto";
import {
  DARK_THEMES,
  DEFAULT_GLASS_STYLE,
  GLASS_STYLES,
  GLASS_STYLE_OPTIONS,
  GLASS_STYLE_STORAGE_KEY,
  LEGACY_THEME_MIGRATIONS,
  LIGHT_THEMES,
  THEME_EARLY_INIT_SCRIPT,
  THEME_IDS,
  THEMES,
  applyGlassStyleToDocument,
  isValidThemeId,
  migrateLegacyThemeId,
  parseGlassStyle,
  readGlassStyle,
  resetGlassStyleFallbackForTest,
  resolveStrictThemeId,
  setMaildockGlassStyle,
  subscribeGlassStyle,
} from "@/lib/themes";
import { createIsolatedTestEnv, type IsolatedTestEnv } from "../helpers/test-env";

function runEarlyInitInVm(
  initialStorage: Record<string, string>,
  options: { throwOnSetItem?: boolean } = {}
) {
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
  root.dataset = new Proxy(root.dataset, {
    set(target, prop, value) {
      events.push(`dataset.${String(prop)}=${String(value)}`);
      target[String(prop)] = String(value);
      return true;
    },
  });

  vm.runInNewContext(THEME_EARLY_INIT_SCRIPT, {
    localStorage: localStorageMock,
    document: { documentElement: root },
  });
  return { root, store, classes, events };
}

describe("v2.2.0 Apple 6-Theme Roster, Legacy Migration & Liquid Glass System", () => {
  it("defines 6 Apple-curated themes (4 featured light + 2 classic dark) with ambient preview metadata", () => {
    expect(THEME_IDS).toEqual([
      "paper-light",
      "rose-pine-dawn",
      "arc-frost",
      "apple-mint",
      "graphite-dark",
      "tokyo-night",
    ]);
    expect(LIGHT_THEMES.map((t) => t.id)).toEqual([
      "paper-light",
      "rose-pine-dawn",
      "arc-frost",
      "apple-mint",
    ]);
    expect(DARK_THEMES.map((t) => t.id)).toEqual(["graphite-dark", "tokyo-night"]);

    expect(THEMES["paper-light"].nameZh).toBe("晴空浅白");
    expect(THEMES["paper-light"].nameEn).toBe("Apple Cloud");
    expect(THEMES["rose-pine-dawn"].nameZh).toBe("暖纸柔光");
    expect(THEMES["rose-pine-dawn"].nameEn).toBe("Apple Warm Paper");
    expect(THEMES["arc-frost"].nameZh).toBe("冰川晨雾");
    expect(THEMES["arc-frost"].nameEn).toBe("Apple Glacier");
    expect(THEMES["apple-mint"].nameZh).toBe("青提薄荷");
    expect(THEMES["apple-mint"].nameEn).toBe("Apple Mint Mist");
    expect(THEMES["graphite-dark"].nameZh).toBe("石墨深空");
    expect(THEMES["graphite-dark"].nameEn).toBe("Apple Space Gray");
    expect(THEMES["tokyo-night"].nameZh).toBe("午夜靛蓝");
    expect(THEMES["tokyo-night"].nameEn).toBe("Apple Midnight");

    const hexRe = /^#[0-9a-f]{6}$/i;
    for (const id of THEME_IDS) {
      const def = THEMES[id];
      expect(def.ambientPreview).toHaveLength(3);
      for (const stop of def.ambientPreview) {
        expect(stop).toMatch(hexRe);
      }
      expect(def.ambientBounds.lightest).toMatch(hexRe);
      expect(def.ambientBounds.darkest).toMatch(hexRe);
    }
  });

  it("migrates all 5 legacy theme IDs cleanly and blocks prototype pollution & injection", () => {
    expect(LEGACY_THEME_MIGRATIONS).toEqual({
      light: "paper-light",
      dark: "graphite-dark",
      "catppuccin-latte": "apple-mint",
      "catppuccin-mocha": "tokyo-night",
      "everforest-dark": "graphite-dark",
    });

    for (const [legacyId, expectedTarget] of Object.entries(LEGACY_THEME_MIGRATIONS)) {
      expect(isValidThemeId(legacyId)).toBe(false);
      expect(migrateLegacyThemeId(legacyId)).toBe(expectedTarget);
      expect(migrateLegacyThemeId(`  ${legacyId}  `)).toBe(expectedTarget);
      expect(resolveStrictThemeId(legacyId)).toBe("paper-light");
    }

    const maliciousInputs: unknown[] = [
      "__proto__",
      "constructor",
      "toString",
      "valueOf",
      "hasOwnProperty",
      "prototype",
      "paper-light;}body{background:url(https://evil.test)}",
      '<script>alert("xss")</script>',
      "",
      null,
      undefined,
      42,
      {},
    ];

    for (const bad of maliciousInputs) {
      expect(migrateLegacyThemeId(bad)).toBe("paper-light");
      expect(resolveStrictThemeId(bad)).toBe("paper-light");
      expect(isValidThemeId(bad)).toBe(false);
    }
  });

  it("executes THEME_EARLY_INIT_SCRIPT safely in VM for legacy migration, glass style, and prototype-key defense", () => {
    // 1. All 5 legacy theme IDs migrate cleanly and rewrite storage AFTER setting DOM attributes
    const legacyCases: Array<[string, string, "light" | "dark"]> = [
      ["light", "paper-light", "light"],
      ["dark", "graphite-dark", "dark"],
      ["catppuccin-latte", "apple-mint", "light"],
      ["catppuccin-mocha", "tokyo-night", "dark"],
      ["everforest-dark", "graphite-dark", "dark"],
    ];

    for (const [legacy, target, scheme] of legacyCases) {
      const res = runEarlyInitInVm({ maildock_theme: legacy });
      expect(res.root.dataset.theme).toBe(target);
      expect(res.root.dataset.scheme).toBe(scheme);
      expect(res.root.style.colorScheme).toBe(scheme);
      expect(res.classes.has("dark")).toBe(scheme === "dark");
      expect(res.root.dataset.glass).toBe("liquid");
      expect(res.store.get("maildock_theme")).toBe(target);
      expect(res.events.indexOf(`dataset.theme=${target}`)).toBeLessThan(
        res.events.indexOf(`setItem:maildock_theme=${target}`)
      );
      expect(res.events.indexOf("dataset.glass=liquid")).toBeLessThan(
        res.events.indexOf(`setItem:maildock_theme=${target}`)
      );
    }

    // 2. Storage write error on legacy migration never prevents glass/locale/density DOM setup
    const quotaFail = runEarlyInitInVm(
      {
        maildock_theme: "catppuccin-mocha",
        "maildock.glass": "mica",
        maildock_locale: "en",
        maildock_density: "relaxed",
      },
      { throwOnSetItem: true }
    );
    expect(quotaFail.root.dataset.theme).toBe("tokyo-night");
    expect(quotaFail.root.dataset.scheme).toBe("dark");
    expect(quotaFail.root.dataset.glass).toBe("mica");
    expect(quotaFail.root.lang).toBe("en");
    expect(quotaFail.root.dataset.density).toBe("relaxed");

    // 3. Glass style allowlist & fallback
    expect(runEarlyInitInVm({ "maildock.glass": "solid" }).root.dataset.glass).toBe("solid");
    expect(runEarlyInitInVm({ "maildock.glass": "liquid" }).root.dataset.glass).toBe("liquid");
    expect(runEarlyInitInVm({ "maildock.glass": "mica" }).root.dataset.glass).toBe("mica");
    expect(runEarlyInitInVm({ "maildock.glass": "frosted-evil" }).root.dataset.glass).toBe("liquid");
    expect(runEarlyInitInVm({ "maildock.glass": "__proto__" }).root.dataset.glass).toBe("liquid");
    expect(runEarlyInitInVm({}).root.dataset.glass).toBe("liquid");

    // 4. Prototype keys never pollute theme/scheme lookup
    for (const protoKey of ["__proto__", "constructor", "toString", "valueOf", "hasOwnProperty"]) {
      const res = runEarlyInitInVm({ maildock_theme: protoKey, "maildock.glass": protoKey });
      expect(res.root.dataset.theme).toBe("paper-light");
      expect(res.root.dataset.scheme).toBe("light");
      expect(res.root.dataset.glass).toBe("liquid");
      expect(res.classes.has("dark")).toBe(false);
    }
  });

  it("persists and notifies GlassStyle via maildock.glass with privacy-mode fallback", () => {
    expect(GLASS_STYLE_STORAGE_KEY).toBe("maildock.glass");
    expect(GLASS_STYLES).toEqual(["solid", "liquid", "mica"]);
    expect(DEFAULT_GLASS_STYLE).toBe("liquid");
    expect(GLASS_STYLE_OPTIONS.map((o) => o.id)).toEqual(["liquid", "mica", "solid"]);

    expect(parseGlassStyle("solid")).toBe("solid");
    expect(parseGlassStyle("mica")).toBe("mica");
    expect(parseGlassStyle("liquid")).toBe("liquid");
    expect(parseGlassStyle("  MICA  ")).toBe("mica");
    expect(parseGlassStyle("invalid")).toBe("liquid");
    expect(parseGlassStyle(null)).toBe("liquid");

    const originalWindow = globalThis.window;
    const originalDocument = globalThis.document;
    const target = new EventTarget();
    const store = new Map<string, string>();
    const dataset: Record<string, string> = {};

    try {
      resetGlassStyleFallbackForTest();
      globalThis.document = {
        documentElement: { dataset },
      } as unknown as Document;
      globalThis.window = {
        localStorage: {
          getItem: (k: string) => store.get(k) ?? null,
          setItem: (k: string, v: string) => {
            store.set(k, v);
          },
        },
        addEventListener: target.addEventListener.bind(target),
        removeEventListener: target.removeEventListener.bind(target),
        dispatchEvent: target.dispatchEvent.bind(target),
      } as unknown as Window & typeof globalThis;

      let changes = 0;
      const unsubscribe = subscribeGlassStyle(() => {
        changes += 1;
      });

      expect(readGlassStyle()).toBe("liquid");
      expect(setMaildockGlassStyle("mica")).toBe("mica");
      expect(store.get("maildock.glass")).toBe("mica");
      expect(dataset.glass).toBe("mica");
      expect(readGlassStyle()).toBe("mica");
      expect(changes).toBe(1);

      expect(setMaildockGlassStyle("solid")).toBe("solid");
      expect(store.get("maildock.glass")).toBe("solid");
      expect(dataset.glass).toBe("solid");
      expect(changes).toBe(2);

      // Invalid value safely coerces back to "liquid"
      expect(setMaildockGlassStyle("invalid" as unknown as "liquid")).toBe("liquid");
      expect(store.get("maildock.glass")).toBe("liquid");
      expect(dataset.glass).toBe("liquid");
      expect(changes).toBe(3);

      applyGlassStyleToDocument("mica");
      expect(dataset.glass).toBe("mica");

      unsubscribe();

      // Privacy-mode throwing localStorage still updates DOM & in-memory fallback
      resetGlassStyleFallbackForTest();
      globalThis.window = {
        localStorage: {
          getItem: () => {
            throw new Error("SecurityError");
          },
          setItem: () => {
            throw new Error("QuotaExceededError");
          },
        },
        addEventListener: target.addEventListener.bind(target),
        removeEventListener: target.removeEventListener.bind(target),
        dispatchEvent: target.dispatchEvent.bind(target),
      } as unknown as Window & typeof globalThis;

      expect(readGlassStyle()).toBe("liquid");
      expect(setMaildockGlassStyle("solid")).toBe("solid");
      expect(readGlassStyle()).toBe("solid");
      expect(dataset.glass).toBe("solid");
    } finally {
      resetGlassStyleFallbackForTest();
      globalThis.window = originalWindow;
      globalThis.document = originalDocument;
    }
  });

  it("enforces DESIGN.md accessibility & Tailwind v4 conventions on AmbientBackdrop, GlassStylePicker, ThemePicker, and layout.tsx", () => {
    const backdropSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/AmbientBackdrop.tsx"),
      "utf8"
    );
    expect(backdropSrc).toContain('aria-hidden="true"');
    expect(backdropSrc).toContain("pointer-events-none");
    expect(backdropSrc).toContain("md-ambient-backdrop");
    expect(backdropSrc).toContain("md-ambient-orb-1");
    expect(backdropSrc).toContain("md-ambient-orb-2");
    expect(backdropSrc).toContain("md-ambient-orb-3");
    expect(backdropSrc).not.toContain("requestAnimationFrame");
    expect(backdropSrc).not.toContain("setInterval");

    const glassPickerSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/GlassStylePicker.tsx"),
      "utf8"
    );
    expect(glassPickerSrc).toContain('role="radiogroup"');
    expect(glassPickerSrc).toContain('role="radio"');
    expect(glassPickerSrc).toContain("min-h-[44px]");
    expect(glassPickerSrc).not.toContain("<kbd");
    expect(glassPickerSrc).not.toMatch(/text-\[\d+(?:\.\d+)?px\]/);

    const themePickerSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/ThemePicker.tsx"),
      "utf8"
    );
    expect(themePickerSrc).toContain("主打浅色");
    expect(themePickerSrc).toContain("经典深色");
    expect(themePickerSrc).toContain("ambientPreview");
    expect(themePickerSrc).toContain("min-h-[44px]");
    expect(themePickerSrc).not.toContain("<kbd");
    expect(themePickerSrc).not.toMatch(/text-\[\d+(?:\.\d+)?px\]/);

    const layoutSrc = fs.readFileSync(path.resolve(process.cwd(), "src/app/layout.tsx"), "utf8");
    expect(layoutSrc).toContain('data-glass="liquid"');
    expect(layoutSrc).toContain("THEME_EARLY_INIT_SCRIPT");
  });
});

describe("API /api/messages/[id]/body Legacy Theme Allowlist Migration", () => {
  let env: IsolatedTestEnv;
  let msgId: string;

  beforeEach(() => {
    env = createIsolatedTestEnv("maildock-v22-theme-body-");
    const ctx = getDbContext();
    const accId = crypto.randomUUID();
    msgId = crypto.randomUUID();
    const now = Date.now();

    ctx.db
      .insert(accounts)
      .values({
        id: accId,
        email: "v22theme@163.com",
        displayName: "V22 Theme",
        provider: "163",
        imapHost: "imap.163.com",
        imapPort: 993,
        imapSecurity: "tls",
        smtpHost: "smtp.163.com",
        smtpPort: 465,
        smtpSecurity: "tls",
        username: "v22theme@163.com",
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
        subject: "v2.2 主题迁移测试",
        fromName: "Apple Tester",
        fromAddress: "tester@example.com",
        textBody: "测试正文",
        rawHtmlBody: "<p>Hello Liquid Glass</p>",
        dateMs: now,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  });

  afterEach(() => {
    env.cleanup();
  });

  it("maps legacy theme query params to the 6 Apple themes and safely rejects malicious values", async () => {
    const cases: Array<[string, string]> = [
      ["apple-mint", "apple-mint"],
      ["catppuccin-latte", "apple-mint"],
      ["catppuccin-mocha", "tokyo-night"],
      ["everforest-dark", "graphite-dark"],
      ["dark", "graphite-dark"],
      ["light", "paper-light"],
      ["__proto__", "paper-light"],
      ["constructor", "paper-light"],
      ["apple-mint;}body{background:url(//evil.test)}", "paper-light"],
    ];

    for (const [queryTheme, expectedTheme] of cases) {
      const res = await getMessageBodyRoute(
        new NextRequest(
          `http://127.0.0.1:3000/api/messages/${msgId}/body?allowRemote=0&theme=${encodeURIComponent(queryTheme)}`,
          { headers: { host: "127.0.0.1:3000" } }
        ),
        { params: Promise.resolve({ id: msgId }) }
      );
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html).toContain(`data-theme="${expectedTheme}"`);
      expect(html).not.toContain("evil.test");
    }
  });
});
