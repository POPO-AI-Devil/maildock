"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import {
  DEFAULT_DENSITY,
  DEFAULT_LOCALE,
  DENSITY_STORAGE_KEY,
  DEFAULT_VIEW_STORAGE_KEY,
  LOCALE_STORAGE_KEY,
  SHORTCUTS_ENABLED_STORAGE_KEY,
  resolveDefaultView,
  resolveDensity,
  resolveLocale,
  resolveShortcutsEnabled,
  type DefaultEmailView,
  type Density,
  type Locale,
} from "@/lib/themes";

const PREFS_CHANGE_EVENT = "maildock-prefs-change";

function subscribePrefs(callback: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const onStorage = (e: StorageEvent) => {
    if (
      !e.key ||
      e.key === LOCALE_STORAGE_KEY ||
      e.key === DENSITY_STORAGE_KEY ||
      e.key === DEFAULT_VIEW_STORAGE_KEY ||
      e.key === SHORTCUTS_ENABLED_STORAGE_KEY
    ) {
      callback();
    }
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(PREFS_CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(PREFS_CHANGE_EVENT, callback);
  };
}

function readStorage(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage errors
  }
  window.dispatchEvent(new Event(PREFS_CHANGE_EVENT));
}

function getLocaleSnapshot(): Locale {
  return resolveLocale(readStorage(LOCALE_STORAGE_KEY));
}

function getServerLocaleSnapshot(): Locale {
  return DEFAULT_LOCALE;
}

function getDensitySnapshot(): Density {
  return resolveDensity(readStorage(DENSITY_STORAGE_KEY));
}

function getServerDensitySnapshot(): Density {
  return DEFAULT_DENSITY;
}

function getDefaultViewSnapshot(): DefaultEmailView {
  return resolveDefaultView(readStorage(DEFAULT_VIEW_STORAGE_KEY));
}

function getServerDefaultViewSnapshot(): DefaultEmailView {
  return "html";
}

function getShortcutsEnabledSnapshot(): boolean {
  return resolveShortcutsEnabled(readStorage(SHORTCUTS_ENABLED_STORAGE_KEY));
}

function getServerShortcutsEnabledSnapshot(): boolean {
  return true;
}

export function setMaildockLocale(next: Locale): void {
  const safe = resolveLocale(next);
  if (typeof document !== "undefined") {
    document.documentElement.lang = safe;
  }
  writeStorage(LOCALE_STORAGE_KEY, safe);
}

export function setMaildockDensity(next: Density): void {
  const safe = resolveDensity(next);
  if (typeof document !== "undefined") {
    document.documentElement.dataset.density = safe;
  }
  writeStorage(DENSITY_STORAGE_KEY, safe);
}

export function setMaildockDefaultView(next: DefaultEmailView): void {
  const safe = resolveDefaultView(next);
  writeStorage(DEFAULT_VIEW_STORAGE_KEY, safe);
}

export function setMaildockShortcutsEnabled(next: boolean): void {
  const safe = resolveShortcutsEnabled(next);
  writeStorage(SHORTCUTS_ENABLED_STORAGE_KEY, safe ? "true" : "false");
}

export function useMaildockPreferences() {
  const locale = useSyncExternalStore(subscribePrefs, getLocaleSnapshot, getServerLocaleSnapshot);
  const density = useSyncExternalStore(subscribePrefs, getDensitySnapshot, getServerDensitySnapshot);
  const defaultView = useSyncExternalStore(
    subscribePrefs,
    getDefaultViewSnapshot,
    getServerDefaultViewSnapshot
  );
  const shortcutsEnabled = useSyncExternalStore(
    subscribePrefs,
    getShortcutsEnabledSnapshot,
    getServerShortcutsEnabledSnapshot
  );

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    document.documentElement.dataset.density = density;
  }, [density]);

  const setLocale = useCallback((next: Locale) => {
    setMaildockLocale(next);
  }, []);

  const toggleLocale = useCallback(() => {
    setMaildockLocale(locale === "zh-CN" ? "en" : "zh-CN");
  }, [locale]);

  const setDensity = useCallback((next: Density) => {
    setMaildockDensity(next);
  }, []);

  const setDefaultView = useCallback((next: DefaultEmailView) => {
    setMaildockDefaultView(next);
  }, []);

  const setShortcutsEnabled = useCallback((next: boolean) => {
    setMaildockShortcutsEnabled(next);
  }, []);

  return {
    locale,
    setLocale,
    toggleLocale,
    density,
    setDensity,
    defaultView,
    setDefaultView,
    shortcutsEnabled,
    setShortcutsEnabled,
  };
}
