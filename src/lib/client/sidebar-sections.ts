"use client";

import { useCallback, useSyncExternalStore } from "react";

export type SidebarFolderId =
  | "inbox"
  | "starred"
  | "snoozed"
  | "sent"
  | "drafts"
  | "archive"
  | "junk"
  | "trash";

export const SIDEBAR_SECTIONS_STORAGE_KEY = "maildock.sidebar.sections";
const SIDEBAR_SECTIONS_CHANGE_EVENT = "maildock-sidebar-sections-change";

export const PRIMARY_FOLDER_IDS: readonly SidebarFolderId[] = [
  "inbox",
  "starred",
  "snoozed",
  "sent",
  "drafts",
] as const;

export const MORE_FOLDER_IDS: readonly SidebarFolderId[] = [
  "archive",
  "junk",
  "trash",
] as const;

export interface SidebarSectionsState {
  moreMailboxes: boolean;
  folders: boolean;
  accounts: boolean;
}

export const DEFAULT_SIDEBAR_SECTIONS: SidebarSectionsState = {
  moreMailboxes: false,
  folders: true,
  accounts: true,
};

let inMemorySections: SidebarSectionsState | null = null;
let storageWriteFailed = false;
let cachedRaw: string | null | undefined = undefined;
let cachedSnapshot: SidebarSectionsState = DEFAULT_SIDEBAR_SECTIONS;

export function isMoreMailboxFolder(id: SidebarFolderId): boolean {
  return id === "archive" || id === "junk" || id === "trash";
}

/**
 * Action-oriented sidebar count discipline:
 * - inbox (unread bold), starred, snoozed, drafts, junk (muted) display counts when > 0
 * - sent, archive, trash hide historical totals to reduce visual noise
 */
export function shouldShowFolderCount(id: SidebarFolderId): boolean {
  return id !== "sent" && id !== "archive" && id !== "trash";
}

export function parseSidebarSections(raw: string | null | undefined): SidebarSectionsState {
  if (!raw || typeof raw !== "string") {
    return { ...DEFAULT_SIDEBAR_SECTIONS };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ...DEFAULT_SIDEBAR_SECTIONS };
    }
    const obj = parsed as Record<string, unknown>;
    return {
      moreMailboxes:
        typeof obj.moreMailboxes === "boolean"
          ? obj.moreMailboxes
          : DEFAULT_SIDEBAR_SECTIONS.moreMailboxes,
      folders:
        typeof obj.folders === "boolean" ? obj.folders : DEFAULT_SIDEBAR_SECTIONS.folders,
      accounts:
        typeof obj.accounts === "boolean" ? obj.accounts : DEFAULT_SIDEBAR_SECTIONS.accounts,
    };
  } catch {
    return { ...DEFAULT_SIDEBAR_SECTIONS };
  }
}

export function readSidebarSections(): SidebarSectionsState {
  if (typeof window === "undefined") {
    return inMemorySections ? { ...inMemorySections } : { ...DEFAULT_SIDEBAR_SECTIONS };
  }
  if (storageWriteFailed && inMemorySections) {
    return { ...inMemorySections };
  }
  try {
    const raw = window.localStorage.getItem(SIDEBAR_SECTIONS_STORAGE_KEY);
    if (raw === null && inMemorySections) {
      return { ...inMemorySections };
    }
    return parseSidebarSections(raw);
  } catch {
    return inMemorySections ? { ...inMemorySections } : { ...DEFAULT_SIDEBAR_SECTIONS };
  }
}

export function writeSidebarSections(state: SidebarSectionsState): void {
  const normalized: SidebarSectionsState = {
    moreMailboxes: Boolean(state.moreMailboxes),
    folders: Boolean(state.folders),
    accounts: Boolean(state.accounts),
  };
  inMemorySections = normalized;
  cachedSnapshot = normalized;

  if (typeof window === "undefined") return;

  const serialized = JSON.stringify(normalized);
  try {
    window.localStorage.setItem(SIDEBAR_SECTIONS_STORAGE_KEY, serialized);
    storageWriteFailed = false;
    cachedRaw = serialized;
  } catch {
    // Keep working seamlessly in private mode / restricted storage via in-memory fallback
    storageWriteFailed = true;
    cachedRaw = undefined;
  }
  window.dispatchEvent(new Event(SIDEBAR_SECTIONS_CHANGE_EVENT));
}

export function computeEffectiveSidebarSections(
  persisted: SidebarSectionsState,
  ctx: {
    activeFolder: SidebarFolderId;
    activeCustomFolder: string | null;
    customFoldersCount: number;
    creatingFolder: boolean;
  }
): SidebarSectionsState {
  const browsingMore = !ctx.activeCustomFolder && isMoreMailboxFolder(ctx.activeFolder);
  const browsingCustom = Boolean(ctx.activeCustomFolder);
  return {
    moreMailboxes: persisted.moreMailboxes || browsingMore,
    folders:
      ctx.creatingFolder ||
      browsingCustom ||
      (persisted.folders && ctx.customFoldersCount > 0),
    accounts: persisted.accounts,
  };
}

export function subscribeSidebarSections(callback: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const onStorage = (e: StorageEvent) => {
    if (!e.key || e.key === SIDEBAR_SECTIONS_STORAGE_KEY) {
      storageWriteFailed = false;
      inMemorySections = null;
      cachedRaw = undefined;
      callback();
    }
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(SIDEBAR_SECTIONS_CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(SIDEBAR_SECTIONS_CHANGE_EVENT, callback);
  };
}

export function getSidebarSectionsSnapshot(): SidebarSectionsState {
  if (typeof window === "undefined") {
    return inMemorySections ?? DEFAULT_SIDEBAR_SECTIONS;
  }
  if (storageWriteFailed && inMemorySections) {
    return inMemorySections;
  }
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(SIDEBAR_SECTIONS_STORAGE_KEY);
  } catch {
    return inMemorySections ?? DEFAULT_SIDEBAR_SECTIONS;
  }
  if (raw === null && inMemorySections) {
    return inMemorySections;
  }
  if (raw === cachedRaw) {
    return cachedSnapshot;
  }
  cachedRaw = raw;
  cachedSnapshot = parseSidebarSections(raw);
  return cachedSnapshot;
}

function getServerSidebarSectionsSnapshot(): SidebarSectionsState {
  return DEFAULT_SIDEBAR_SECTIONS;
}

/** Internal test helper to clear module-level memory fallback between unit tests. */
export function resetSidebarSectionsFallbackForTest(): void {
  inMemorySections = null;
  storageWriteFailed = false;
  cachedRaw = undefined;
  cachedSnapshot = DEFAULT_SIDEBAR_SECTIONS;
}

export function useSidebarSections() {
  const sections = useSyncExternalStore(
    subscribeSidebarSections,
    getSidebarSectionsSnapshot,
    getServerSidebarSectionsSnapshot
  );

  const setSectionExpanded = useCallback(
    (key: keyof SidebarSectionsState, expanded: boolean) => {
      const current = readSidebarSections();
      writeSidebarSections({ ...current, [key]: expanded });
    },
    []
  );

  const toggleSection = useCallback((key: keyof SidebarSectionsState) => {
    const current = readSidebarSections();
    writeSidebarSections({ ...current, [key]: !current[key] });
  }, []);

  return { sections, setSectionExpanded, toggleSection };
}
