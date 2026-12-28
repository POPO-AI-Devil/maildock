import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ACCOUNT_BADGE_THEMES } from "@/lib/presets";
import {
  AMBIENT_BACKDROPS,
  THEME_IDS,
  THEMES,
  type AmbientBackdropId,
  type GlassStyle,
  type ThemeId,
} from "@/lib/themes";

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 };

function clampChannel(v: number): number {
  return Math.max(0, Math.min(255, v));
}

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

function parseRgbTuple(tuple: string, alpha: number): Rgba {
  const parts = tuple.split(",").map((p) => Number(p.trim()));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    throw new Error(`Unrecognized RGB tuple: ${tuple}`);
  }
  return { r: parts[0]!, g: parts[1]!, b: parts[2]!, a: alpha };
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

/** W3C Filter Effects Level 1 sRGB saturate() matrix transform. */
function applySaturateFilter(c: Rgba, satPercent: number): Rgba {
  const s = satPercent / 100;
  const r =
    (0.2126 + 0.7874 * s) * c.r + (0.7152 - 0.7152 * s) * c.g + (0.0722 - 0.0722 * s) * c.b;
  const g =
    (0.2126 - 0.2126 * s) * c.r + (0.7152 + 0.2848 * s) * c.g + (0.0722 - 0.0722 * s) * c.b;
  const b =
    (0.2126 - 0.2126 * s) * c.r + (0.7152 - 0.7152 * s) * c.g + (0.0722 + 0.9278 * s) * c.b;
  return { r: clampChannel(r), g: clampChannel(g), b: clampChannel(b), a: 1 };
}

/** W3C Filter Effects Level 1 sRGB brightness() multiplier. */
function applyBrightnessFilter(c: Rgba, factor: number): Rgba {
  return {
    r: clampChannel(c.r * factor),
    g: clampChannel(c.g * factor),
    b: clampChannel(c.b * factor),
    a: 1,
  };
}

/** Parses a CSS percentage string like "220%" into its numeric percent (220). */
function parsePercentVar(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (trimmed.endsWith("%")) {
    const num = Number(trimmed.slice(0, -1));
    if (Number.isFinite(num)) return num;
  }
  const num = Number(trimmed);
  return Number.isFinite(num) ? num * 100 : fallback;
}

/** Interpolates the 50% vertical midline rgba() of a CSS linear-gradient sheen. */
function parseSheenMidline(sheenCss: string | undefined): Rgba | null {
  if (!sheenCss || sheenCss.trim() === "none") return null;
  const matches = [
    ...sheenCss.matchAll(
      /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*\)\s*([\d.]+)%/gi
    ),
  ];
  if (matches.length === 0) return null;
  const stops = matches.map((m) => ({
    r: Number(m[1]),
    g: Number(m[2]),
    b: Number(m[3]),
    a: Number(m[4]),
    pct: Number(m[5]),
  }));
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i]!;
    const b = stops[i + 1]!;
    if (50 >= a.pct && 50 <= b.pct && b.pct > a.pct) {
      const t = (50 - a.pct) / (b.pct - a.pct);
      return {
        r: a.r + (b.r - a.r) * t,
        g: a.g + (b.g - a.g) * t,
        b: a.b + (b.b - a.b) * t,
        a: a.a + (b.a - a.a) * t,
      };
    }
  }
  const mid = stops[Math.floor(stops.length / 2)]!;
  return { r: mid.r, g: mid.g, b: mid.b, a: mid.a };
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

function selectorMatchesExact(
  selectorList: string,
  predicate: (singleSelector: string) => boolean
): boolean {
  return selectorList
    .split(",")
    .map((s) => s.trim())
    .some(predicate);
}

/**
 * Resolves CSS custom properties for a given (themeId, glassStyle, backdropId) combination
 * mirroring the actual @layer base -> @layer components CSS cascade in src/app/globals.css,
 * optionally applying an active accessibility media query (@media (prefers-contrast: more) or
 * @media (prefers-reduced-transparency: reduce)).
 */
