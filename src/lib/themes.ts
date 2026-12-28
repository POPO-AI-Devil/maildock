import {
  AMBIENT_BACKDROPS,
  DEFAULT_AMBIENT_BACKDROP,
  DEFAULT_GLASS_STYLE,
  GLASS_STYLES,
  parseAmbientBackdrop,
  parseGlassStyle,
  type AmbientBackdropId,
  type GlassStyle,
} from "./v22-types";

export {
  AMBIENT_BACKDROPS,
  DEFAULT_AMBIENT_BACKDROP,
  DEFAULT_GLASS_STYLE,
  GLASS_STYLES,
  parseAmbientBackdrop,
  parseGlassStyle,
  type AmbientBackdropId,
  type GlassStyle,
};

export const THEME_IDS = [
  "paper-light",
  "rose-pine-dawn",
  "arc-frost",
  "apple-mint",
  "graphite-dark",
  "tokyo-night",
] as const;

export type ThemeId = (typeof THEME_IDS)[number];
export type ThemeScheme = "light" | "dark";

export const DEFAULT_THEME_ID: ThemeId = "paper-light";
export const DEFAULT_DARK_THEME_ID: ThemeId = "graphite-dark";
export const THEME_STORAGE_KEY = "maildock_theme";
export const LAST_LIGHT_THEME_STORAGE_KEY = "maildock_last_light_theme";
export const LAST_DARK_THEME_STORAGE_KEY = "maildock_last_dark_theme";

export const GLASS_STYLE_STORAGE_KEY = "maildock.glass";
export const GLASS_STYLE_CHANGE_EVENT = "maildock-glass-change";
export const AMBIENT_BACKDROP_STORAGE_KEY = "maildock.backdrop";
export const AMBIENT_BACKDROP_CHANGE_EVENT = "maildock-backdrop-change";

