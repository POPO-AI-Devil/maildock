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
  "mono-light",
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
    previewLight: ["#92c6ff", "#c6dcff", "#9ae0fc"],
    previewDark: ["#1c66c6", "#127e98", "#4e3cae"],
  },
  {
    id: "sky",
    labelZh: "清晨晴空",
    labelEn: "Morning Sky",
    descZh: "浅色天蓝蜜桃晨曦 · 深色暮光晴空暖霞",
    descEn: "Sky blue & peach sunrise in light · twilight glow in dark",
    previewLight: ["#92caff", "#f5f9ff", "#ffd6ac"],
    previewDark: ["#2270d0", "#0e1a32", "#b05634"],
  },
  {
    id: "prism",
    labelZh: "液态虹彩",
    labelEn: "Liquid Prism",
    descZh: "浅色青紫玫棱镜柔光 · 深色深海极光紫红",
    descEn: "Cyan, violet & rose prism glow · deep marine aurora in dark",
    previewLight: ["#98deff", "#d0bcff", "#ffbed8"],
    previewDark: ["#1686b0", "#8038c6", "#b23476"],
  },
  {
    id: "nebula",
    labelZh: "深空星云",
    labelEn: "Deep Nebula",
    descZh: "浅色星云紫雾 · 深色高能量宇宙靛青星云",
    descEn: "Violet starlight mist in light · cosmic indigo nebula in dark",
    previewLight: ["#acbeff", "#cab8ff", "#9cdcff"],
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
  "mono-light": {
    id: "mono-light",
    scheme: "light",
    nameZh: "经典黑白",
    nameEn: "Classic Mono",
    taglineZh: "苹果极简石墨 · 水晶银雾零色偏",
    taglineEn: "Apple Pro graphite · Achromatic silver mist",
    tokens: {
      bg: "#ffffff",
      sidebar: "#f6f6f6",
      list: "#fcfcfc",
      surface: "#ffffff",
      surface2: "#efefef",
      grouped: "#f4f4f5",
      elevated: "#f8f8f8",
      hover: "#ececed",
      selected: "#eaeaec",
      selectedBar: "#18181b",
      border: "#dfdfdf",
      borderSoft: "#ededee",
      text: "#111113",
      text2: "#46464c",
      text3: "#5d5d65",
      primary: "#18181b",
      primaryFg: "#ffffff",
      primaryHover: "#2c2c31",
      accent: "#18181b",
      dangerFill: "#d92d20",
      dangerText: "#b91c1c",
      okText: "#046c4e",
      warnBg: "#fffbeb",
      warnBorder: "#f5c542",
      warnText: "#8a4600",
    },
    badges: {
      "163": { text: "#0f624a", bg: "#eef7f3" },
      gmail: { text: "#a61d3e", bg: "#fcf1f3" },
      qq: { text: "#1d4f8a", bg: "#f0f4fa" },
    },
    previewSwatches: ["#ffffff", "#f6f6f6", "#eaeaec", "#18181b"],
    ambientPreview: ["#e5e5e5", "#f7f7f7", "#e2e2e2"],
    ambientBounds: { lightest: "#fafafa", darkest: "#dcdcdc" },
  },
  "paper-light": {
    id: "paper-light",
    scheme: "light",
    nameZh: "晴空浅白",
    nameEn: "Apple Cloud",
    taglineZh: "纯净苹果白 · 天蓝珍珠柔光",
    taglineEn: "Pure Apple white · Sky pearl ambient",
    tokens: {
      bg: "#ffffff",
      sidebar: "#f6f8fb",
      list: "#fcfdfe",
      surface: "#ffffff",
      surface2: "#eff2f7",
      grouped: "#f4f6fa",
      elevated: "#f7f9fc",
      hover: "#edf1f7",
      selected: "#ebf3ff",
      selectedBar: "#0062cc",
      border: "#dfe4ee",
      borderSoft: "#eef1f7",
      text: "#18181b",
      text2: "#484a54",
      text3: "#5e616c",
      primary: "#006be0",
      primaryFg: "#ffffff",
      primaryHover: "#0058bd",
      accent: "#0062cc",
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
      qq: { text: "#0062cc", bg: "#edf4ff" },
    },
    previewSwatches: ["#ffffff", "#f6f8fb", "#ebf3ff", "#0062cc"],
    ambientPreview: ["#d8e9ff", "#f5f9ff", "#dff0ff"],
    ambientBounds: { lightest: "#f8fbff", darkest: "#d6e8ff" },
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
      sidebar: "#f3f6fa",
      list: "#f9fbfd",
      surface: "#ffffff",
      surface2: "#ebf0f6",
      grouped: "#f2f5f9",
      elevated: "#f5f8fc",
      hover: "#eaeff6",
      selected: "#eaf3fc",
      selectedBar: "#2864a8",
      border: "#dae2ec",
      borderSoft: "#ebf0f6",
      text: "#1e2430",
      text2: "#444e61",
      text3: "#596478",
      primary: "#2561a3",
      primaryFg: "#ffffff",
      primaryHover: "#1e528c",
      accent: "#2864a8",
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
      qq: { text: "#2864a8", bg: "#e8f0f8" },
    },
    previewSwatches: ["#ffffff", "#f3f6fa", "#eaf3fc", "#2864a8"],
    ambientPreview: ["#dcecfb", "#f4f9fd", "#ddf2f7"],
    ambientBounds: { lightest: "#f6fafd", darkest: "#daeafa" },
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
      sidebar: "#f3faf7",
      list: "#fafefd",
      surface: "#ffffff",
      surface2: "#eaf4f0",
      grouped: "#f1f8f5",
      elevated: "#f5fbf8",
      hover: "#e9f4ef",
      selected: "#e7f6ef",
      selectedBar: "#0a765b",
      border: "#d5e6df",
      borderSoft: "#e7f2ed",
      text: "#16221f",
      text2: "#41524d",
      text3: "#566661",
      primary: "#0a785c",
      primaryFg: "#ffffff",
      primaryHover: "#08664e",
      accent: "#0a765b",
      dangerFill: "#cc2f3b",
      dangerText: "#a82430",
      okText: "#0a765b",
      warnBg: "#fef8e6",
      warnBorder: "#dfa534",
      warnText: "#82530d",
    },
    badges: {
      "163": { text: "#0a765b", bg: "#e4f7f0" },
      gmail: { text: "#b32645", bg: "#fcecef" },
      qq: { text: "#0b5fb8", bg: "#e9f3ff" },
    },
    previewSwatches: ["#ffffff", "#f3faf7", "#e7f6ef", "#0a765b"],
    ambientPreview: ["#daf5e9", "#f6fdf9", "#ddf3f7"],
    ambientBounds: { lightest: "#f7fdfb", darkest: "#d8f4e8" },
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
 * Strictly validates against the 7 fixed Apple theme IDs; any invalid, legacy,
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
 * Strictly allowlists the 7 Apple themes (5 light + 2 dark, including mono-light),
 * seamlessly migrates legacy theme IDs (light, dark, catppuccin-latte, catppuccin-mocha,
 * everforest-dark), and applies theme, scheme, locale, density, glass style
 * (solid/liquid/mica/crystal), and ambient backdrop (aurora/sky/prism/nebula) to <html>
 * before first paint.
 */