function resolveCssVarsForState(
  blocks: CssBlock[],
  themeId: ThemeId,
  glassStyle: GlassStyle,
  backdropId: AmbientBackdropId,
  activeA11yMedia?: "prefers-contrast: more" | "prefers-reduced-transparency: reduce"
): Record<string, string> {
  const scheme = THEMES[themeId].scheme;
  const result: Record<string, string> = {};

  const selectorMatchesState = (sel: string): boolean => {
    const matchesRoot = selectorMatchesExact(sel, (s) => s === ":root");
    const matchesBaseScheme = selectorMatchesExact(
      sel,
      (s) =>
        (scheme === "dark" && (s === 'html[data-scheme="dark"]' || s === "html.dark")) ||
        (scheme === "light" && s === 'html[data-scheme="light"]')
    );
    const matchesBaseTheme = selectorMatchesExact(
      sel,
      (s) =>
        s === `html[data-theme="${themeId}"]` ||
        (themeId === "graphite-dark" && s === "html.dark:not([data-theme])")
    );
    const matchesThemeAnyGlass = selectorMatchesExact(
      sel,
      (s) => s === `html[data-theme="${themeId}"][data-glass]`
    );
    const matchesThemeGlass = selectorMatchesExact(
      sel,
      (s) => s === `html[data-theme="${themeId}"][data-glass="${glassStyle}"]`
    );
    const matchesGlassOnly = selectorMatchesExact(
      sel,
      (s) => s === `html[data-glass="${glassStyle}"]`
    );
    const matchesSchemeGlass = selectorMatchesExact(
      sel,
      (s) =>
        s === `html[data-scheme="${scheme}"][data-glass="${glassStyle}"]` ||
        (scheme === "dark" && s === `html.dark[data-glass="${glassStyle}"]`)
    );
    const matchesBackdrop =
      backdropId !== "aurora" &&
      selectorMatchesExact(
        sel,
        (s) =>
          s === `html[data-scheme="${scheme}"][data-backdrop="${backdropId}"]` ||
          (scheme === "dark" && s === `html.dark[data-backdrop="${backdropId}"]`)
      );

    return (
      matchesRoot ||
      matchesBaseScheme ||
      matchesBaseTheme ||
      matchesThemeAnyGlass ||
      matchesThemeGlass ||
      matchesGlassOnly ||
      matchesSchemeGlass ||
      matchesBackdrop
    );
  };

  // Pass 1: @layer base (lowest cascade layer)
  for (const block of blocks) {
    if (block.context.length === 1 && block.context[0] === "@layer base") {
      if (selectorMatchesState(block.selector)) {
        Object.assign(result, block.decls);
      }
    }
  }

  // Pass 2: @layer components (wins over @layer base; includes active a11y media queries)
  if (activeA11yMedia) {
    for (const block of blocks) {
      if (
        block.context.length === 2 &&
        block.context[0] === "@layer components" &&
        block.context[1] === `@media (${activeA11yMedia})`
      ) {
        if (selectorMatchesState(block.selector)) {
          Object.assign(result, block.decls);
        }
      }
    }
  }

  // Pass 3: Unlayered rules (CSS Cascade Layers spec: unlayered beats ALL layers!)
  for (const block of blocks) {
    if (block.context.length === 0 && !block.selector.startsWith("@")) {
      if (selectorMatchesState(block.selector)) {
        Object.assign(result, block.decls);
      }
    }
  }

  return result;
}

/**
 * Extracts all backdrop pixel combinations from CSS custom properties:
 *   canvas gradient stops -> optional .md-ambient-ribbon (scaled by --md-ambient-ribbon-opacity)
 *   -> single peak orb -> 50% dual-orb overlap.
 * Returns every sample so per-layer backdrop-filter (saturate + brightness) can be applied
 * to each pixel before computing the true worst-case contrast ratio.
 */
