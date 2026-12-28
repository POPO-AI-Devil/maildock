export const THEME_IDS = [
  "paper-light",
  "rose-pine-dawn",
  "catppuccin-latte",
  "arc-frost",
  "graphite-dark",
  "catppuccin-mocha",
  "tokyo-night",
  "everforest-dark",
] as const;

export type ThemeId = (typeof THEME_IDS)[number];
export type ThemeScheme = "light" | "dark";

export const DEFAULT_THEME_ID: ThemeId = "paper-light";
export const DEFAULT_DARK_THEME_ID: ThemeId = "graphite-dark";
export const THEME_STORAGE_KEY = "maildock_theme";
export const LAST_LIGHT_THEME_STORAGE_KEY = "maildock_last_light_theme";
export const LAST_DARK_THEME_STORAGE_KEY = "maildock_last_dark_theme";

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
}

export const THEMES: Record<ThemeId, ThemeDefinition> = {
  "paper-light": {
    id: "paper-light",
    scheme: "light",
    nameZh: "极简纸感",
    nameEn: "Paper Light",
    taglineZh: "纯净纸张 · 默认浅色",
    taglineEn: "Crisp neutral paper",
    tokens: {
      bg: "#ffffff",
      sidebar: "#f5f5f7",
      list: "#fbfbfd",
      surface: "#ffffff",
      surface2: "#eeeef2",
      grouped: "#f2f2f7",
      elevated: "#f5f5f7",
      hover: "#ebebef",
      selected: "#eaf2ff",
      selectedBar: "#0062ce",
      border: "#dcdce0",
      borderSoft: "#ececf0",
      text: "#18181b",
      text2: "#4a4a52",
      text3: "#63636c",
      primary: "#18181b",
      primaryFg: "#ffffff",
      primaryHover: "#2c2c31",
      accent: "#0062ce",
      dangerFill: "#de332a",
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
    previewSwatches: ["#ffffff", "#f5f5f7", "#eaf2ff", "#0062ce"],
  },
  "rose-pine-dawn": {
    id: "rose-pine-dawn",
    scheme: "light",
    nameZh: "晨雾玫瑰纸",
    nameEn: "Rosé Pine Dawn",
    taglineZh: "暖杏纸韵 · 温润护眼",
    taglineEn: "Warm dawn paper",
    tokens: {
      bg: "#fffaf3",
      sidebar: "#f7f0e8",
      list: "#fcf6ee",
      surface: "#fffaf3",
      surface2: "#efe5dc",
      grouped: "#f5ede4",
      elevated: "#f7f0e8",
      hover: "#efe5dc",
      selected: "#f7e7eb",
      selectedBar: "#9e445e",
      border: "#e2d6cc",
      borderSoft: "#eee4da",
      text: "#494468",
      text2: "#5d5879",
      text3: "#68627e",
      primary: "#9e445e",
      primaryFg: "#fffaf3",
      primaryHover: "#8a3850",
      accent: "#9e445e",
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
    previewSwatches: ["#fffaf3", "#f7f0e8", "#f7e7eb", "#9e445e"],
  },
  "catppuccin-latte": {
    id: "catppuccin-latte",
    scheme: "light",
    nameZh: "拿铁粉彩",
    nameEn: "Catppuccin Latte",
    taglineZh: "柔和薰衣草 · 清爽粉彩",
    taglineEn: "Soft pastel lavender",
    tokens: {
      bg: "#f8f9fc",
      sidebar: "#eef0f5",
      list: "#f4f6fa",
      surface: "#ffffff",
      surface2: "#e6e9ef",
      grouped: "#eff1f5",
      elevated: "#eff1f5",
      hover: "#e6e9ef",
      selected: "#e8ecff",
      selectedBar: "#314ef5",
      border: "#d5dae4",
      borderSoft: "#e6e9ef",
      text: "#3f425c",
      text2: "#555873",
      text3: "#60647c",
      primary: "#314ef5",
      primaryFg: "#ffffff",
      primaryHover: "#233dd9",
      accent: "#314ef5",
      dangerFill: "#cf263e",
      dangerText: "#b51735",
      okText: "#2d751f",
      warnBg: "#fef7e8",
      warnBorder: "#df8e1d",
      warnText: "#8f5408",
    },
    badges: {
      "163": { text: "#2d751f", bg: "#eaf6e7" },
      gmail: { text: "#bd1338", bg: "#fce9ed" },
      qq: { text: "#1a56db", bg: "#e9f0fe" },
    },
    previewSwatches: ["#f8f9fc", "#eef0f5", "#e8ecff", "#314ef5"],
  },
  "arc-frost": {
    id: "arc-frost",
    scheme: "light",
    nameZh: "北欧冰雾白",
    nameEn: "Arc Frost",
    taglineZh: "极简冰蓝 · 商务通透",
    taglineEn: "Nordic crisp frost",
    tokens: {
      bg: "#ffffff",
      sidebar: "#eceff4",
      list: "#f5f7fa",
      surface: "#ffffff",
      surface2: "#e5e9f0",
      grouped: "#eef1f6",
      elevated: "#eceff4",
      hover: "#e5e9f0",
      selected: "#e5eff9",
      selectedBar: "#3e5f87",
      border: "#d5dce8",
      borderSoft: "#e9edf4",
      text: "#262c36",
      text2: "#454f63",
      text3: "#59647a",
      primary: "#2e3440",
      primaryFg: "#ffffff",
      primaryHover: "#3b4252",
      accent: "#3e5f87",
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
      qq: { text: "#395e87", bg: "#e8f0f8" },
    },
    previewSwatches: ["#ffffff", "#eceff4", "#e5eff9", "#3e5f87"],
  },
  "graphite-dark": {
    id: "graphite-dark",
    scheme: "dark",
    nameZh: "护眼石墨",
    nameEn: "Graphite Dark",
    taglineZh: "Linear 质感 · 经典暗黑",
    taglineEn: "Balanced studio graphite",
    tokens: {
      bg: "#111317",
      sidebar: "#15181e",
      list: "#13161b",
      surface: "#181c24",
      surface2: "#202530",
      grouped: "#0e1014",
      elevated: "#1c212b",
      hover: "#222834",
      selected: "#192844",
      selectedBar: "#60a5fa",
      border: "#2a3140",
      borderSoft: "#1f2531",
      text: "#f1f5f9",
      text2: "#b4bfd1",
      text3: "#94a3b8",
      primary: "#f8fafc",
      primaryFg: "#0f172a",
      primaryHover: "#e2e8f0",
      accent: "#60a5fa",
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
      qq: { text: "#60a5fa", bg: "#172a4a" },
    },
    previewSwatches: ["#111317", "#15181e", "#192844", "#60a5fa"],
  },
  "catppuccin-mocha": {
    id: "catppuccin-mocha",
    scheme: "dark",
    nameZh: "摩卡丝绒",
    nameEn: "Catppuccin Mocha",
    taglineZh: "紫调丝绒 · 柔润暗色",
    taglineEn: "Velvet dark mauve",
    tokens: {
      bg: "#1e1e2e",
      sidebar: "#181825",
      list: "#1b1b29",
      surface: "#242437",
      surface2: "#313244",
      grouped: "#161622",
      elevated: "#26263b",
      hover: "#2b2b3f",
      selected: "#312c4b",
      selectedBar: "#cba6f7",
      border: "#36384d",
      borderSoft: "#28283c",
      text: "#cdd6f4",
      text2: "#b2bad6",
      text3: "#9ca3be",
      primary: "#cba6f7",
      primaryFg: "#11111b",
      primaryHover: "#d8b9fb",
      accent: "#cba6f7",
      dangerFill: "#d23850",
      dangerText: "#f7a8be",
      okText: "#a6e3a1",
      warnBg: "#332c22",
      warnBorder: "#6e5c3a",
      warnText: "#f9e2af",
    },
    badges: {
      "163": { text: "#a6e3a1", bg: "#1f3327" },
      gmail: { text: "#f38ba8", bg: "#3a202c" },
      qq: { text: "#89b4fa", bg: "#1f2b45" },
    },
    previewSwatches: ["#1e1e2e", "#181825", "#312c4b", "#cba6f7"],
  },
  "tokyo-night": {
    id: "tokyo-night",
    scheme: "dark",
    nameZh: "东京午夜",
    nameEn: "Tokyo Night",
    taglineZh: "极客深蓝 · 霓虹夜色",
    taglineEn: "Deep midnight indigo",
    tokens: {
      bg: "#1a1b26",
      sidebar: "#16161e",
      list: "#181923",
      surface: "#1f2335",
      surface2: "#292e42",
      grouped: "#13141c",
      elevated: "#22263a",
      hover: "#24283b",
      selected: "#243052",
      selectedBar: "#7aa2f7",
      border: "#2e344a",
      borderSoft: "#222638",
      text: "#c0caf5",
      text2: "#a8b4de",
      text3: "#95a2cd",
      primary: "#7aa2f7",
      primaryFg: "#15161e",
      primaryHover: "#93b4fa",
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
    previewSwatches: ["#1a1b26", "#16161e", "#243052", "#7aa2f7"],
  },
  "everforest-dark": {
    id: "everforest-dark",
    scheme: "dark",
    nameZh: "迷雾森林",
    nameEn: "Everforest Dark",
    taglineZh: "低蓝光绿 · 零疲劳暗色",
    taglineEn: "Calm low-blue-light moss",
    tokens: {
      bg: "#272e33",
      sidebar: "#232a2e",
      list: "#252c30",
      surface: "#2e383c",
      surface2: "#374145",
      grouped: "#1f2529",
      elevated: "#2f393d",
      hover: "#333d42",
      selected: "#344439",
      selectedBar: "#a7c080",
      border: "#414e47",
      borderSoft: "#333e3a",
      text: "#ded2b8",
      text2: "#bec8be",
      text3: "#a7b3a8",
      primary: "#a7c080",
      primaryFg: "#232a2e",
      primaryHover: "#b6ce91",
      accent: "#a7c080",
      dangerFill: "#c84649",
      dangerText: "#f2a2a4",
      okText: "#b8d094",
      warnBg: "#3b3526",
      warnBorder: "#6f5f3b",
      warnText: "#dbbc7f",
    },
    badges: {
      "163": { text: "#b5cc90", bg: "#2d3b2c" },
      gmail: { text: "#ee9395", bg: "#40282a" },
      qq: { text: "#8ac7bf", bg: "#243938" },
    },
    previewSwatches: ["#272e33", "#232a2e", "#344439", "#a7c080"],
  },
};

export const THEME_LIST: ThemeDefinition[] = THEME_IDS.map((id) => THEMES[id]);
export const LIGHT_THEMES: ThemeDefinition[] = THEME_LIST.filter((t) => t.scheme === "light");
export const DARK_THEMES: ThemeDefinition[] = THEME_LIST.filter((t) => t.scheme === "dark");

const THEME_ID_SET = new Set<string>(THEME_IDS);
const LOCALE_SET = new Set<string>(LOCALES);
const DENSITY_SET = new Set<string>(DENSITIES);
const DEFAULT_VIEW_SET = new Set<string>(DEFAULT_EMAIL_VIEWS);

export function isValidThemeId(value: unknown): value is ThemeId {
  return typeof value === "string" && THEME_ID_SET.has(value);
}

/**
 * Strictly validates against the 8 fixed theme IDs; any invalid or untrusted value
 * safely falls back to "paper-light". Never returns unvalidated input.
 */
export function resolveStrictThemeId(value: unknown): ThemeId {
  if (typeof value !== "string") return DEFAULT_THEME_ID;
  const trimmed = value.trim();
  return THEME_ID_SET.has(trimmed) ? (trimmed as ThemeId) : DEFAULT_THEME_ID;
}

/**
 * Resolves stored theme IDs with seamless legacy migration ("light" -> "paper-light",
 * "dark" -> "graphite-dark"). Invalid values fall back to "paper-light".
 */
export function migrateLegacyThemeId(value: unknown): ThemeId {
  if (typeof value !== "string") return DEFAULT_THEME_ID;
  const trimmed = value.trim();
  if (trimmed === "light") return "paper-light";
  if (trimmed === "dark") return "graphite-dark";
  return resolveStrictThemeId(trimmed);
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

/**
 * Static, CSP-safe early initialization script executed before hydration in RootLayout
 * to eliminate light/dark/theme FOUC and seamlessly migrate legacy "light"/"dark" values.
 */
export const THEME_EARLY_INIT_SCRIPT = `(function(){try{var v={"paper-light":"light","rose-pine-dawn":"light","catppuccin-latte":"light","arc-frost":"light","graphite-dark":"dark","catppuccin-mocha":"dark","tokyo-night":"dark","everforest-dark":"dark"},r=localStorage.getItem("maildock_theme"),c=r==="light"?"paper-light":r==="dark"?"graphite-dark":r,t=Object.prototype.hasOwnProperty.call(v,c)?c:"paper-light",s=Object.prototype.hasOwnProperty.call(v,t)?v[t]:"light",e=document.documentElement;e.dataset.theme=t;e.dataset.scheme=s;e.style.colorScheme=s;e.classList.toggle("dark",s==="dark");if(r==="light"||r==="dark")localStorage.setItem("maildock_theme",t);var l=localStorage.getItem("maildock_locale");e.lang=(l==="en"||l==="zh-CN")?l:"zh-CN";var d=localStorage.getItem("maildock_density");e.dataset.density=(d==="compact"||d==="comfortable"||d==="relaxed")?d:"comfortable"}catch(a){}})();`;
