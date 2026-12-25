"use client";

import { useEffect, useSyncExternalStore } from "react";

const subscribeTheme = (callback: () => void) => {
  window.addEventListener("storage", callback);
  window.addEventListener("maildock-theme-change", callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener("maildock-theme-change", callback);
  };
};

const getThemeSnapshot = () => window.localStorage.getItem("maildock_theme") === "dark";
const getServerThemeSnapshot = () => false;

export function useMaildockTheme() {
  const isDark = useSyncExternalStore(subscribeTheme, getThemeSnapshot, getServerThemeSnapshot);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", isDark);
  }, [isDark]);

  const toggleTheme = () => {
    const next = !isDark;
    window.localStorage.setItem("maildock_theme", next ? "dark" : "light");
    window.dispatchEvent(new Event("maildock-theme-change"));
  };

  return { isDark, toggleTheme };
}