function extractBackdropHotspots(
  vars: Record<string, string>,
  orbOpacityMultiplier = 1
): { samples: Rgba[]; darkest: Rgba; lightest: Rgba } {
  const canvas = vars["--md-ambient-canvas"] ?? "";
  const stopMatches = canvas.match(/#[0-9a-f]{6}/gi) ?? [];
  if (stopMatches.length === 0) {
    throw new Error(`No gradient hex stops found in --md-ambient-canvas: ${canvas}`);
  }

  const ribbonCss = vars["--md-ambient-ribbon"] ?? "";
  const ribbonOpacity = Number(vars["--md-ambient-ribbon-opacity"] ?? "0");
  const ribbonStopColors = [
    ...ribbonCss.matchAll(/rgba?\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*(?:,\s*[\d.]+\s*)?\)/gi),
  ].map((m) => parseColor(m[0]));

  const orbColors: Rgba[] = [];
  for (const key of ["--md-ambient-orb-1", "--md-ambient-orb-2", "--md-ambient-orb-3"] as const) {
    const orbVal = vars[key] ?? "";
    const m = orbVal.match(/rgba?\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*(?:,\s*[\d.]+\s*)?\)/i);
    if (!m) {
      throw new Error(`No peak rgba() color found in ${key}: ${orbVal}`);
    }
    orbColors.push(parseColor(m[0]));
  }

  const orbOp = Number(vars["--md-ambient-orb-opacity"] ?? "0.84") * orbOpacityMultiplier;

  // DOM order: canvas -> .md-ambient-ribbon -> .md-ambient-orb-1..3
  const baseWithOptionalRibbon: Rgba[] = [];
  for (const stopHex of stopMatches) {
    const canvasBase = parseColor(stopHex);
    baseWithOptionalRibbon.push(canvasBase);
    if (ribbonOpacity > 0) {
      for (const ribbonStop of ribbonStopColors) {
        baseWithOptionalRibbon.push(
          composite({ ...ribbonStop, a: ribbonStop.a * ribbonOpacity }, canvasBase)
        );
      }
    }
  }

  const samples: Rgba[] = [];
  for (const base of baseWithOptionalRibbon) {
    samples.push(base);
    for (let i = 0; i < orbColors.length; i++) {
      const o1 = orbColors[i]!;
      const single = composite({ ...o1, a: o1.a * orbOp }, base);
      samples.push(single);
      for (let j = 0; j < orbColors.length; j++) {
        if (i === j) continue;
        const o2 = orbColors[j]!;
        const dual = composite({ ...o2, a: o2.a * orbOp * 0.5 }, single);
        samples.push(dual);
      }
    }
  }

  const sorted = [...samples].sort((a, b) => luminance(a) - luminance(b));
  return { samples, darkest: sorted[0]!, lightest: sorted[sorted.length - 1]! };
}

