"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import {
  DARK_THEMES,
  DEFAULT_DARK_THEME_ID,
  DEFAULT_THEME_ID,
  LAST_DARK_THEME_STORAGE_KEY,
  LAST_LIGHT_THEME_STORAGE_KEY,
  LIGHT_THEMES,
  THEME_IDS,
  THEME_LIST,
  THEME_STORAGE_KEY,
  THEMES,
  getThemeDefinition,
  isValidThemeId,
  migrateLegacyThemeId,
  resolveStrictThemeId,
  type ProviderBadgePalette,
  type ThemeDefinition,
  type ThemeId,
  type ThemeScheme,
  type ThemeTokens,
} from "@/lib/themes";

export {
  DARK_THEMES,
  DEFAULT_DARK_THEME_ID,
  DEFAULT_THEME_ID,
  LIGHT_THEMES,
  THEME_IDS,
  THEME_LIST,
  THEME_STORAGE_KEY,
  THEMES,
  getThemeDefinition,
  isValidThemeId,
  migrateLegacyThemeId,
  resolveStrictThemeId,
  type ProviderBadgePalette,
  type ThemeDefinition,
  type ThemeId,
  type ThemeScheme,
  type ThemeTokens,
};

const THEME_CHANGE_EVENT = "maildock-theme-change";

function subscribeTheme(callback: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const onStorage = (e: StorageEvent) => {
    if (!e.key || e.key === THEME_STORAGE_KEY) callback();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(THEME_CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(THEME_CHANGE_EVENT, callback);
  };
}

function getThemeSnapshot(): ThemeId {
  if (typeof window === "undefined") return DEFAULT_THEME_ID;
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    return migrateLegacyThemeId(raw);
  } catch {
    return DEFAULT_THEME_ID;
  }
}

function getServerThemeSnapshot(): ThemeId {
  return DEFAULT_THEME_ID;
}

export function applyThemeToDocument(themeId: ThemeId): void {
  if (typeof document === "undefined") return;
  const def = THEMES[resolveStrictThemeId(themeId)];
  const root = document.documentElement;
  root.dataset.theme = def.id;
  root.dataset.scheme = def.scheme;
  root.style.colorScheme = def.scheme;
  root.classList.toggle("dark", def.scheme === "dark");
}

function readStoredSchemeTheme(scheme: ThemeScheme): ThemeId {
  const fallback = scheme === "dark" ? DEFAULT_DARK_THEME_ID : DEFAULT_THEME_ID;
  if (typeof window === "undefined") return fallback;
  try {
    const key = scheme === "dark" ? LAST_DARK_THEME_STORAGE_KEY : LAST_LIGHT_THEME_STORAGE_KEY;
    const raw = window.localStorage.getItem(key);
    const resolved = migrateLegacyThemeId(raw);
    return THEMES[resolved].scheme === scheme ? resolved : fallback;
  } catch {
    return fallback;
  }
}

export function setMaildockTheme(nextId: ThemeId): void {
  const safeId = resolveStrictThemeId(nextId);
  const def = THEMES[safeId];
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, safeId);
      const lastKey =
        def.scheme === "dark" ? LAST_DARK_THEME_STORAGE_KEY : LAST_LIGHT_THEME_STORAGE_KEY;
      window.localStorage.setItem(lastKey, safeId);
    } catch {
      // Ignore storage quota/privacy mode errors
    }
    applyThemeToDocument(safeId);
    window.dispatchEvent(new Event(THEME_CHANGE_EVENT));
  }
}

export function useMaildockTheme() {
  const themeId = useSyncExternalStore(subscribeTheme, getThemeSnapshot, getServerThemeSnapshot);
  const theme = THEMES[themeId];
  const isDark = theme.scheme === "dark";

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (raw === "light" || raw === "dark") {
        window.localStorage.setItem(THEME_STORAGE_KEY, themeId);
      }
    } catch {
      // Ignore storage access errors
    }
    applyThemeToDocument(themeId);
  }, [themeId]);

  const setTheme = useCallback((nextId: ThemeId) => {
    setMaildockTheme(nextId);
  }, []);

  const toggleDayNight = useCallback(() => {
    const targetScheme: ThemeScheme = isDark ? "light" : "dark";
    const nextId = readStoredSchemeTheme(targetScheme);
    setMaildockTheme(nextId);
  }, [isDark]);

  return {
    themeId,
    theme,
    isDark,
    setTheme,
    toggleDayNight,
    toggleTheme: toggleDayNight,
  };
}