export const LOCALES = ["zh-CN", "en"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "zh-CN";
export const LOCALE_STORAGE_KEY = "maildock_locale";

export const DENSITIES = ["compact", "comfortable", "relaxed"] as const;
export type Density = (typeof DENSITIES)[number];
export const DEFAULT_DENSITY: Density = "comfortable";
export const DENSITY_STORAGE_KEY = "maildock_density";

export const DEFAULT_EMAIL_VIEWS = ["html", "text"] as const;
export type DefaultEmailView = (typeof DEFAULT_EMAIL_VIEWS)[number];
export const DEFAULT_VIEW_STORAGE_KEY = "maildock_default_view";

export const SHORTCUTS_ENABLED_STORAGE_KEY = "maildock_shortcuts_enabled";

export interface GlassStyleOption {
  id: GlassStyle;
  labelZh: string;
  labelEn: string;
  badgeZh?: string;
  badgeEn?: string;
  descZh: string;
  descEn: string;
}

export const GLASS_STYLE_OPTIONS: readonly GlassStyleOption[] = [
  {
    id: "liquid",
    labelZh: "液态柔光",
    labelEn: "Liquid Glass",
    badgeZh: "默认",
    badgeEn: "Default",
    descZh: "通透悬浮岛屿 + 四向镜面亮边 + 护眼精装信纸阅读卡",
    descEn: "Translucent floating islands, 4-edge specular rim, eye-care reading sheet",
  },
  {
    id: "crystal",
    labelZh: "冰晶超透",
    labelEn: "Crystal Clear",
    badgeZh: "超透",
    badgeEn: "Ultra Clear",
    descZh: "极致通透折射 + 双环水晶高光 + 极光丝带，动态透光提升 9×",
    descEn: "Ultra-clear refraction, dual crystal rim & aurora ribbon (9× translucency)",
  },
  {
    id: "mica",
    labelZh: "柔雾微透",
    labelEn: "Frosted Mica",
    descZh: "柔和柔焦磨砂质感，适度提透同时降低背景视觉干扰",
    descEn: "Soft frosted blur with gentle light diffusion for calm focus",
  },
  {
    id: "solid",
    labelZh: "极简纯色",
    labelEn: "Pure Solid",
    descZh: "关闭漫反射光景与半透明效果，回归零模糊纯净实色界面",
    descEn: "Disables ambient backdrop and blur for crisp opaque surfaces",
  },
] as const;

export interface AmbientBackdropOption {
  id: AmbientBackdropId;
  labelZh: string;
  labelEn: string;
  badgeZh?: string;
  badgeEn?: string;
  descZh: string;
  descEn: string;
  previewLight: [string, string, string];
  previewDark: [string, string, string];
}

export const AMBIENT_BACKDROP_OPTIONS: readonly AmbientBackdropOption[] = [
  {
    id: "aurora",
    labelZh: "柔和极光",
    labelEn: "Soft Aurora",
    badgeZh: "默认",
    badgeEn: "Default",
    descZh: "跟随当前 Apple 主题原生极光色系",
    descEn: "Follows the active Apple theme native aurora palette",
    previewLight: ["#60a5fa", "#a78bfa", "#38bdf8"],
    previewDark: ["#1c66c6", "#127e98", "#4e3cae"],
  },
  {
    id: "sky",
    labelZh: "清晨晴空",
    labelEn: "Morning Sky",
    descZh: "浅色天蓝蜜桃晨曦 · 深色暮光晴空暖霞",
    descEn: "Sky blue & peach sunrise in light · twilight glow in dark",
    previewLight: ["#60a5fa", "#eef6ff", "#fdba74"],
    previewDark: ["#2270d0", "#0e1a32", "#b05634"],
  },
  {
    id: "prism",
    labelZh: "液态虹彩",
    labelEn: "Liquid Prism",
    descZh: "浅色青紫玫棱镜柔光 · 深色深海极光紫红",
    descEn: "Cyan, violet & rose prism glow · deep marine aurora in dark",
    previewLight: ["#38bdf8", "#c084fc", "#f472b6"],
    previewDark: ["#1686b0", "#8038c6", "#b23476"],
  },
  {
    id: "nebula",
    labelZh: "深空星云",
    labelEn: "Deep Nebula",
    descZh: "浅色星云紫雾 · 深色高能量宇宙靛青星云",
    descEn: "Violet starlight mist in light · cosmic indigo nebula in dark",
    previewLight: ["#818cf8", "#c4b5fd", "#60a5fa"],
    previewDark: ["#3e52d0", "#7a34c0", "#147ab0"],
  },
] as const;

export interface ThemeTokens {
  bg: string;
  sidebar: string;
  list: string;
  surface: string;
  surface2: string;
  grouped: string;
  elevated: string;
  hover: string;
  selected: string;
  selectedBar: string;
  border: string;
  borderSoft: string;
  text: string;
  text2: string;
  text3: string;
  primary: string;
  primaryFg: string;
  primaryHover: string;
  accent: string;
  dangerFill: string;
  dangerText: string;
  okText: string;
  warnBg: string;
  warnBorder: string;
  warnText: string;
}

export interface ProviderBadgePalette {
  "163": { text: string; bg: string };
  gmail: { text: string; bg: string };
  qq: { text: string; bg: string };
}

export interface ThemeAmbientBounds {
  lightest: string;
  darkest: string;
}

export interface ThemeDefinition {
  id: ThemeId;
  scheme: ThemeScheme;
  nameZh: string;
  nameEn: string;
  taglineZh: string;
  taglineEn: string;
  tokens: ThemeTokens;
  badges: ProviderBadgePalette;
  previewSwatches: [string, string, string, string];
  ambientPreview: [string, string, string];
  ambientBounds: ThemeAmbientBounds;
}

export const THEMES: Record<ThemeId, ThemeDefinition> = {
  "paper-light": {
    id: "paper-light",
    scheme: "light",
    nameZh: "晴空浅白",
    nameEn: "Apple Cloud",
    taglineZh: "纯净苹果白 · 天蓝珍珠柔光",
    taglineEn: "Pure Apple white · Sky pearl ambient",
    tokens: {
      bg: "#ffffff",
      sidebar: "#f5f6f9",
      list: "#fbfcfe",
      surface: "#ffffff",
      surface2: "#eeeef3",
      grouped: "#f2f3f8",
      elevated: "#f6f7fa",
      hover: "#eaecef",
      selected: "#e8f1ff",
      selectedBar: "#0062ce",
      border: "#dcdce4",
      borderSoft: "#ececf2",
      text: "#18181b",
      text2: "#484852",
      text3: "#5e5e68",
      primary: "#0068da",
      primaryFg: "#ffffff",
      primaryHover: "#0055b8",
      accent: "#0062ce",
      dangerFill: "#d92d20",
      dangerText: "#b91c1c",
      okText: "#046c4e",
      warnBg: "#fffbeb",
      warnBorder: "#f5c542",
      warnText: "#8a4600",
    },
    badges: {
      "163": { text: "#046c4e", bg: "#e8f8f0" },
      gmail: { text: "#be123c", bg: "#fff0f3" },
      qq: { text: "#0062ce", bg: "#edf4ff" },
    },
    previewSwatches: ["#ffffff", "#f5f6f9", "#e8f1ff", "#0062ce"],
    ambientPreview: ["#d8e9ff", "#f3f7ff", "#e6f2ff"],
    ambientBounds: { lightest: "#f7faff", darkest: "#d4e6fd" },
  },
  "rose-pine-dawn": {
    id: "rose-pine-dawn",
    scheme: "light",
    nameZh: "暖纸柔光",
    nameEn: "Apple Warm Paper",
    taglineZh: "Apple Books 暖纸 · 晨曦香槟",
    taglineEn: "Apple Books warm paper · Champagne dawn",
    tokens: {
      bg: "#fffaf3",
      sidebar: "#f7f0e8",
      list: "#fcf6ee",
      surface: "#fffaf3",
      surface2: "#efe5dc",
      grouped: "#f5ede4",
      elevated: "#f7f0e8",
      hover: "#eee4da",
      selected: "#f7e7eb",
      selectedBar: "#9c3f5a",
      border: "#e2d6cc",
      borderSoft: "#eee4da",
      text: "#433d5e",
      text2: "#585272",
      text3: "#635d7a",
      primary: "#9c3f5a",
      primaryFg: "#fffaf3",
      primaryHover: "#86334c",
      accent: "#9c3f5a",
      dangerFill: "#c8324a",
      dangerText: "#a3243b",
      okText: "#23645b",
      warnBg: "#fdf5e6",
      warnBorder: "#df9228",
      warnText: "#854d0e",
    },
    badges: {
      "163": { text: "#225c73", bg: "#e7f1f4" },
      gmail: { text: "#9c3e58", bg: "#f8e8ec" },
      qq: { text: "#2e6773", bg: "#e8f3f5" },
    },
    previewSwatches: ["#fffaf3", "#f7f0e8", "#f7e7eb", "#9c3f5a"],
    ambientPreview: ["#fbe1d0", "#fcf4eb", "#f7dce2"],
    ambientBounds: { lightest: "#fff9f2", darkest: "#f4dfd2" },
  },
  "arc-frost": {
    id: "arc-frost",
    scheme: "light",
    nameZh: "冰川晨雾",
    nameEn: "Apple Glacier",
    taglineZh: "macOS 冰川银白 · 极光冷雾",
    taglineEn: "macOS glacial silver · Arctic mist",
    tokens: {
      bg: "#ffffff",
      sidebar: "#eef2f7",
      list: "#f6f8fb",
      surface: "#ffffff",
      surface2: "#e5ebf3",
      grouped: "#eef2f8",
      elevated: "#f1f5fa",
      hover: "#e4eaf2",
      selected: "#e5effa",
      selectedBar: "#355b88",
      border: "#d4dce8",
      borderSoft: "#e7edf5",
      text: "#222833",
      text2: "#424c60",
      text3: "#556076",
      primary: "#2c3442",
      primaryFg: "#ffffff",
      primaryHover: "#3a4456",
      accent: "#355b88",
      dangerFill: "#c93640",
      dangerText: "#a52d38",
      okText: "#216b46",
      warnBg: "#fef8e7",
      warnBorder: "#e0ba68",
      warnText: "#805c12",
    },
    badges: {
      "163": { text: "#216b46", bg: "#e8f5ee" },
      gmail: { text: "#a53540", bg: "#f9ecef" },
      qq: { text: "#355b88", bg: "#e8f0f8" },
    },
    previewSwatches: ["#ffffff", "#eef2f7", "#e5effa", "#355b88"],
    ambientPreview: ["#d7e8f9", "#eff6fc", "#daf0f5"],
    ambientBounds: { lightest: "#f4f8fc", darkest: "#d3e3f4" },
  },
  "apple-mint": {
    id: "apple-mint",
    scheme: "light",
    nameZh: "青提薄荷",
    nameEn: "Apple Mint Mist",
    taglineZh: "iOS 26 清新薄荷 · 翡翠青雾",
    taglineEn: "iOS 26 fresh mint · Jade mist",
    tokens: {
      bg: "#ffffff",
      sidebar: "#edf7f2",
      list: "#f6fcf9",
      surface: "#ffffff",
      surface2: "#e4f1eb",
      grouped: "#ecf6f1",
      elevated: "#f0f9f5",
      hover: "#e2efe9",
      selected: "#dff3ea",
      selectedBar: "#046c56",
      border: "#c8dfd5",
      borderSoft: "#e1efe9",
      text: "#132a24",
      text2: "#325048",
      text3: "#45625a",
      primary: "#046c56",
      primaryFg: "#ffffff",
      primaryHover: "#035846",
      accent: "#046c56",
      dangerFill: "#cc2f3b",
      dangerText: "#a82430",
      okText: "#046c56",
      warnBg: "#fef8e6",
      warnBorder: "#dfa534",
      warnText: "#82530d",
    },
    badges: {
      "163": { text: "#046c56", bg: "#e4f7f0" },
      gmail: { text: "#b32645", bg: "#fcecef" },
      qq: { text: "#0b5fb8", bg: "#e9f3ff" },
    },
    previewSwatches: ["#ffffff", "#edf7f2", "#dff3ea", "#046c56"],
    ambientPreview: ["#cdf2e3", "#eefbf6", "#d2eff4"],
    ambientBounds: { lightest: "#f3fbf8", darkest: "#cdece0" },
  },
  "graphite-dark": {
    id: "graphite-dark",
    scheme: "dark",
    nameZh: "石墨深空",
    nameEn: "Apple Space Gray",
    taglineZh: "macOS 深空炭黑 · 深海星云",
    taglineEn: "macOS Space Gray · Deep sea nebula",
    tokens: {
      bg: "#111317",
      sidebar: "#15181e",
      list: "#13161c",
      surface: "#181c24",
      surface2: "#202530",
      grouped: "#0e1014",
      elevated: "#1c212b",
      hover: "#222834",
      selected: "#192945",
      selectedBar: "#52a9ff",
      border: "#2a3140",
      borderSoft: "#1f2531",
      text: "#f1f5f9",
      text2: "#b7c2d4",
      text3: "#96a5ba",
      primary: "#0974df",
      primaryFg: "#ffffff",
      primaryHover: "#0763bf",
      accent: "#52a9ff",
      dangerFill: "#d83b31",
      dangerText: "#fda4af",
      okText: "#6ee7b7",
      warnBg: "#2a2110",
      warnBorder: "#5a4316",
      warnText: "#fcd34d",
    },
    badges: {
      "163": { text: "#34d399", bg: "#113026" },
      gmail: { text: "#fb7185", bg: "#3b1520" },
      qq: { text: "#52a9ff", bg: "#162a49" },
    },
    previewSwatches: ["#111317", "#15181e", "#192945", "#52a9ff"],
    ambientPreview: ["#112645", "#131822", "#102838"],
    ambientBounds: { lightest: "#1c2e4a", darkest: "#090d14" },
  },
  "tokyo-night": {
    id: "tokyo-night",
    scheme: "dark",
    nameZh: "午夜靛蓝",
    nameEn: "Apple Midnight",
    taglineZh: "macOS 午夜蓝黑 · 幽蓝极光",
    taglineEn: "macOS Midnight · Aurora indigo",
    tokens: {
      bg: "#161824",
      sidebar: "#131520",
      list: "#151722",
      surface: "#1f2335",
      surface2: "#282d42",
      grouped: "#10121c",
      elevated: "#21263a",
      hover: "#252a3f",
      selected: "#223154",
      selectedBar: "#7aa2f7",
      border: "#2e354c",
      borderSoft: "#22273a",
      text: "#c8d3f5",
      text2: "#acb8e0",
      text3: "#97a5cf",
      primary: "#7aa2f7",
      primaryFg: "#11131e",
      primaryHover: "#91b4fa",
      accent: "#7aa2f7",
      dangerFill: "#d63b52",
      dangerText: "#ff99ab",
      okText: "#73daca",
      warnBg: "#2d2619",
      warnBorder: "#63512c",
      warnText: "#e0af68",
    },
    badges: {
      "163": { text: "#73daca", bg: "#17302e" },
      gmail: { text: "#f7768e", bg: "#381c27" },
      qq: { text: "#7aa2f7", bg: "#1b2847" },
    },
    previewSwatches: ["#161824", "#1f2335", "#223154", "#7aa2f7"],
    ambientPreview: ["#1b3263", "#161a2e", "#11394f"],
    ambientBounds: { lightest: "#213561", darkest: "#0b0f1e" },
  },
};

export const THEME_LIST: ThemeDefinition[] = THEME_IDS.map((id) => THEMES[id]);
export const LIGHT_THEMES: ThemeDefinition[] = THEME_LIST.filter((t) => t.scheme === "light");
export const DARK_THEMES: ThemeDefinition[] = THEME_LIST.filter((t) => t.scheme === "dark");

const THEME_ID_SET = new Set<string>(THEME_IDS);
const LEGACY_THEME_MAP = new Map<string, ThemeId>([
  ["light", "paper-light"],
  ["dark", "graphite-dark"],
  ["catppuccin-latte", "apple-mint"],
  ["catppuccin-mocha", "tokyo-night"],
  ["everforest-dark", "graphite-dark"],
]);
const LOCALE_SET = new Set<string>(LOCALES);
const DENSITY_SET = new Set<string>(DENSITIES);
const DEFAULT_VIEW_SET = new Set<string>(DEFAULT_EMAIL_VIEWS);

export const LEGACY_THEME_MIGRATIONS: Readonly<Record<string, ThemeId>> = Object.freeze({
  light: "paper-light",
  dark: "graphite-dark",
  "catppuccin-latte": "apple-mint",
  "catppuccin-mocha": "tokyo-night",
  "everforest-dark": "graphite-dark",
});

export function isValidThemeId(value: unknown): value is ThemeId {
  return typeof value === "string" && THEME_ID_SET.has(value);
}

/**
 * Strictly validates against the 6 fixed Apple theme IDs; any invalid, legacy,
 * or untrusted value safely falls back to "paper-light". Never returns unvalidated input.
 */
export function resolveStrictThemeId(value: unknown): ThemeId {
  if (typeof value !== "string") return DEFAULT_THEME_ID;
  const trimmed = value.trim();
  return THEME_ID_SET.has(trimmed) ? (trimmed as ThemeId) : DEFAULT_THEME_ID;
}

/**
 * Resolves stored or query theme IDs with strict allowlist + seamless legacy migration:
 *   "light"            -> "paper-light"
 *   "dark"             -> "graphite-dark"
 *   "catppuccin-latte" -> "apple-mint"
 *   "catppuccin-mocha" -> "tokyo-night"
 *   "everforest-dark"  -> "graphite-dark"
 * Any invalid, prototype-key, or untrusted value safely falls back to "paper-light".
 */
export function migrateLegacyThemeId(value: unknown): ThemeId {
  if (typeof value !== "string") return DEFAULT_THEME_ID;
  const trimmed = value.trim();
  if (THEME_ID_SET.has(trimmed)) return trimmed as ThemeId;
  const migrated = LEGACY_THEME_MAP.get(trimmed);
  return migrated ?? DEFAULT_THEME_ID;
}

export function getThemeDefinition(id: unknown): ThemeDefinition {
  return THEMES[resolveStrictThemeId(id)];
}

export function resolveLocale(value: unknown): Locale {
  if (typeof value !== "string") return DEFAULT_LOCALE;
  const trimmed = value.trim();
  return LOCALE_SET.has(trimmed) ? (trimmed as Locale) : DEFAULT_LOCALE;
}

export function resolveDensity(value: unknown): Density {
  if (typeof value !== "string") return DEFAULT_DENSITY;
  const trimmed = value.trim();
  return DENSITY_SET.has(trimmed) ? (trimmed as Density) : DEFAULT_DENSITY;
}

export function resolveDefaultView(value: unknown): DefaultEmailView {
  if (typeof value !== "string") return "html";
  const trimmed = value.trim();
  return DEFAULT_VIEW_SET.has(trimmed) ? (trimmed as DefaultEmailView) : "html";
}

export function resolveShortcutsEnabled(value: unknown): boolean {
  if (value === false || value === "false" || value === "0") return false;
  return true;
}

let inMemoryGlassStyleFallback: GlassStyle = DEFAULT_GLASS_STYLE;

export function resetGlassStyleFallbackForTest(): void {
  inMemoryGlassStyleFallback = DEFAULT_GLASS_STYLE;
}

export function readGlassStyle(): GlassStyle {
  if (typeof window === "undefined") return DEFAULT_GLASS_STYLE;
  try {
    const raw = window.localStorage.getItem(GLASS_STYLE_STORAGE_KEY);
    if (raw === null) return inMemoryGlassStyleFallback;
    const parsed = parseGlassStyle(raw);
    inMemoryGlassStyleFallback = parsed;
    return parsed;
  } catch {
    return inMemoryGlassStyleFallback;
  }
}

export function applyGlassStyleToDocument(style: GlassStyle): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.glass = parseGlassStyle(style);
}

