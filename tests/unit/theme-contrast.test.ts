import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ACCOUNT_BADGE_THEMES } from "@/lib/presets";
import { THEME_IDS, THEMES, type ThemeId } from "@/lib/themes";

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 };

/** Parse #rgb, #rrggbb, rgb(), or rgba() into { r, g, b, a } (channels 0-255, alpha 0-1). */
function parseColor(input: string): Rgba {
  const s = String(input).trim().toLowerCase();
  let m = s.match(/^#([0-9a-f]{3})$/);
  if (m) {
    const [r, g, b] = [...m[1]!].map((c) => parseInt(c + c, 16));
    return { r: r!, g: g!, b: b!, a: 1 };
  }
  m = s.match(/^#([0-9a-f]{6})$/);
  if (m) {
    const v = parseInt(m[1]!, 16);
    return { r: (v >> 16) & 255, g: (v >> 8) & 255, b: v & 255, a: 1 };
  }
  m = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/);
  if (m) {
    return {
      r: Number(m[1]),
      g: Number(m[2]),
      b: Number(m[3]),
      a: m[4] === undefined ? 1 : Number(m[4]),
    };
  }
  throw new Error(`Unrecognized color: ${input}`);
}

/** Alpha-composite a foreground color over an opaque background (WCAG 2.1). */
function composite(fg: Rgba, bg: Rgba = WHITE): Rgba {
  const a = fg.a;
  return {
    r: a * fg.r + (1 - a) * bg.r,
    g: a * fg.g + (1 - a) * bg.g,
    b: a * fg.b + (1 - a) * bg.b,
    a: 1,
  };
}

function channel(c: number): number {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

/** WCAG 2.1 relative luminance of an opaque color. */
function luminance(c: Rgba): number {
  return 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
}

/** WCAG 2.1 contrast ratio between two opaque colors (1 to 21). */
function contrastRatio(a: Rgba, b: Rgba): number {
  const la = luminance(a);
  const lb = luminance(b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

function measureContrast(fgRaw: string, bgRaw: string, baseRaw = "#ffffff"): number {
  const base = composite(parseColor(baseRaw));
  const bg = composite(parseColor(bgRaw), base);
  const fg = composite(parseColor(fgRaw), bg);
  return contrastRatio(fg, bg);
}

interface CssBlock {
  context: string[];
  selector: string;
  decls: Record<string, string>;
}

function readCssBlocks(css: string): CssBlock[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const stack: Array<{ prelude: string; decls: string[] }> = [];
  const out: CssBlock[] = [];
  let buf = "";

  for (const ch of text) {
    if (ch === "{") {
      stack.push({ prelude: buf.trim(), decls: [] });
      buf = "";
    } else if (ch === ";") {
      if (stack.length > 0) stack[stack.length - 1]!.decls.push(buf);
      buf = "";
    } else if (ch === "}") {
      if (stack.length > 0) {
        const frame = stack.pop()!;
        if (buf.trim()) frame.decls.push(buf);
        const decls: Record<string, string> = {};
        for (const item of frame.decls) {
          const i = item.indexOf(":");
          if (i > 0) {
            decls[item.slice(0, i).trim()] = item.slice(i + 1).trim();
          }
        }
        out.push({
          context: stack.map((f) => f.prelude.replace(/\s+/g, " ")),
          selector: frame.prelude.replace(/\s+/g, " "),
          decls,
        });
      }
      buf = "";
    } else {
      buf += ch;
    }
  }
  return out;
}

function resolveCssThemeVars(css: string): Record<ThemeId, Record<string, string>> {
  const blocks = readCssBlocks(css);
  const rootVars: Record<string, string> = {};
  const darkShared: Record<string, string> = {};
  const perTheme: Record<string, Record<string, string>> = {};

  for (const block of blocks) {
    if (block.context.length !== 0) continue;
    if (block.selector === ":root") {
      Object.assign(rootVars, block.decls);
    }
    if (block.selector.includes('html[data-scheme="dark"]')) {
      Object.assign(darkShared, block.decls);
    }
    for (const id of THEME_IDS) {
      if (block.selector.includes(`html[data-theme="${id}"]`)) {
        perTheme[id] = { ...(perTheme[id] ?? {}), ...block.decls };
      }
    }
  }

  const resolved = {} as Record<ThemeId, Record<string, string>>;
  for (const id of THEME_IDS) {
    const isDark = THEMES[id].scheme === "dark";
    resolved[id] = {
      ...rootVars,
      ...(isDark ? darkShared : {}),
      ...(perTheme[id] ?? {}),
    };
  }
  return resolved;
}

describe("6-Theme Apple WCAG >= 4.5:1 Contrast & Liquid Glass Accessibility Regression Suite", () => {
  const globalsCss = fs.readFileSync(
    path.resolve(process.cwd(), "src/app/globals.css"),
    "utf8"
  );
  const cssVarsByTheme = resolveCssThemeVars(globalsCss);

  it("enforces WCAG >= 4.5:1 across all solid, Liquid Glass, Mica, accent, primary, danger, warning, success, and badge surfaces for all 6 Apple themes", () => {
    const MIN_RATIO = 4.5;
    const failures: string[] = [];

    const check = (themeId: string, label: string, fg: string, bg: string, base?: string) => {
      const ratio = measureContrast(fg, bg, base);
      if (ratio < MIN_RATIO) {
        failures.push(
          `[${themeId}] ${label}: ${fg} on ${bg} (base ${base ?? "#ffffff"}) = ${ratio.toFixed(2)}:1 (< ${MIN_RATIO}:1)`
        );
      }
    };

    expect(THEME_IDS).toHaveLength(6);

    for (const id of THEME_IDS) {
      const def = THEMES[id];
      const t = def.tokens;
      const css = cssVarsByTheme[id];

      // 1. Keep TS tokens and CSS custom properties synchronized
      expect(css["--md-bg"]).toBe(t.bg);
      expect(css["--md-sidebar"]).toBe(t.sidebar);
      expect(css["--md-list"]).toBe(t.list);
      expect(css["--md-surface"]).toBe(t.surface);
      expect(css["--md-surface-2"]).toBe(t.surface2);
      expect(css["--md-grouped"]).toBe(t.grouped);
      expect(css["--md-elevated"]).toBe(t.elevated);
      expect(css["--md-hover"]).toBe(t.hover);
      expect(css["--md-selected"]).toBe(t.selected);
      expect(css["--md-selected-bar"]).toBe(t.selectedBar);
      expect(css["--md-text"]).toBe(t.text);
      expect(css["--md-text-2"]).toBe(t.text2);
      expect(css["--md-text-3"]).toBe(t.text3);
      expect(css["--md-primary"]).toBe(t.primary);
      expect(css["--md-primary-fg"]).toBe(t.primaryFg);
      expect(css["--md-primary-hover"]).toBe(t.primaryHover);
      expect(css["--md-accent"]).toBe(t.accent);
      expect(css["--md-danger-fill"]).toBe(t.dangerFill);
      expect(css["--md-danger-text"]).toBe(t.dangerText);
      expect(css["--md-ok-text"]).toBe(t.okText);
      expect(css["--md-warn-bg"]).toBe(t.warnBg);
      expect(css["--md-warn-text"]).toBe(t.warnText);

      // 1b. Every theme defines dedicated Plan 1 ambient & 3-tier glass CSS variables
      expect(css["--md-ambient-canvas"]).toContain("gradient");
      expect(css["--md-ambient-orb-1"]).toContain("radial-gradient");
      expect(css["--md-ambient-orb-2"]).toContain("radial-gradient");
      expect(css["--md-ambient-orb-3"]).toContain("radial-gradient");
      expect(Number(css["--md-ambient-orb-opacity"])).toBeGreaterThan(0);
      expect(css["--md-glass-bg"]).toBeTruthy();
      expect(css["--md-glass-surface"]).toBeTruthy();
      expect(css["--md-list-glass-bg"]).toBeTruthy();
      expect(css["--md-card-glass-bg"]).toBeTruthy();
      expect(css["--md-mica-bg"]).toBeTruthy();
      expect(css["--md-mica-surface"]).toBeTruthy();
      expect(css["--md-mica-list-bg"]).toBeTruthy();
      expect(css["--md-mica-card-bg"]).toBeTruthy();

      // 2. text / text2 / text3 on all solid interactive and reading surfaces
      const surfaceKeys = [
        "bg",
        "list",
        "sidebar",
        "surface",
        "surface2",
        "hover",
        "selected",
        "grouped",
        "elevated",
      ] as const;

      for (const fgKey of ["text", "text2", "text3"] as const) {
        for (const bgKey of surfaceKeys) {
          check(id, `${fgKey} on ${bgKey}`, t[fgKey], t[bgKey]);
        }
      }

      // 2b. Liquid Glass & Mica composited backgrounds (both lightest and darkest ambient bounds)
      const translucentSurfaceVars = [
        "--md-glass-bg",
        "--md-glass-surface",
        "--md-list-glass-bg",
        "--md-card-glass-bg",
        "--md-mica-bg",
        "--md-mica-surface",
        "--md-mica-list-bg",
        "--md-mica-card-bg",
      ] as const;
      const ambientExtremes = [
        ["ambientLightest", def.ambientBounds.lightest],
        ["ambientDarkest", def.ambientBounds.darkest],
      ] as const;

      for (const surfaceVar of translucentSurfaceVars) {
        const glassColor = css[surfaceVar]!;
        for (const [boundName, boundHex] of ambientExtremes) {
          for (const fgKey of ["text", "text2", "text3", "accent", "selectedBar"] as const) {
            check(id, `${fgKey} on ${surfaceVar}@${boundName}`, t[fgKey], glassColor, boundHex);
          }
          const starLiquidRatio = measureContrast(css["--md-star"]!, glassColor, boundHex);
          if (starLiquidRatio < 3.0) {
            failures.push(
              `[${id}] --md-star (${css["--md-star"]}) on ${surfaceVar}@${boundName} (${boundHex}) = ${starLiquidRatio.toFixed(2)}:1 (< 3.0:1)`
            );
          }
        }
      }

      // 3. primaryFg on primary & primaryHover
      check(id, "primaryFg on primary", t.primaryFg, t.primary);
      check(id, "primaryFg on primaryHover", t.primaryFg, t.primaryHover);

      // 4. accent & selectedBar on core chrome, reading, and interactive surfaces
      for (const fgKey of ["accent", "selectedBar"] as const) {
        for (const bgKey of [
          "bg",
          "list",
          "sidebar",
          "surface",
          "surface2",
          "hover",
          "selected",
        ] as const) {
          check(id, `${fgKey} on ${bgKey}`, t[fgKey], t[bgKey]);
        }
      }

      // 4b. Star icon & compact storage bar non-text graphical contrast (WCAG 2.1 SC 1.4.11 >= 3.0:1)
      const starColor = css["--md-star"]!;
      for (const bgKey of ["bg", "list", "surface", "hover", "selected", "surface2"] as const) {
        const starRatio = measureContrast(starColor, t[bgKey]);
        if (starRatio < 3.0) {
          failures.push(
            `[${id}] --md-star (${starColor}) on ${bgKey} (${t[bgKey]}) = ${starRatio.toFixed(2)}:1 (< 3.0:1)`
          );
        }
      }
      const criticalBarRatio = measureContrast(css["--md-danger-text"]!, t.surface2);
      if (criticalBarRatio < 3.0) {
        failures.push(
          `[${id}] --md-danger-text (${css["--md-danger-text"]}) on surface2 (${t.surface2}) = ${criticalBarRatio.toFixed(2)}:1 (< 3.0:1)`
        );
      }

      // 5. White text on destructive solid fill (--md-danger-fill)
      check(id, "#ffffff on dangerFill", "#ffffff", t.dangerFill);

      // 6. Semantic alert pairs (warn / ok / danger)
      check(id, "warnText on warnBg", t.warnText, t.warnBg, t.surface);
      check(id, "okText on okBg", css["--md-ok-text"]!, css["--md-ok-bg"]!, t.surface);
      check(
        id,
        "dangerText on dangerBg",
        css["--md-danger-text"]!,
        css["--md-danger-bg"]!,
        t.surface
      );

      // 7. Provider badges (163 / Gmail / QQ) in TS
      for (const provider of ["163", "gmail", "qq"] as const) {
        check(
          id,
          `provider badge ${provider}`,
          def.badges[provider].text,
          def.badges[provider].bg
        );
      }

      // 8. All 7 CSS account badges
      for (const badge of [
        "emerald",
        "coral",
        "sky",
        "amber",
        "violet",
        "cyan",
        "slate",
      ] as const) {
        check(
          id,
          `css badge ${badge}`,
          css[`--md-badge-${badge}-text`]!,
          css[`--md-badge-${badge}-bg`]!
        );
      }
    }

    // 9. Fallback ACCOUNT_BADGE_THEMES in presets.ts
    for (const [key, badge] of Object.entries(ACCOUNT_BADGE_THEMES)) {
      check("presets-light", `fallback badge ${key}`, badge.lightText, badge.lightBg);
      check("presets-dark", `fallback badge ${key}`, badge.darkText, badge.darkBg);
    }

    expect(failures).toEqual([]);
  });

  it("includes Plan 1 Liquid Glass islands, 3-tier glass styles, Apple motion curve, and all 3 accessibility media query fallbacks", () => {
    expect(globalsCss).toContain("blur(28px) saturate(190%)");
    expect(globalsCss).toContain("--md-ease-apple: cubic-bezier(0.32, 0.72, 0, 1)");
    expect(globalsCss).toContain("--md-ambient-canvas:");
    expect(globalsCss).toContain("--md-ambient-orb-1:");
    expect(globalsCss).toContain("--md-ambient-orb-2:");
    expect(globalsCss).toContain("--md-ambient-orb-3:");
    expect(globalsCss).toContain("--md-ambient-orb-opacity:");
    expect(globalsCss).toContain("--md-list-glass-bg:");
    expect(globalsCss).toContain("--md-card-glass-bg:");
    expect(globalsCss).toContain("--md-glass-border:");
    expect(globalsCss).toContain("--md-glass-highlight:");
    expect(globalsCss).toContain("--md-glass-shadow:");
    expect(globalsCss).toContain("--md-danger-fill:");
    expect(globalsCss).toContain("--md-grouped:");
    expect(globalsCss).toContain("--md-elevated:");
    expect(globalsCss).toContain(".md-ambient-shell");
    expect(globalsCss).toContain(".md-island-bar");
    expect(globalsCss).toContain(".md-island-sidebar");
    expect(globalsCss).toContain(".md-island-list");
    expect(globalsCss).toContain(".md-island-reader");
    expect(globalsCss).toContain('html[data-glass="solid"]');
    expect(globalsCss).toContain('html[data-glass="mica"]');
    expect(globalsCss).toContain("@media (prefers-reduced-transparency: reduce)");
    expect(globalsCss).toContain("@media (prefers-contrast: more)");
    expect(globalsCss).toContain("@media (prefers-reduced-motion: reduce)");
    expect(globalsCss).toContain("@layer base");
    expect(globalsCss).toContain("@layer components");
    expect(globalsCss).toContain(":focus-visible");
    expect(globalsCss).toContain("inset: -12px");
  });

  it("enforces >= 0.6875rem (11px) typography floor, non-hover-only controls, floating mobile pill, grouped settings, and DESIGN.md", () => {
    const componentsDir = path.resolve(process.cwd(), "src/components");
    const componentFiles = fs
      .readdirSync(componentsDir)
      .filter((f) => f.endsWith(".tsx"));

    const sub11pxRe = /text-\[(?:[0-9]|10)(?:\.[0-9]+)?px\]/g;
    const hoverOnlyHiddenRe = /hidden[^\n"]*group-hover:inline-flex/g;

    const typographyViolations: string[] = [];
    const hoverOnlyViolations: string[] = [];

    for (const file of componentFiles) {
      const content = fs.readFileSync(path.join(componentsDir, file), "utf8");
      const sub11Matches = content.match(sub11pxRe);
      if (sub11Matches) {
        typographyViolations.push(`${file}: ${sub11Matches.join(", ")}`);
      }
      const hoverMatches = content.match(hoverOnlyHiddenRe);
      if (hoverMatches) {
        hoverOnlyViolations.push(`${file}: ${hoverMatches.join(", ")}`);
      }
    }

    expect(typographyViolations).toEqual([]);
    expect(hoverOnlyViolations).toEqual([]);

    const mobileBarSrc = fs.readFileSync(path.join(componentsDir, "MobileBottomBar.tsx"), "utf8");
    expect(mobileBarSrc).toContain("md-glass-pill");
    expect(mobileBarSrc).toContain("rounded-[28px]");
    expect(mobileBarSrc).toContain("w-[min(92vw,360px)]");
    expect(mobileBarSrc).toContain("min-h-[44px] min-w-[44px]");
    expect(mobileBarSrc).toContain("var(--md-danger-fill)");

    const settingsSrc = fs.readFileSync(path.join(componentsDir, "SettingsModal.tsx"), "utf8");
    expect(settingsSrc).toContain("rounded-[22px]");
    expect(settingsSrc).toContain("bg-[var(--md-grouped)]");
    expect(settingsSrc).toContain("md-inset-group");
    expect(settingsSrc).toContain("md-inset-row");
    expect(settingsSrc).toContain("md-switch");

    const previewSrc = fs.readFileSync(
      path.join(componentsDir, "AttachmentPreviewModal.tsx"),
      "utf8"
    );
    expect(previewSrc).toContain('e.key === "Escape"');
    expect(previewSrc).not.toContain("backdrop-blur");

    const drawerSrc = fs.readFileSync(path.join(componentsDir, "MobileDrawer.tsx"), "utf8");
    expect(drawerSrc).toContain("md-glass-sidebar");
    expect(drawerSrc).not.toContain("backdrop-blur");

    const designMd = fs.readFileSync(path.resolve(process.cwd(), "DESIGN.md"), "utf8");
    expect(designMd).toContain("## Overview");
    expect(designMd).toContain("## Colors");
    expect(designMd).toContain("## Elevation & Depth");
    expect(designMd).toContain("## Do's and Don'ts");
  });
});
