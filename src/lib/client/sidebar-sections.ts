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
    return { ...DEFAULT_SIDEBAR_SECTIONS };
  }
  try {
    return parseSidebarSections(window.localStorage.getItem(SIDEBAR_SECTIONS_STORAGE_KEY));
  } catch {
    return { ...DEFAULT_SIDEBAR_SECTIONS };
  }
}

export function writeSidebarSections(state: SidebarSectionsState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      SIDEBAR_SECTIONS_STORAGE_KEY,
      JSON.stringify({
        moreMailboxes: Boolean(state.moreMailboxes),
        folders: Boolean(state.folders),
        accounts: Boolean(state.accounts),
      })
    );
  } catch {
    // Ignore storage quota or private-mode write errors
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

let cachedRaw: string | null = null;
let cachedSnapshot: SidebarSectionsState = DEFAULT_SIDEBAR_SECTIONS;

function subscribeSidebarSections(callback: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const onStorage = (e: StorageEvent) => {
    if (!e.key || e.key === SIDEBAR_SECTIONS_STORAGE_KEY) {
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

function getSidebarSectionsSnapshot(): SidebarSectionsState {
  if (typeof window === "undefined") return DEFAULT_SIDEBAR_SECTIONS;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(SIDEBAR_SECTIONS_STORAGE_KEY);
  } catch {
    return DEFAULT_SIDEBAR_SECTIONS;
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