export const THEME_EARLY_INIT_SCRIPT = `(function(){try{var v={"mono-light":"light","paper-light":"light","rose-pine-dawn":"light","arc-frost":"light","apple-mint":"light","graphite-dark":"dark","tokyo-night":"dark"},m={"light":"paper-light","dark":"graphite-dark","catppuccin-latte":"apple-mint","catppuccin-mocha":"tokyo-night","everforest-dark":"graphite-dark"},r=localStorage.getItem("maildock_theme"),c=Object.prototype.hasOwnProperty.call(m,r)?m[r]:r,t=Object.prototype.hasOwnProperty.call(v,c)?c:"paper-light",s=Object.prototype.hasOwnProperty.call(v,t)?v[t]:"light",e=document.documentElement;e.dataset.theme=t;e.dataset.scheme=s;e.style.colorScheme=s;e.classList.toggle("dark",s==="dark");var l=localStorage.getItem("maildock_locale");e.lang=(l==="en"||l==="zh-CN")?l:"zh-CN";var d=localStorage.getItem("maildock_density");e.dataset.density=(d==="compact"||d==="comfortable"||d==="relaxed")?d:"comfortable";var g=localStorage.getItem("maildock.glass");e.dataset.glass=(g==="solid"||g==="liquid"||g==="mica"||g==="crystal")?g:"liquid";var p=localStorage.getItem("maildock.backdrop");e.dataset.backdrop=(p==="aurora"||p==="sky"||p==="prism"||p==="nebula")?p:"aurora";if(Object.prototype.hasOwnProperty.call(m,r)){try{localStorage.setItem("maildock_theme",t)}catch(b){}}}catch(a){}})();`;