export interface PreferenceWriteOptions {
  /** When false, updates DOM and in-memory state without writing to localStorage. Defaults to true. */
  persist?: boolean;
  /** When true together with persist: false, removes the key from localStorage on rollback. */
  clearStorage?: boolean;
}

export function setMaildockGlassStyle(
  next: GlassStyle,
  options?: PreferenceWriteOptions
): GlassStyle {
  const safe = parseGlassStyle(next);
  const persist = options?.persist ?? true;
  inMemoryGlassStyleFallback = safe;
  if (typeof window !== "undefined") {
    try {
      if (persist) {
        window.localStorage.setItem(GLASS_STYLE_STORAGE_KEY, safe);
      } else if (options?.clearStorage) {
        window.localStorage.removeItem(GLASS_STYLE_STORAGE_KEY);
      }
    } catch {
      // Ignore storage quota or strict privacy errors; keep in-memory fallback
    }
    applyGlassStyleToDocument(safe);
    window.dispatchEvent(new Event(GLASS_STYLE_CHANGE_EVENT));
  } else {
    applyGlassStyleToDocument(safe);
  }
  return safe;
}

export function subscribeGlassStyle(callback: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const onStorage = (e: StorageEvent) => {
    if (!e.key || e.key === GLASS_STYLE_STORAGE_KEY) callback();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(GLASS_STYLE_CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(GLASS_STYLE_CHANGE_EVENT, callback);
  };
}

let inMemoryAmbientBackdropFallback: AmbientBackdropId = DEFAULT_AMBIENT_BACKDROP;

export function resetAmbientBackdropFallbackForTest(): void {
  inMemoryAmbientBackdropFallback = DEFAULT_AMBIENT_BACKDROP;
}

export function readAmbientBackdrop(): AmbientBackdropId {
  if (typeof window === "undefined") return DEFAULT_AMBIENT_BACKDROP;
  try {
    const raw = window.localStorage.getItem(AMBIENT_BACKDROP_STORAGE_KEY);
    if (raw === null) return inMemoryAmbientBackdropFallback;
    const parsed = parseAmbientBackdrop(raw);
    inMemoryAmbientBackdropFallback = parsed;
    return parsed;
  } catch {
    return inMemoryAmbientBackdropFallback;
  }
}

export function applyAmbientBackdrop(backdrop: AmbientBackdropId): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.backdrop = parseAmbientBackdrop(backdrop);
}