describe("7-Theme Apple WCAG >= 4.5:1 Contrast & v2.3.0 Crystal/Liquid Glass Accessibility Regression Suite", () => {
  const globalsCss = fs.readFileSync(
    path.resolve(process.cwd(), "src/app/globals.css"),
    "utf8"
  );
  const cssBlocks = readCssBlocks(globalsCss);

  it("enforces WCAG >= 4.5:1 across all solid surfaces, accent, primary, danger, warning, success, and badge pairs for all 7 Apple themes", () => {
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

    expect(THEME_IDS).toHaveLength(7);

    for (const id of THEME_IDS) {
      const def = THEMES[id];
      const t = def.tokens;
      const css = resolveCssVarsForState(cssBlocks, id, "solid", "aurora");

      // 1. Keep TS base tokens and CSS solid custom properties synchronized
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

      // 1b. Every theme defines v2.3.0 ambient, ribbon & 4-tier glass CSS variables
      expect(css["--md-ambient-canvas"]).toContain("gradient");
      expect(css["--md-ambient-orb-1"]).toContain("radial-gradient");
      expect(css["--md-ambient-orb-2"]).toContain("radial-gradient");
      expect(css["--md-ambient-orb-3"]).toContain("radial-gradient");
      expect(css["--md-ambient-ribbon"]).toContain("linear-gradient");
      expect(Number(css["--md-ambient-orb-opacity"])).toBeGreaterThanOrEqual(0.8);
      expect(css["--md-glass-rgb"]).toBeTruthy();
      expect(css["--md-glass-selected-rgb"]).toBeTruthy();
      expect(css["--md-glass-hover-rgb"]).toBeTruthy();
      expect(css["--md-crystal-surface"]).toBeTruthy();
      expect(css["--md-crystal-list-bg"]).toBeTruthy();
      expect(css["--md-crystal-card-bg"]).toBeTruthy();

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

  it("enforces worst-case ribbon + dual-orb + saturate/brightness + sheen WCAG >= 4.5:1 (and star >= 3.0:1) across 7 themes × liquid/crystal/mica × 4 adaptive backdrops", () => {
    const MIN_TEXT_RATIO = 4.5;
    const MIN_STAR_RATIO = 3.0;
    const failures: string[] = [];
    let totalChecks = 0;

    const translucentModes: ReadonlyArray<Exclude<GlassStyle, "solid">> = [
      "liquid",
      "crystal",
      "mica",
    ];

    for (const themeId of THEME_IDS) {
      const isDark = THEMES[themeId].scheme === "dark";

      for (const glassMode of translucentModes) {
        const orbMult = glassMode === "mica" ? 0.72 : 1;

        for (const backdropId of AMBIENT_BACKDROPS) {
          const vars = resolveCssVarsForState(cssBlocks, themeId, glassMode, backdropId);
          const { samples, darkest, lightest } = extractBackdropHotspots(vars, orbMult);
          const rawWorstBg = isDark ? lightest : darkest;

          const glassRgb = vars["--md-glass-rgb"]!;
          const selRgb = vars["--md-glass-selected-rgb"]!;
          const hoverRgb = vars["--md-glass-hover-rgb"]!;

          const fgColors = {
            text: parseColor(vars["--md-text"]!),
            text2: parseColor(vars["--md-text-2"]!),
            text3: parseColor(vars["--md-text-3"]!),
            accent: parseColor(vars["--md-accent"]!),
            selectedBar: parseColor(vars["--md-selected-bar"]!),
          };
          const starColor = parseColor(vars["--md-star"]!);

          const sheenBarMid = parseSheenMidline(vars["--md-glass-sheen"]);
          const sheenSoftMid = parseSheenMidline(vars["--md-glass-sheen-soft"]);

          const islandSpecs = [
            {
              name: "bar",
              alpha: Number(vars["--md-alpha-bar"]),
              sat: parsePercentVar(vars["--md-bar-saturate"], 180),
              bri: Number(vars["--md-bar-brightness"] ?? "1"),
              sheenMid: sheenBarMid,
            },
            {
              name: "side",
              alpha: Number(vars["--md-alpha-side"]),
              sat: parsePercentVar(vars["--md-side-saturate"], 180),
              bri: Number(vars["--md-side-brightness"] ?? "1"),
              sheenMid: sheenBarMid,
            },
            {
              name: "list",
              alpha: Number(vars["--md-alpha-list"]),
              sat: parsePercentVar(vars["--md-list-saturate"], 165),
              bri: Number(vars["--md-list-brightness"] ?? "1"),
              sheenMid: sheenSoftMid,
            },
            {
              name: "reader",
              alpha: Number(vars["--md-alpha-reader"]),
              sat: parsePercentVar(vars["--md-reader-saturate"], 155),
              bri: Number(vars["--md-reader-brightness"] ?? "1"),
              sheenMid: sheenSoftMid,
            },
          ] as const;

          const worstEffByLayer: Record<string, Rgba> = {};

          for (const layer of islandSpecs) {
            expect(layer.alpha, `${themeId}/${glassMode}/${layer.name} alpha`).toBeGreaterThan(0);
            expect(layer.alpha, `${themeId}/${glassMode}/${layer.name} alpha`).toBeLessThan(1);

            const tint = parseRgbTuple(glassRgb, layer.alpha);

            // Model A: deterministic ribbon + dual-orb without filter/sheen
            const effRawWorst = composite(tint, rawWorstBg);

            // Model B & C: apply actual per-layer sRGB saturate() + brightness() to every backdrop sample,
            // pick the worst post-filter pixel, and verify both without sheen AND with 50% sheen midline
            const filteredSamples = samples.map((px) =>
              applyBrightnessFilter(applySaturateFilter(px, layer.sat), layer.bri)
            );
            filteredSamples.sort((a, b) => luminance(a) - luminance(b));
            const filteredWorstBg = isDark
              ? filteredSamples[filteredSamples.length - 1]!
              : filteredSamples[0]!;

            const effFilteredNoSheen = composite(tint, filteredWorstBg);
            const effFilteredWithSheen = layer.sheenMid
              ? composite(layer.sheenMid, effFilteredNoSheen)
              : effFilteredNoSheen;

            worstEffByLayer[layer.name] = isDark ? effFilteredWithSheen : effFilteredNoSheen;

            const surfaceVariants: Array<[string, Rgba]> = [
              ["rawRibbonWorst", effRawWorst],
              ["filteredNoSheen", effFilteredNoSheen],
              ["filteredSheenMid", effFilteredWithSheen],
            ];

            for (const [variantName, effPx] of surfaceVariants) {
              for (const [fgName, fgPx] of Object.entries(fgColors)) {
                totalChecks += 1;
                const r = contrastRatio(fgPx, effPx);
                if (r < MIN_TEXT_RATIO) {
                  failures.push(
                    `[${themeId}/${glassMode}/${backdropId}] ${fgName} on ${layer.name}@${variantName} = ${r.toFixed(2)}:1 (< ${MIN_TEXT_RATIO}:1)`
                  );
                }
              }

              totalChecks += 1;
              const starR = contrastRatio(starColor, effPx);
              if (starR < MIN_STAR_RATIO) {
                failures.push(
                  `[${themeId}/${glassMode}/${backdropId}] star on ${layer.name}@${variantName} = ${starR.toFixed(2)}:1 (< ${MIN_STAR_RATIO}:1)`
                );
              }
            }
          }

          // Translucent selected row, hover item, search input, and reader footer over worst filtered islands
          const selAlpha = Number(vars["--md-alpha-sel"]);
          const hoverAlpha = Number(vars["--md-alpha-hover"]);
          const inputAlpha = Number(vars["--md-alpha-input"]);
          const footerAlpha = Number(vars["--md-alpha-footer"]);

          const interiorChecks: Array<[string, Rgba]> = [
            ["selectedOnList", composite(parseRgbTuple(selRgb, selAlpha), worstEffByLayer.list!)],
            ["selectedOnRawWorst", composite(parseRgbTuple(selRgb, selAlpha), rawWorstBg)],
            ["hoverOnSide", composite(parseRgbTuple(hoverRgb, hoverAlpha), worstEffByLayer.side!)],
            ["inputOnBar", composite(parseRgbTuple(glassRgb, inputAlpha), worstEffByLayer.bar!)],
            [
              "footerOnReader",
              composite(parseRgbTuple(glassRgb, footerAlpha), worstEffByLayer.reader!),
            ],
          ];

          for (const [surfaceName, surfPx] of interiorChecks) {
            for (const [fgName, fgPx] of Object.entries(fgColors)) {
              totalChecks += 1;
              const r = contrastRatio(fgPx, surfPx);
              if (r < MIN_TEXT_RATIO) {
                failures.push(
                  `[${themeId}/${glassMode}/${backdropId}] ${fgName} on ${surfaceName} = ${r.toFixed(2)}:1 (< ${MIN_TEXT_RATIO}:1)`
                );
              }
            }
          }
        }
      }
    }

    expect(totalChecks).toBeGreaterThanOrEqual(8000);
    expect(failures).toEqual([]);
  });

  it("enforces strict R === G === B zero-cast achromatic silver mist on mono-light even under crystal saturate(220%)", () => {
    for (const glassMode of ["mica", "liquid", "crystal"] as const) {
      const vars = resolveCssVarsForState(cssBlocks, "mono-light", glassMode, "aurora");
      const { samples } = extractBackdropHotspots(vars, glassMode === "mica" ? 0.72 : 1);
      expect(samples.length).toBeGreaterThan(0);

      for (const px of samples) {
        expect(Math.abs(px.r - px.g)).toBeLessThan(0.01);
        expect(Math.abs(px.g - px.b)).toBeLessThan(0.01);

        const filtered = applySaturateFilter(px, 220);
        expect(Math.abs(filtered.r - filtered.g)).toBeLessThan(0.01);
        expect(Math.abs(filtered.g - filtered.b)).toBeLessThan(0.01);
      }
    }
  });

  it("includes v2.3.0 Liquid 2.0, Crystal Clear, Mica 2.0, 4 adaptive backdrops, static GPU compositing, layered a11y fallbacks, and zero dead glass classes", () => {
    expect(globalsCss).toContain("--md-ease-apple: cubic-bezier(0.32, 0.72, 0, 1)");
    expect(globalsCss).toContain("--md-ambient-canvas:");
    expect(globalsCss).toContain("--md-ambient-orb-1:");
    expect(globalsCss).toContain("--md-ambient-orb-2:");
    expect(globalsCss).toContain("--md-ambient-orb-3:");
    expect(globalsCss).toContain("--md-ambient-ribbon:");
    expect(globalsCss).toContain("--md-ambient-orb-opacity:");
    expect(globalsCss).toContain("--md-bar-saturate:");
    expect(globalsCss).toContain("--md-bar-brightness:");
    expect(globalsCss).toContain("--md-glass-specular:");
    expect(globalsCss).toContain("--md-glass-sheen:");
    expect(globalsCss).toContain("--md-glass-input:");
    expect(globalsCss).toContain("--md-glass-selected:");
    expect(globalsCss).toContain("--md-glass-hover:");
    expect(globalsCss).toContain("--md-reader-footer-bg:");
    expect(globalsCss).toContain("contain: strict;");
    expect(globalsCss).not.toContain("will-change: transform");
    expect(globalsCss).not.toContain("translate3d");
    expect(globalsCss).not.toContain(".md-glass-panel");
    expect(globalsCss).not.toContain(".md-glass-bar");
    expect(globalsCss).toContain(".md-ambient-shell");
    expect(globalsCss).toContain(".md-ambient-ribbon");
    expect(globalsCss).toContain(".md-island-bar");
    expect(globalsCss).toContain(".md-island-sidebar");
    expect(globalsCss).toContain(".md-island-list");
    expect(globalsCss).toContain(".md-island-reader");
    expect(globalsCss).toContain('html[data-glass="crystal"]');
    expect(globalsCss).toContain('html[data-glass="mica"]');
    expect(globalsCss).toContain('html[data-glass="solid"]');
    expect(globalsCss).toContain('html[data-scheme="light"][data-backdrop="sky"]');
    expect(globalsCss).toContain('html[data-scheme="dark"][data-backdrop="sky"]');
    expect(globalsCss).toContain('html[data-scheme="light"][data-backdrop="prism"]');
    expect(globalsCss).toContain('html[data-scheme="dark"][data-backdrop="prism"]');
    expect(globalsCss).toContain('html[data-scheme="light"][data-backdrop="nebula"]');
    expect(globalsCss).toContain('html[data-scheme="dark"][data-backdrop="nebula"]');
    expect(globalsCss).toContain('html[data-glass="mica"] .md-island-list');
    expect(globalsCss).toContain("@layer base");
    expect(globalsCss).toContain("@layer components");
    expect(globalsCss).toContain(":focus-visible");
    expect(globalsCss).toContain("inset: -12px");

    // Strict Tailwind v4 Cascade Layer invariant:
    // 1. @layer base appears strictly before @layer components
    expect(globalsCss.indexOf("@layer base {")).toBeGreaterThan(-1);
    expect(globalsCss.indexOf("@layer components {")).toBeGreaterThan(
      globalsCss.indexOf("@layer base {")
    );

    // 2. ZERO unlayered blocks (no unlayered custom property or normal rule can shadow @layer components a11y overrides)
    const unlayeredRuleBlocks = cssBlocks.filter(
      (b) => b.context.length === 0 && !b.selector.startsWith("@layer")
    );
    expect(unlayeredRuleBlocks).toEqual([]);

    // 3. Base theme/glass/backdrop --md-* tokens live in @layer base
    const baseTokenBlocks = cssBlocks.filter(
      (b) =>
        b.context.length === 1 &&
        b.context[0] === "@layer base" &&
        Object.keys(b.decls).some((k) => k.startsWith("--md-"))
    );
    expect(baseTokenBlocks.length).toBeGreaterThanOrEqual(15);

    // 4. All 3 accessibility media queries live inside @layer components (strictly winning over @layer base)
    const a11yContexts = cssBlocks
      .filter((b) =>
        b.context.some(
          (c) =>
            c.includes("prefers-reduced-transparency: reduce") ||
            c.includes("prefers-contrast: more") ||
            c.includes("prefers-reduced-motion: reduce")
        )
      )
      .map((b) => b.context);
    expect(a11yContexts.length).toBeGreaterThan(0);
    for (const ctx of a11yContexts) {
      expect(ctx[0]).toBe("@layer components");
    }

    // 5. Real cascade simulation: prefers-contrast: more & prefers-reduced-transparency: reduce beat @layer base tokens
    for (const themeId of THEME_IDS) {
      const isDark = THEMES[themeId].scheme === "dark";
      const expectedBorder = isDark ? "rgba(241, 245, 249, 0.5)" : "rgba(24, 24, 27, 0.5)";

      for (const glassMode of ["liquid", "crystal", "mica"] as const) {
        const highContrast = resolveCssVarsForState(
          cssBlocks,
          themeId,
          glassMode,
          "prism",
          "prefers-contrast: more"
        );
        expect(Number(highContrast["--md-alpha-bar"])).toBeGreaterThanOrEqual(0.92);
        expect(Number(highContrast["--md-alpha-side"])).toBeGreaterThanOrEqual(0.94);
        expect(Number(highContrast["--md-alpha-list"])).toBeGreaterThanOrEqual(0.95);
        expect(Number(highContrast["--md-alpha-reader"])).toBeGreaterThanOrEqual(0.97);
        expect(highContrast["--md-glass-border"]).toBe(expectedBorder);

        const reducedTrans = resolveCssVarsForState(
          cssBlocks,
          themeId,
          glassMode,
          "nebula",
          "prefers-reduced-transparency: reduce"
        );
        expect(reducedTrans["--md-text"]).toBe(THEMES[themeId].tokens.text);
        expect(reducedTrans["--md-text-2"]).toBe(THEMES[themeId].tokens.text2);
        expect(reducedTrans["--md-text-3"]).toBe(THEMES[themeId].tokens.text3);
        expect(reducedTrans["--md-accent"]).toBe(THEMES[themeId].tokens.accent);
        expect(reducedTrans["--md-selected-bar"]).toBe(THEMES[themeId].tokens.selectedBar);
        expect(reducedTrans["--md-glass-input"]).toBe("var(--md-surface)");
        expect(reducedTrans["--md-glass-selected"]).toBe("var(--md-selected)");
        expect(reducedTrans["--md-glass-hover"]).toBe("var(--md-hover)");
        expect(reducedTrans["--md-reader-footer-bg"]).toBe("var(--md-list)");
      }
    }
  });

  it("enforces zero double-glass stacking across all modals, popovers, dropdowns, and UndoSendToast", () => {
    const componentsDir = path.resolve(process.cwd(), "src/components");

    const opaqueOverlayFiles = [
      "ThemePicker.tsx",
      "ShortcutsModal.tsx",
      "AttachmentPreviewModal.tsx",
      "RecipientChipInput.tsx",
      "UndoSendToast.tsx",
      "AnchoredPopover.tsx",
      "SettingsModal.tsx",
      "ComposeModal.tsx",
      "AccountWizardModal.tsx",
    ] as const;

    for (const file of opaqueOverlayFiles) {
      const src = fs.readFileSync(path.join(componentsDir, file), "utf8");
      expect(src, `${file} must NOT use .md-glass-panel (zero glass-on-glass)`).not.toContain(
        "md-glass-panel"
      );
      expect(src, `${file} must NOT add backdrop-blur`).not.toContain("backdrop-blur");
    }

    expect(
      fs.readFileSync(path.join(componentsDir, "ThemePicker.tsx"), "utf8")
    ).toContain("bg-[var(--md-surface)]");
    expect(
      fs.readFileSync(path.join(componentsDir, "ShortcutsModal.tsx"), "utf8")
    ).toContain("bg-[var(--md-surface)]");
    expect(
      fs.readFileSync(path.join(componentsDir, "AttachmentPreviewModal.tsx"), "utf8")
    ).toContain("bg-[var(--md-surface)]");
    expect(
      fs.readFileSync(path.join(componentsDir, "RecipientChipInput.tsx"), "utf8")
    ).toContain("bg-[var(--md-surface)]");
    expect(
      fs.readFileSync(path.join(componentsDir, "UndoSendToast.tsx"), "utf8")
    ).toContain("bg-[var(--md-elevated)]");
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
    expect(settingsSrc).toContain("h-[580px]");
    expect(settingsSrc).toContain("w-[740px]");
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
    expect(designMd).toContain("crystal");
    expect(designMd).toContain("nebula");
  });
});