export function setMaildockAmbientBackdrop(
  next: AmbientBackdropId,
  options?: PreferenceWriteOptions
): AmbientBackdropId {
  const safe = parseAmbientBackdrop(next);
  const persist = options?.persist ?? true;
  inMemoryAmbientBackdropFallback = safe;
  if (typeof window !== "undefined") {
    try {
      if (persist) {
        window.localStorage.setItem(AMBIENT_BACKDROP_STORAGE_KEY, safe);
      } else if (options?.clearStorage) {
        window.localStorage.removeItem(AMBIENT_BACKDROP_STORAGE_KEY);
      }
    } catch {
      // Ignore storage quota or strict privacy errors; keep in-memory fallback
    }
    applyAmbientBackdrop(safe);
    window.dispatchEvent(new Event(AMBIENT_BACKDROP_CHANGE_EVENT));
  } else {
    applyAmbientBackdrop(safe);
  }
  return safe;
}

export function subscribeAmbientBackdrop(callback: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const onStorage = (e: StorageEvent) => {
    if (!e.key || e.key === AMBIENT_BACKDROP_STORAGE_KEY) callback();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(AMBIENT_BACKDROP_CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(AMBIENT_BACKDROP_CHANGE_EVENT, callback);
  };
}

/**
 * Static, CSP-safe early initialization script executed before hydration in RootLayout.
 * Strictly allowlists the 6 Apple themes, seamlessly migrates legacy theme IDs
 * (light, dark, catppuccin-latte, catppuccin-mocha, everforest-dark), and applies
 * theme, scheme, locale, density, glass style (solid/liquid/mica/crystal), and
 * ambient backdrop (aurora/sky/prism/nebula) to <html> before first paint.
 */
export const THEME_EARLY_INIT_SCRIPT = `(function(){try{var v={"paper-light":"light","rose-pine-dawn":"light","arc-frost":"light","apple-mint":"light","graphite-dark":"dark","tokyo-night":"dark"},m={"light":"paper-light","dark":"graphite-dark","catppuccin-latte":"apple-mint","catppuccin-mocha":"tokyo-night","everforest-dark":"graphite-dark"},r=localStorage.getItem("maildock_theme"),c=Object.prototype.hasOwnProperty.call(m,r)?m[r]:r,t=Object.prototype.hasOwnProperty.call(v,c)?c:"paper-light",s=Object.prototype.hasOwnProperty.call(v,t)?v[t]:"light",e=document.documentElement;e.dataset.theme=t;e.dataset.scheme=s;e.style.colorScheme=s;e.classList.toggle("dark",s==="dark");var l=localStorage.getItem("maildock_locale");e.lang=(l==="en"||l==="zh-CN")?l:"zh-CN";var d=localStorage.getItem("maildock_density");e.dataset.density=(d==="compact"||d==="comfortable"||d==="relaxed")?d:"comfortable";var g=localStorage.getItem("maildock.glass");e.dataset.glass=(g==="solid"||g==="liquid"||g==="mica"||g==="crystal")?g:"liquid";var p=localStorage.getItem("maildock.backdrop");e.dataset.backdrop=(p==="aurora"||p==="sky"||p==="prism"||p==="nebula")?p:"aurora";if(Object.prototype.hasOwnProperty.call(m,r)){try{localStorage.setItem("maildock_theme",t)}catch(b){}}}catch(a){}})();`;
