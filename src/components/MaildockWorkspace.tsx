"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  DEFAULT_MESSAGES_PAGE_SIZE,
  batchMessagesApi,
  cancelScheduledSendApi,
  createCustomFolderApi,
  deleteCustomFolderApi,
  deleteMessageApi,
  fetchAccounts,
  fetchDemoStatusApi,
  fetchMessageDetailApi,
  fetchMessagesApi,
  fetchPresets,
  fetchScheduledSendsApi,
  fetchThreadDetailApi,
  logoutApi,
  mergePaginatedMessages,
  moveMessageFolderApi,
  parseOAuthCallbackSearch,
  patchMessageApi,
  processDueScheduledSendsApi,
  sendMessageJsonApi,
  snoozeMessageApi,
  syncAccountApi,
  syncAllApi,
  type ClientAccount,
  type ClientMessageDetail,
  type ClientMessageSummary,
  type CustomFolderSummary,
  type ClientThreadDetail,
  type FolderCounts,
} from "@/lib/client/api";
import { getTranslator, type I18nKey } from "@/lib/client/i18n";
import { createPaginationRequestCoordinator } from "@/lib/client/pagination-coordinator";
import { useMaildockPreferences } from "@/lib/client/preferences";
import {
  MORE_FOLDER_IDS,
  PRIMARY_FOLDER_IDS,
  computeEffectiveSidebarSections,
  shouldShowFolderCount,
  useSidebarSections,
  type SidebarFolderId,
} from "@/lib/client/sidebar-sections";
import { useMaildockTheme } from "@/lib/client/theme";
import {
  buildComposeBodyWithSignature,
  buildReplyRecipients,
} from "@/lib/mail/signature";
import type { MailProviderPreset } from "@/lib/presets";
import type { ScheduledSendRecord } from "@/lib/v2-types";
import { AccountDot } from "./AccountBadge";
import { AccountWizardModal } from "./AccountWizardModal";
import { AnchoredPopover } from "./AnchoredPopover";
import { BrandLogo } from "./BrandLogo";
import { ComposeModal, type ComposeInitialData } from "./ComposeModal";
import {
  AlertTriangleIcon,
  ArchiveIcon,
  ChevronDownIcon,
  ClockIcon,
  CloseIcon,
  ComposeIcon,
  FileTextIcon,
  FolderIcon,
  InboxIcon,
  InfoCircleIcon,
  JunkIcon,
  KeyboardIcon,
  LogOutIcon,
  MailIcon,
  MenuIcon,
  MoreHorizontalIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  SendIcon,
  SettingsIcon,
  ShieldCheckIcon,
  StarIcon,
  TrashIcon,
  UserIcon,
} from "./Icons";
import { MessageListPane, type ListGroupMode, type ListQuickFilter } from "./MessageListPane";
import { MessageReaderPane } from "./MessageReaderPane";
import { MobileBottomBar } from "./MobileBottomBar";
import { MobileDrawer, type DrawerRowPopover } from "./MobileDrawer";
import { SettingsModal, type SettingsTab } from "./SettingsModal";
import { ShortcutsModal } from "./ShortcutsModal";
import { StorageMeterCard } from "./StorageMeterCard";

type ViewFolder = SidebarFolderId;

type SidebarRowPopover =
  | {
      kind: "sidebar-account";
      accountId: string;
      surface: "desktop" | "drawer";
      point?: { x: number; y: number } | null;
    }
  | {
      kind: "sidebar-folder";
      folderName: string;
      surface: "desktop" | "drawer";
      point?: { x: number; y: number } | null;
    };

type WorkspacePopover =
  | "account" | "list-filter" | "reader-more" | null
  | SidebarRowPopover;

const FOLDER_ITEMS: Array<{
  id: ViewFolder;
  labelKey: I18nKey;
  icon: typeof InboxIcon;
}> = [
  { id: "inbox", labelKey: "workspace.folder.inbox", icon: InboxIcon },
  { id: "starred", labelKey: "workspace.folder.starred", icon: StarIcon },
  { id: "snoozed", labelKey: "workspace.folder.snoozed", icon: ClockIcon },
  { id: "sent", labelKey: "workspace.folder.sent", icon: SendIcon },
  { id: "drafts", labelKey: "workspace.folder.drafts", icon: FileTextIcon },
  { id: "archive", labelKey: "workspace.folder.archive", icon: ArchiveIcon },
  { id: "junk", labelKey: "workspace.folder.junk", icon: JunkIcon },
  { id: "trash", labelKey: "workspace.folder.trash", icon: TrashIcon },
];

export function MaildockWorkspace({
  initialAuthMode = "local",
  initialUsername = null,
}: {
  initialAuthMode?: "local" | "online";
  initialUsername?: string | null;
} = {}) {
  const router = useRouter();
  const { isDark, themeId } = useMaildockTheme();
  const { locale, shortcutsEnabled } = useMaildockPreferences();
  const tr = getTranslator(locale);

  const [loggingOut, setLoggingOut] = useState(false);

  // Navigation & filter state
  const [activeFolder, setActiveFolder] = useState<ViewFolder>("inbox");
  const [activeCustomFolder, setActiveCustomFolder] = useState<string | null>(null);
  const [activeAccountId, setActiveAccountId] = useState<string | null>(null);
  const [quickFilter, setQuickFilter] = useState<ListQuickFilter>("all");
  const [groupMode, setGroupMode] = useState<ListGroupMode>("thread");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");

  // Data state
  const [presets, setPresets] = useState<MailProviderPreset[]>([]);
  const [accounts, setAccounts] = useState<ClientAccount[]>([]);
  const [messages, setMessages] = useState<ClientMessageSummary[]>([]);
  const [totalMessages, setTotalMessages] = useState(0);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [demoMode, setDemoMode] = useState(false);
  const [demoBannerCollapsed, setDemoBannerCollapsed] = useState(false);
  const [customFolders, setCustomFolders] = useState<CustomFolderSummary[]>([]);
  const [pendingScheduled, setPendingScheduled] = useState<ScheduledSendRecord[]>([]);
  const [folderCounts, setFolderCounts] = useState<FolderCounts>({
    inboxUnread: 0,
    starred: 0,
    drafts: 0,
    sent: 0,
    archive: 0,
    junk: 0,
    trash: 0,
    snoozed: 0,
  });

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ClientMessageDetail | null>(null);
  const [threadDetail, setThreadDetail] = useState<ClientThreadDetail | null>(null);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());

  // Custom folder creation UI
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [showScheduledList, setShowScheduledList] = useState(false);

  // Loading & feedback state
  const [listLoading, setListLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [storageRefreshToken, setStorageRefreshToken] = useState(0);
  const [toast, setToast] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Quick reply state
  const [quickReplyText, setQuickReplyText] = useState("");
  const [quickReplySending, setQuickReplySending] = useState(false);

  // Modals & responsive navigation
  const [wizardOpen, setWizardOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<ClientAccount | null>(null);
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeInitial, setComposeInitial] = useState<ComposeInitialData | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab>("appearance");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [mobilePane, setMobilePane] = useState<"list" | "reader">("list");
  const [rawActivePopover, setActivePopover] = useState<WorkspacePopover>(null);
  const activePopover: WorkspacePopover = useMemo(() => {
    if (rawActivePopover === null || typeof rawActivePopover !== "object") {
      return rawActivePopover;
    }
    if (rawActivePopover.kind === "sidebar-account") {
      return accounts.some((a) => a.id === rawActivePopover.accountId)
        ? rawActivePopover
        : null;
    }
    if (rawActivePopover.kind === "sidebar-folder") {
      return customFolders.some((f) => f.name === rawActivePopover.folderName)
        ? rawActivePopover
        : null;
    }
    return rawActivePopover;
  }, [accounts, customFolders, rawActivePopover]);
  const {
    sections: sidebarSections,
    setSectionExpanded: setSidebarSectionExpanded,
    toggleSection: toggleSidebarSection,
  } = useSidebarSections();

  const searchInputRef = useRef<HTMLInputElement>(null);
  const quickReplyRef = useRef<HTMLTextAreaElement>(null);
  const accountMenuTriggerRef = useRef<HTMLButtonElement>(null);
  const sidebarAccountTriggerRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const sidebarFolderTriggerRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const activeDesktopRowTriggerRef = useRef<HTMLElement | null>(null);
  const oauthHandledRef = useRef(false);
  const paginationCoordinatorRef = useRef(createPaginationRequestCoordinator());
  const accountMenuOpen = activePopover === "account";
  const closeAccountMenu = useCallback(() => {
    setActivePopover((prev) => (prev === "account" ? null : prev));
  }, []);
  const closeDesktopRowPopover = useCallback(() => {
    setActivePopover((prev) =>
      prev && typeof prev === "object" && prev.surface === "desktop" ? null : prev
    );
  }, []);
  const effectiveSidebarSections = useMemo(
    () =>
      computeEffectiveSidebarSections(sidebarSections, {
        activeFolder,
        activeCustomFolder,
        customFoldersCount: customFolders.length,
        creatingFolder,
      }),
    [activeCustomFolder, activeFolder, creatingFolder, customFolders.length, sidebarSections]
  );

  const showToast = useCallback((text: string, type: "ok" | "err" = "ok") => {
    setToast({ text, type });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const onUnauthorized = () => {
      router.replace("/login");
      router.refresh();
    };
    window.addEventListener("maildock-unauthorized", onUnauthorized);
    return () => window.removeEventListener("maildock-unauthorized", onUnauthorized);
  }, [router]);

  // Dismiss portaled sidebar/drawer popovers and slide-out drawer when crossing the 1024px (lg) breakpoint
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mql = window.matchMedia("(min-width: 1024px)");
    const onBreakpointChange = (e: MediaQueryListEvent) => {
      setActivePopover((prev) => {
        if (prev && typeof prev === "object") {
          if (e.matches && prev.surface === "drawer") return null;
          if (!e.matches && prev.surface === "desktop") return null;
        }
        return prev;
      });
      if (e.matches) {
        setDrawerOpen(false);
      }
    };
    mql.addEventListener("change", onBreakpointChange);
    return () => mql.removeEventListener("change", onBreakpointChange);
  }, []);

  // Search debounce
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(searchInput), 220);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const loadAccountsAndPresets = useCallback(async () => {
    try {
      const [presetList, accList] = await Promise.all([fetchPresets(), fetchAccounts()]);
      setPresets(presetList);
      setAccounts(accList);
    } catch (err) {
      showToast(err instanceof Error ? err.message : tr("workspace.loadAccountsFail"), "err");
    }
  }, [showToast, tr]);

  // Handle OAuth2 callback redirect query (?oauth=connected / ?oauthError=... / ?provider=...)
  useEffect(() => {
    if (oauthHandledRef.current || typeof window === "undefined") return;
    const url = new URL(window.location.href);
    const parsed = parseOAuthCallbackSearch(url.search);
    if (!parsed.hasParams) return;
    oauthHandledRef.current = true;

    url.searchParams.delete("oauth");
    url.searchParams.delete("oauthError");
    url.searchParams.delete("provider");
    const nextUrl = `${url.pathname}${url.search}${url.hash}` || "/";
    window.history.replaceState(window.history.state, "", nextUrl);

    const providerLabel =
      parsed.provider === "gmail"
        ? "Gmail"
        : parsed.provider === "outlook"
          ? "Outlook"
          : tr("workspace.oauthProviderFallback");

    queueMicrotask(() => {
      if (parsed.status === "connected") {
        showToast(
          `${tr("workspace.oauthConnectedPrefix")}${providerLabel}${tr("workspace.oauthConnectedSuffix")}`
        );
        void loadAccountsAndPresets();
      } else if (parsed.error) {
        showToast(`${providerLabel}${tr("workspace.oauthErrorPrefix")}${parsed.error}`, "err");
      } else if (parsed.status) {
        showToast(`${providerLabel}${tr("workspace.oauthErrorPrefix")}${parsed.status}`, "err");
      }
    });
  }, [loadAccountsAndPresets, showToast, tr]);

  const loadPendingScheduled = useCallback(async () => {
    try {
      const list = await fetchScheduledSendsApi("pending");
      setPendingScheduled(list);
    } catch {
      // Non-blocking
    }
  }, []);

  const buildMessageQueryParams = useCallback(
    (nextOffset: number) => ({
      q: debouncedQuery || undefined,
      accountId: activeAccountId || undefined,
      folder: debouncedQuery.trim() ? "all" : activeCustomFolder ? undefined : activeFolder,
      customFolder: debouncedQuery.trim() ? undefined : activeCustomFolder || undefined,
      unreadOnly: quickFilter === "unread",
      hasAttachments: quickFilter === "attachments",
      groupBy: groupMode,
      limit: DEFAULT_MESSAGES_PAGE_SIZE,
      offset: nextOffset,
    }),
    [activeAccountId, activeCustomFolder, activeFolder, debouncedQuery, groupMode, quickFilter]
  );

  const loadMessages = useCallback(async () => {
    const req = paginationCoordinatorRef.current.beginRefresh();
    setLoadingMore(false);
    try {
      const data = await fetchMessagesApi(buildMessageQueryParams(0), { signal: req.signal });
      if (!req.isCurrent()) return;
      const nextOffset = data.messages.length;
      setMessages(data.messages);
      setTotalMessages(data.total);
      setOffset(nextOffset);
      setHasMore(data.messages.length > 0 && nextOffset < data.total);
      setFolderCounts(data.folderCounts);
      setCustomFolders(data.customFolders ?? []);
      setCheckedIds(new Set());
    } catch (err) {
      if (req.isCurrent() && !(err instanceof DOMException && err.name === "AbortError")) {
        showToast(err instanceof Error ? err.message : tr("workspace.loadMessagesFail"), "err");
      }
    } finally {
      const stillCurrent = req.isCurrent();
      req.finish();
      if (stillCurrent) {
        setListLoading(false);
        setLoadingMore(false);
      }
    }
  }, [buildMessageQueryParams, showToast, tr]);

  const handleLoadMore = useCallback(async () => {
    if (listLoading || !hasMore) return;
    const req = paginationCoordinatorRef.current.beginLoadMore();
    if (!req) return;
    setLoadingMore(true);
    try {
      const data = await fetchMessagesApi(buildMessageQueryParams(offset), { signal: req.signal });
      if (!req.isCurrent()) return;
      const nextOffset = offset + data.messages.length;
      setMessages((prev) => mergePaginatedMessages(prev, data.messages));
      setTotalMessages(data.total);
      setOffset(nextOffset);
      setHasMore(data.messages.length > 0 && nextOffset < data.total);
      setFolderCounts(data.folderCounts);
      setCustomFolders(data.customFolders ?? []);
    } catch (err) {
      if (req.isCurrent() && !(err instanceof DOMException && err.name === "AbortError")) {
        showToast(err instanceof Error ? err.message : tr("workspace.loadMessagesFail"), "err");
      }
    } finally {
      const stillCurrent = req.isCurrent();
      req.finish();
      if (stillCurrent || !paginationCoordinatorRef.current.isLoadingMore()) {
        setLoadingMore(false);
      }
    }
  }, [buildMessageQueryParams, hasMore, listLoading, offset, showToast, tr]);

  useEffect(() => {
    let active = true;
    Promise.all([
      fetchPresets(),
      fetchAccounts(),
      fetchScheduledSendsApi("pending"),
      fetchDemoStatusApi().catch(() => ({ demoMode: false })),
    ])
      .then(([presetList, accList, schedList, demoStatus]) => {
        if (!active) return;
        setPresets(presetList);
        setAccounts(accList);
        setPendingScheduled(schedList);
        setDemoMode(Boolean(demoStatus.demoMode));
      })
      .catch((err) => {
        if (active)
          showToast(err instanceof Error ? err.message : tr("workspace.loadAccountsFail"), "err");
      });
    return () => {
      active = false;
    };
  }, [showToast, tr]);

  // Periodically check due scheduled sends
  useEffect(() => {
    if (pendingScheduled.length === 0) return;
    const timer = setInterval(() => {
      const hasDue = pendingScheduled.some((item) => item.sendAt <= Date.now());
      if (hasDue) {
        void processDueScheduledSendsApi()
          .then((res) => {
            if (res.processed > 0) {
              void loadPendingScheduled();
              void loadMessages();
            }
          })
          .catch(() => undefined);
      }
    }, 15_000);
    return () => clearInterval(timer);
  }, [loadMessages, loadPendingScheduled, pendingScheduled]);

  useEffect(() => {
    let active = true;
    const coordinator = paginationCoordinatorRef.current;
    const req = coordinator.beginRefresh();
    fetchMessagesApi(buildMessageQueryParams(0), { signal: req.signal })
      .then((data) => {
        if (!active || !req.isCurrent()) return;
        const nextOffset = data.messages.length;
        setMessages(data.messages);
        setTotalMessages(data.total);
        setOffset(nextOffset);
        setHasMore(data.messages.length > 0 && nextOffset < data.total);
        setLoadingMore(false);
        setFolderCounts(data.folderCounts);
        setCustomFolders(data.customFolders ?? []);
        setCheckedIds(new Set());
      })
      .catch((err) => {
        if (
          active &&
          req.isCurrent() &&
          !(err instanceof DOMException && err.name === "AbortError")
        ) {
          setLoadingMore(false);
          showToast(err instanceof Error ? err.message : tr("workspace.loadMessagesFail"), "err");
        }
      })
      .finally(() => {
        const stillCurrent = req.isCurrent();
        req.finish();
        if (active && stillCurrent) {
          setListLoading(false);
          setLoadingMore(false);
        }
      });
    return () => {
      active = false;
      if (req.isCurrent()) {
        coordinator.cancelAll();
      } else {
        req.finish();
      }
    };
  }, [buildMessageQueryParams, showToast, tr]);

  const openMessage = useCallback(
    async (msg: ClientMessageSummary, allowRemote = false) => {
      setActivePopover(null);
      setSelectedId(msg.id);
      setMobilePane("reader");
      setDetailLoading(true);
      setQuickReplyText("");
      try {
        if (groupMode === "thread" && msg.threadId) {
          const threadRes = await fetchThreadDetailApi(msg.threadId, allowRemote, themeId);
          const latestMsg = threadRes.messages[threadRes.messages.length - 1] ?? null;
          setThreadDetail(threadRes);
          setDetail(latestMsg);
          const unreadMsgs = threadRes.messages.filter((m) => !m.isRead);
          if (unreadMsgs.length > 0) {
            await Promise.all(unreadMsgs.map((m) => patchMessageApi(m.id, { isRead: true })));
            setMessages((prev) =>
              prev.map((m) =>
                m.id === msg.id ? { ...m, isRead: true, threadUnreadCount: 0 } : m
              )
            );
            setThreadDetail((prev) =>
              prev
                ? {
                    ...prev,
                    messages: prev.messages.map((m) => ({ ...m, isRead: true })),
                  }
                : null
            );
            setDetail((prev) => (prev ? { ...prev, isRead: true } : prev));
            void loadAccountsAndPresets();
          }
        } else {
          const d = await fetchMessageDetailApi(msg.id, allowRemote, themeId);
          setThreadDetail(null);
          setDetail(d);
          if (!msg.isRead) {
            await patchMessageApi(msg.id, { isRead: true });
            setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, isRead: true } : m)));
            setDetail((prev) => (prev && prev.id === msg.id ? { ...prev, isRead: true } : prev));
            void loadAccountsAndPresets();
          }
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : tr("workspace.loadDetailFail"), "err");
      } finally {
        setDetailLoading(false);
      }
    },
    [groupMode, loadAccountsAndPresets, showToast, themeId, tr]
  );

  const handleSyncAll = useCallback(async () => {
    if (syncing) return;
    if (accounts.length === 0) {
      setEditingAccount(null);
      setWizardOpen(true);
      return;
    }
    setSyncing(true);
    try {
      const res = await syncAllApi();
      const failed = res.results.filter((r) => !r.ok);
      await Promise.all([loadAccountsAndPresets(), loadMessages()]);
      setStorageRefreshToken((v) => v + 1);
      if (failed.length > 0) {
        showToast(
          `${tr("workspace.syncPartialFail")}${failed[0]?.email} (${failed[0]?.error})`,
          "err"
        );
      } else {
        showToast(tr("workspace.syncAllDone"));
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : tr("workspace.syncFail"), "err");
    } finally {
      setSyncing(false);
    }
  }, [accounts.length, loadAccountsAndPresets, loadMessages, showToast, syncing, tr]);

  const handleSyncSingleAccount = async (id: string) => {
    setSyncing(true);
    try {
      await syncAccountApi(id);
      await Promise.all([loadAccountsAndPresets(), loadMessages()]);
      setStorageRefreshToken((v) => v + 1);
      showToast(tr("workspace.syncAccountDone"));
    } catch (err) {
      showToast(err instanceof Error ? err.message : tr("workspace.syncFail"), "err");
    } finally {
      setSyncing(false);
    }
  };

  const handleLoadOlder = async () => {
    if (loadingOlder) return;
    const targetAcc = activeAccountId
      ? accounts.find((a) => a.id === activeAccountId)
      : accounts.find((a) => a.enabled) ?? accounts[0];
    if (!targetAcc) return;
    setLoadingOlder(true);
    try {
      const res = await syncAccountApi(targetAcc.id, { loadOlder: true, olderBatchSize: 50 });
      await Promise.all([loadAccountsAndPresets(), loadMessages()]);
      setStorageRefreshToken((v) => v + 1);
      const count = res.result?.syncedMessages ?? 0;
      showToast(
        count > 0
          ? `${tr("list.loadOlderDonePrefix")} ${count} ${tr("list.loadOlderDoneSuffix")}`
          : tr("list.loadOlderNone")
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : tr("workspace.syncFail"), "err");
    } finally {
      setLoadingOlder(false);
    }
  };

  const handleDetailAction = useCallback(
    async (
      action: {
        isRead?: boolean;
        isStarred?: boolean;
        archive?: boolean;
        trash?: boolean;
      },
      targetMessage?: ClientMessageDetail
    ) => {
      const target = targetMessage ?? detail;
      if (!target) return;
      try {
        if (action.trash) {
          setActivePopover(null);
          await deleteMessageApi(target.id);
          if (!threadDetail || threadDetail.messages.length <= 1) {
            setDetail(null);
            setThreadDetail(null);
            setSelectedId(null);
            setMobilePane("list");
          } else if (target.threadId) {
            const remaining = await fetchThreadDetailApi(target.threadId, false, themeId).catch(
              () => null
            );
            setThreadDetail(remaining);
            const nextDetail = remaining
              ? remaining.messages[remaining.messages.length - 1] ?? null
              : null;
            setDetail(nextDetail);
            if (!nextDetail) {
              setSelectedId(null);
              setMobilePane("list");
            }
          }
          showToast(
            target.folderRole === "trash" || target.folderRole === "drafts"
              ? tr("workspace.toastDeletedPermanently")
              : tr("workspace.toastMovedToTrash")
          );
          await Promise.all([loadMessages(), loadAccountsAndPresets()]);
          setStorageRefreshToken((v) => v + 1);
          return;
        }
        await patchMessageApi(target.id, {
          isRead: action.isRead,
          isStarred: action.isStarred,
          archive: action.archive,
        });

        if (action.archive) {
          setActivePopover(null);
          setDetail(null);
          setThreadDetail(null);
          setSelectedId(null);
          setMobilePane("list");
          showToast(tr("workspace.toastArchived"));
          await Promise.all([loadMessages(), loadAccountsAndPresets()]);
          return;
        }

        if (detail && detail.id === target.id) {
          setDetail((prev) =>
            prev
              ? {
                  ...prev,
                  isRead: action.isRead ?? prev.isRead,
                  isStarred: action.isStarred ?? prev.isStarred,
                }
              : null
          );
        }
        setThreadDetail((prev) =>
          prev
            ? {
                ...prev,
                messages: prev.messages.map((m) =>
                  m.id === target.id
                    ? {
                        ...m,
                        isRead: action.isRead ?? m.isRead,
                        isStarred: action.isStarred ?? m.isStarred,
                      }
                    : m
                ),
              }
            : null
        );
        setMessages((prev) =>
          prev.map((m) =>
            m.id === target.id
              ? {
                  ...m,
                  isRead: action.isRead ?? m.isRead,
                  isStarred: action.isStarred ?? m.isStarred,
                }
              : m
          )
        );
        void loadAccountsAndPresets();
      } catch (err) {
        showToast(err instanceof Error ? err.message : tr("workspace.toastActionFail"), "err");
      }
    },
    [detail, loadAccountsAndPresets, loadMessages, showToast, themeId, threadDetail, tr]
  );

  const handleSnoozeMessage = async (snoozedUntil: number | null) => {
    if (!detail) return;
    try {
      await snoozeMessageApi(detail.id, snoozedUntil);
      showToast(snoozedUntil ? tr("workspace.toastSnoozed") : tr("workspace.toastUnsnoozed"));
      setDetail((prev) => (prev ? { ...prev, snoozedUntil } : null));
      await loadMessages();
    } catch (err) {
      showToast(err instanceof Error ? err.message : tr("workspace.toastActionFail"), "err");
    }
  };

  const handleMoveCustomFolder = async (customFolder: string | null) => {
    if (!detail) return;
    try {
      const res = await moveMessageFolderApi(detail.id, customFolder);
      setDetail((prev) => (prev ? { ...prev, customFolder: res.customFolder } : null));
      showToast(
        res.customFolder
          ? `${tr("workspace.toastMovedPrefix")}${res.customFolder}${tr("workspace.toastMovedSuffix")}`
          : tr("workspace.toastMovedOut")
      );
      await loadMessages();
    } catch (err) {
      showToast(err instanceof Error ? err.message : tr("workspace.toastActionFail"), "err");
    }
  };

  const handleCreateSidebarFolder = async () => {
    const trimmed = newFolderName.trim();
    if (!trimmed) return;
    try {
      const updated = await createCustomFolderApi(trimmed);
      setCustomFolders(updated);
      setNewFolderName("");
      setCreatingFolder(false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : tr("workspace.toastActionFail"), "err");
    }
  };

  const handleDeleteSidebarFolder = async (name: string) => {
    if (
      !window.confirm(
        `${tr("workspace.deleteCustomFolderConfirmPrefix")}${name}${tr(
          "workspace.deleteCustomFolderConfirmSuffix"
        )}`
      )
    ) {
      return;
    }
    try {
      const updated = await deleteCustomFolderApi(name);
      setCustomFolders(updated);
      if (activeCustomFolder === name) {
        setActiveCustomFolder(null);
        setActiveFolder("inbox");
      }
      await loadMessages();
    } catch (err) {
      showToast(err instanceof Error ? err.message : tr("workspace.toastActionFail"), "err");
    }
  };

  const handleCancelScheduledSend = async (item: ScheduledSendRecord) => {
    const subject = item.payload.subject || tr("workspace.untitledSubject");
    if (
      !window.confirm(
        `${tr("workspace.cancelScheduledConfirmPrefix")}${subject}${tr(
          "workspace.cancelScheduledConfirmSuffix"
        )}`
      )
    ) {
      return;
    }
    try {
      await cancelScheduledSendApi(item.id);
      showToast(tr("workspace.scheduledCanceled"));
      void loadPendingScheduled();
    } catch (err) {
      showToast(err instanceof Error ? err.message : tr("workspace.toastActionFail"), "err");
    }
  };

  const handleToggleFoldersSection = () => {
    if (customFolders.length === 0) {
      if (creatingFolder) {
        setCreatingFolder(false);
      } else {
        setSidebarSectionExpanded("folders", true);
        setCreatingFolder(true);
      }
      return;
    }
    toggleSidebarSection("folders");
  };

  const handleStartCreateFolder = () => {
    setActivePopover(null);
    if (creatingFolder) {
      setCreatingFolder(false);
    } else {
      setSidebarSectionExpanded("folders", true);
      setCreatingFolder(true);
    }
  };

  const openComposeNew = useCallback(() => {
    setActivePopover(null);
    setComposeInitial({
      mode: "new",
      accountId: activeAccountId || accounts[0]?.id || "",
      to: [],
      subject: "",
      textBody: "",
    });
    setComposeOpen(true);
  }, [accounts, activeAccountId]);

  const openComposeMailto = useCallback(
    (email: string, subject: string) => {
      setComposeInitial({
        mode: "new",
        accountId: detail?.accountId || activeAccountId || accounts[0]?.id || "",
        to: [email],
        subject,
        textBody: "",
      });
      setComposeOpen(true);
    },
    [accounts, activeAccountId, detail?.accountId]
  );

  const openReplyCompose = useCallback(
    (replyAll: boolean, prefillText = "", targetMessage?: ClientMessageDetail) => {
      const target = targetMessage ?? detail;
      if (!target) return;
      const acc = accounts.find((a) => a.id === target.accountId);
      const recipients = buildReplyRecipients({
        fromAddress: target.fromAddress,
        to: target.to,
        cc: target.cc,
        selfEmail: target.accountEmail,
        replyAll,
      });
      const subj = target.subject.startsWith("Re:") ? target.subject : `Re: ${target.subject}`;
      const formattedOrigDate = new Date(target.dateMs).toLocaleString(
        locale === "en" ? "en-US" : "zh-CN"
      );
      const quoted =
        locale === "en"
          ? `\n\n---- Original Message ----\nFrom: ${target.fromAddress}\nDate: ${formattedOrigDate}\n\n${target.textBody}`
          : `\n\n---- 原始邮件 ----\n发件人: ${target.fromAddress}\n时间: ${formattedOrigDate}\n\n${target.textBody}`;

      setComposeInitial({
        mode: replyAll ? "replyAll" : "reply",
        accountId: target.accountId,
        lockSenderAccount: true,
        to: recipients.to,
        cc: recipients.cc,
        subject: subj,
        textBody: buildComposeBodyWithSignature(prefillText, acc?.signatureText, quoted),
        inReplyTo: target.messageId ?? undefined,
        references: target.referencesHeader
          ? `${target.referencesHeader} ${target.messageId ?? ""}`.trim()
          : target.messageId ?? undefined,
      });
      setComposeOpen(true);
    },
    [accounts, detail, locale]
  );

  const openForwardCompose = useCallback(
    (targetMessage?: ClientMessageDetail) => {
      const target = targetMessage ?? detail;
      if (!target) return;
      const acc = accounts.find((a) => a.id === target.accountId);
      const subj =
        target.subject.startsWith("Fwd:") || target.subject.startsWith("转发:")
          ? target.subject
          : `Fwd: ${target.subject}`;
      const formattedOrigDate = new Date(target.dateMs).toLocaleString(
        locale === "en" ? "en-US" : "zh-CN"
      );
      const toText = target.to.map((t) => t.address).join(", ");
      const quoted =
        locale === "en"
          ? `\n\n---- Forwarded Message ----\nFrom: ${target.fromAddress}\nTo: ${toText}\nSubject: ${target.subject}\nDate: ${formattedOrigDate}\n\n${target.textBody}`
          : `\n\n---- 转发邮件 ----\n发件人: ${target.fromAddress}\n收件人: ${toText}\n主题: ${target.subject}\n时间: ${formattedOrigDate}\n\n${target.textBody}`;

      setComposeInitial({
        mode: "forward",
        accountId: target.accountId,
        to: [],
        subject: subj,
        textBody: buildComposeBodyWithSignature("", acc?.signatureText, quoted),
        forwardAttachments: target.attachments.map((att) => ({
          id: att.id,
          messageId: target.id,
          filename: att.filename,
          mimeType: att.mimeType,
          size: att.size,
          isBlocked: att.isBlocked,
        })),
      });
      setComposeOpen(true);
    },
    [accounts, detail, locale]
  );

  const handleContinueDraft = (draftDetail: ClientMessageDetail) => {
    setComposeInitial({
      mode: "draft",
      draftId: draftDetail.id,
      accountId: draftDetail.accountId,
      to: draftDetail.to.map((t) => t.address).filter(Boolean),
      cc: draftDetail.cc.map((c) => c.address).filter(Boolean),
      subject: draftDetail.subject === "(草稿无主题)" ? "" : draftDetail.subject,
      textBody: draftDetail.textBody,
      inReplyTo: draftDetail.inReplyTo ?? undefined,
      references: draftDetail.referencesHeader ?? undefined,
    });
    setComposeOpen(true);
  };

  const handleSendQuickReply = async () => {
    const replyTarget = threadDetail?.messages[threadDetail.messages.length - 1] ?? detail;
    if (!replyTarget || !quickReplyText.trim() || quickReplySending) return;
    setQuickReplySending(true);
    try {
      const subj = replyTarget.subject.startsWith("Re:")
        ? replyTarget.subject
        : `Re: ${replyTarget.subject}`;
      await sendMessageJsonApi({
        accountId: replyTarget.accountId,
        to: [replyTarget.fromAddress],
        subject: subj,
        textBody: quickReplyText.trim(),
        inReplyTo: replyTarget.messageId ?? undefined,
        references: replyTarget.referencesHeader
          ? `${replyTarget.referencesHeader} ${replyTarget.messageId ?? ""}`.trim()
          : replyTarget.messageId ?? undefined,
      });
      setQuickReplyText("");
      const suffix = tr("workspace.toastQuickReplySentSuffix");
      showToast(
        `${tr("workspace.toastQuickReplySentPrefix")} ${replyTarget.accountEmail}${
          suffix ? ` ${suffix}` : ""
        }`
      );
      if (groupMode === "thread" && replyTarget.threadId) {
        const updatedThread = await fetchThreadDetailApi(replyTarget.threadId, false, themeId).catch(
          () => null
        );
        if (updatedThread) {
          setThreadDetail(updatedThread);
          setDetail(updatedThread.messages[updatedThread.messages.length - 1] ?? replyTarget);
        }
      }
      void loadMessages();
    } catch (err) {
      showToast(err instanceof Error ? err.message : tr("workspace.toastQuickReplyFail"), "err");
    } finally {
      setQuickReplySending(false);
    }
  };

  const handleBatchAction = async (
    action: "markRead" | "markUnread" | "archive" | "moveToTrash"
  ) => {
    const ids = Array.from(checkedIds);
    if (ids.length === 0) return;
    try {
      await batchMessagesApi(ids, action);
      if (detail && ids.includes(detail.id) && (action === "archive" || action === "moveToTrash")) {
        setActivePopover(null);
        setDetail(null);
        setThreadDetail(null);
        setSelectedId(null);
        setMobilePane("list");
      }
      await Promise.all([loadMessages(), loadAccountsAndPresets()]);
      if (action === "archive" || action === "moveToTrash") {
        setStorageRefreshToken((v) => v + 1);
      }
      showToast(
        `${tr("workspace.toastBatchDonePrefix")} ${ids.length} ${tr("workspace.toastBatchDoneSuffix")}`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : tr("workspace.toastBatchFail"), "err");
    }
  };

  const handleToggleStarInList = async (msg: ClientMessageSummary) => {
    try {
      const next = !msg.isStarred;
      await patchMessageApi(msg.id, { isStarred: next });
      setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, isStarred: next } : m)));
      if (detail && detail.id === msg.id) {
        setDetail({ ...detail, isStarred: next });
      }
      void loadMessages();
    } catch (err) {
      showToast(err instanceof Error ? err.message : tr("workspace.toastStarFail"), "err");
    }
  };

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        target?.isContentEditable;

      if (e.key === "Escape") {
        if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
        if (activePopover !== null) {
          e.preventDefault();
          setActivePopover(null);
        } else if (settingsOpen) {
          e.preventDefault();
          setSettingsOpen(false);
        } else if (shortcutsOpen) {
          e.preventDefault();
          setShortcutsOpen(false);
        } else if (composeOpen) {
          e.preventDefault();
          setComposeOpen(false);
        } else if (wizardOpen) {
          e.preventDefault();
          setWizardOpen(false);
        } else if (drawerOpen) {
          e.preventDefault();
          setDrawerOpen(false);
        } else if (creatingFolder) {
          e.preventDefault();
          setCreatingFolder(false);
        } else if (showScheduledList) {
          e.preventDefault();
          setShowScheduledList(false);
        } else if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        return;
      }

      // Support macOS/Apple standard Cmd/Ctrl + , to open Settings
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.isComposing && e.key === ",") {
        if (!wizardOpen && !composeOpen) {
          e.preventDefault();
          setActivePopover(null);
          if (drawerOpen) setDrawerOpen(false);
          setSettingsInitialTab("appearance");
          setSettingsOpen(true);
        }
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      if (
        !shortcutsEnabled ||
        isTyping ||
        wizardOpen ||
        composeOpen ||
        settingsOpen ||
        drawerOpen ||
        activePopover !== null
      )
        return;

      if (e.key === "?") {
        e.preventDefault();
        setActivePopover(null);
        setShortcutsOpen((v) => !v);
        return;
      }
      if (shortcutsOpen) return;

      if (e.key === ",") {
        e.preventDefault();
        setActivePopover(null);
        setSettingsInitialTab("appearance");
        setSettingsOpen(true);
        return;
      }
      if (e.key === "/") {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }
      if (e.key === "c") {
        e.preventDefault();
        openComposeNew();
        return;
      }
      if (e.key === "r" && detail) {
        e.preventDefault();
        quickReplyRef.current?.focus();
        return;
      }
      if (e.key === "j" || e.key === "k") {
        if (messages.length === 0) return;
        e.preventDefault();
        const curIdx = messages.findIndex((m) => m.id === selectedId);
        const nextIdx =
          e.key === "j"
            ? Math.min(curIdx + 1, messages.length - 1)
            : Math.max(curIdx <= 0 ? 0 : curIdx - 1, 0);
        const nextMsg = messages[nextIdx];
        if (nextMsg) void openMessage(nextMsg);
        return;
      }
      if (e.key === "e" && detail) {
        e.preventDefault();
        void handleDetailAction({ archive: true });
        return;
      }
      if (e.key === "s" && detail) {
        e.preventDefault();
        void handleDetailAction({ isStarred: !detail.isStarred });
        return;
      }
      if (e.key === "u" && detail) {
        e.preventDefault();
        void handleDetailAction({ isRead: !detail.isRead });
        return;
      }
      if (e.key === "#" && detail) {
        e.preventDefault();
        void handleDetailAction({ trash: true });
        return;
      }
      if (e.key === "0") {
        e.preventDefault();
        setActiveCustomFolder(null);
        setActiveFolder("inbox");
        setActiveAccountId(null);
        return;
      }
      if (e.key >= "1" && e.key <= "9") {
        const acc = accounts[Number(e.key) - 1];
        if (acc) {
          e.preventDefault();
          setActiveAccountId(acc.id);
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    accounts,
    activePopover,
    composeOpen,
    creatingFolder,
    detail,
    drawerOpen,
    handleDetailAction,
    messages,
    openComposeNew,
    openMessage,
    selectedId,
    settingsOpen,
    shortcutsEnabled,
    shortcutsOpen,
    showScheduledList,
    wizardOpen,
  ]);

  const listTitle = useMemo(() => {
    if (debouncedQuery.trim()) {
      return `${tr("workspace.searchResultPrefix")}${debouncedQuery.trim()}`;
    }
    if (activeCustomFolder) {
      return activeCustomFolder;
    }
    const folderItem = FOLDER_ITEMS.find((f) => f.id === activeFolder);
    const folderLabel = folderItem ? tr(folderItem.labelKey) : tr("workspace.folder.fallback");
    if (activeAccountId) {
      const acc = accounts.find((a) => a.id === activeAccountId);
      return `${acc?.displayName || acc?.email || tr("workspace.accountFallback")} · ${folderLabel}`;
    }
    return folderLabel;
  }, [accounts, activeAccountId, activeCustomFolder, activeFolder, debouncedQuery, tr]);

  const hasSyncError = useMemo(
    () => accounts.some((a) => a.syncStatus === "error"),
    [accounts]
  );

  const userDisplayName = initialUsername?.trim() || "admin";
  const userInitial = Array.from(userDisplayName)[0]?.toUpperCase() ?? "";

  const desktopAccountPopover =
    activePopover !== null &&
    typeof activePopover === "object" &&
    activePopover.surface === "desktop" &&
    activePopover.kind === "sidebar-account"
      ? activePopover
      : null;

  const desktopPopoverAccount = desktopAccountPopover
    ? (accounts.find((a) => a.id === desktopAccountPopover.accountId) ?? null)
    : null;

  const desktopFolderPopover =
    activePopover !== null &&
    typeof activePopover === "object" &&
    activePopover.surface === "desktop" &&
    activePopover.kind === "sidebar-folder"
      ? activePopover
      : null;

  const syncSummaryLabel = useMemo(() => {
    if (syncing) return tr("workspace.syncing");
    const errAcc = accounts.find((a) => a.syncStatus === "error");
    if (errAcc) return tr("workspace.syncError");
    const latest = accounts.reduce<number | null>(
      (max, a) => (a.lastSyncedAt && (!max || a.lastSyncedAt > max) ? a.lastSyncedAt : max),
      null
    );
    if (!latest) return tr("workspace.syncClick");
    const timeStr = new Date(latest).toLocaleTimeString(locale === "en" ? "en-US" : "zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    return `${tr("workspace.syncedAt")} ${timeStr}`;
  }, [accounts, locale, syncing, tr]);

  const getFolderCount = (id: ViewFolder): number => {
    switch (id) {
      case "inbox":
        return folderCounts.inboxUnread;
      case "starred":
        return folderCounts.starred;
      case "snoozed":
        return folderCounts.snoozed;
      case "drafts":
        return folderCounts.drafts;
      case "sent":
        return folderCounts.sent;
      case "archive":
        return folderCounts.archive;
      case "junk":
        return folderCounts.junk ?? 0;
      case "trash":
        return folderCounts.trash;
    }
  };

  return (
    <div className="flex h-screen supports-[height:100dvh]:h-dvh flex-col overflow-hidden bg-[var(--md-bg)] text-[var(--md-text)]">
      {/* Top Bar (Apple Regular Liquid Glass) */}
      <header
        style={{ paddingTop: "env(safe-area-inset-top)" }}
        className="md-glass-bar z-30 flex shrink-0 flex-wrap items-center justify-between gap-2 px-3 py-2 md:min-h-[52px] md:flex-nowrap md:gap-4 md:px-4 md:py-1.5"
      >
        {/* Brand + Tablet Drawer Trigger (768~1023px only; mobile uses bottom bar) */}
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setActivePopover(null);
              setDrawerOpen(true);
            }}
            aria-label={tr("mobile.openMenu")}
            className="hidden min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] text-[var(--md-text-2)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)] md:inline-flex lg:hidden"
          >
            <MenuIcon className="h-4 w-4" />
          </button>
          <BrandLogo size="sm" />
          <span className="text-[0.9375rem] font-semibold tracking-apple">Maildock</span>
          {demoMode && demoBannerCollapsed && (
            <button
              type="button"
              onClick={() => setDemoBannerCollapsed(false)}
              aria-label={tr("workspace.demoBannerExpand")}
              title={tr("workspace.demoBannerExpand")}
              style={{
                borderColor: "var(--md-warn-border)",
                backgroundColor: "var(--md-warn-bg)",
                color: "var(--md-warn-text)",
              }}
              className="md-hit-target inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border px-2.5 py-0.5 text-[0.6875rem] font-semibold transition hover:opacity-90 md:min-h-[28px] md:min-w-0 md:px-2"
            >
              {tr("workspace.demoBannerBadge")}
            </button>
          )}
        </div>

        {/* Global Cross-Account FTS5 Search */}
        <div
          className={`relative order-3 w-full md:order-2 md:block md:max-w-2xl md:flex-1 ${
            mobilePane === "reader" ? "hidden md:block" : ""
          }`}
        >
          <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--md-text-3)]" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={tr("workspace.searchPlaceholder")}
            className="min-h-[44px] w-full rounded-[10px] border border-[var(--md-border)] bg-[var(--md-surface)] py-1.5 pl-9 pr-12 text-[0.8125rem] text-[var(--md-text)] outline-none transition focus:border-[var(--md-accent)] md:min-h-[34px]"
          />
          {searchInput ? (
            <button
              type="button"
              onClick={() => setSearchInput("")}
              className="absolute right-0.5 top-1/2 inline-flex min-h-[44px] min-w-[44px] -translate-y-1/2 items-center justify-center rounded-[10px] text-[var(--md-text-3)] transition hover:text-[var(--md-text)] md:right-1 md:min-h-[28px] md:min-w-[28px]"
              aria-label={tr("workspace.clearSearch")}
            >
              <CloseIcon className="h-3.5 w-3.5" />
            </button>
          ) : (
            <kbd className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-[var(--md-border)] px-1.5 py-0.5 font-mono text-[0.6875rem] leading-none text-[var(--md-text-3)] md:inline-block">
              /
            </kbd>
          )}
        </div>

        {/* Right Controls: Minimal Apple Mail 3-Control Cluster (Sync + Compose + Account/Workbench Menu) */}
        <div className="flex shrink-0 items-center gap-1 md:order-3 md:gap-1.5">
          {/* 1. Icon-only Sync button */}
          <button
            type="button"
            onClick={() => void handleSyncAll()}
            title={syncSummaryLabel}
            aria-label={syncSummaryLabel}
            className="relative inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-[var(--md-text-2)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)] active:scale-[0.96] md:h-8 md:w-8 md:min-h-[32px] md:min-w-[32px]"
          >
            <RefreshIcon
              className={`h-4 w-4 ${syncing ? "animate-spin text-[var(--md-accent)]" : ""}`}
            />
            {hasSyncError && !syncing && (
              <span
                aria-hidden="true"
                style={{ backgroundColor: "var(--md-danger-fill)" }}
                className="absolute right-2 top-2 h-2 w-2 rounded-full ring-2 ring-[var(--md-surface)] md:right-1 md:top-1"
              />
            )}
          </button>

          {/* 2. Icon-only Compose primary button (md+; mobile uses bottom bar primary compose) */}
          <button
            type="button"
            onClick={() => {
              setActivePopover(null);
              openComposeNew();
            }}
            title={tr("workspace.composeBtn")}
            aria-label={tr("workspace.composeLabel")}
            className="hidden h-8 w-8 min-h-[32px] min-w-[32px] items-center justify-center rounded-[10px] bg-[var(--md-primary)] text-[var(--md-primary-fg)] transition hover:bg-[var(--md-primary-hover)] active:scale-[0.96] md:inline-flex"
          >
            <ComposeIcon className="h-4 w-4" />
          </button>

          {/* 3. Minimal Circular Avatar / Workbench Menu Popover (Portaled solid surface, zero glass-on-glass) */}
          <div className="relative">
            <button
              ref={accountMenuTriggerRef}
              type="button"
              aria-haspopup="menu"
              aria-expanded={accountMenuOpen}
              aria-label={tr("workspace.accountMenuAria")}
              title={
                initialAuthMode === "online"
                  ? `${tr("workspace.currentUserTitle")}${userDisplayName}`
                  : tr("workspace.accountMenuAria")
              }
              onClick={() =>
                setActivePopover((prev) => (prev === "account" ? null : "account"))
              }
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full transition active:scale-[0.96] md:h-8 md:w-8 md:min-h-[32px] md:min-w-[32px]"
            >
              {initialAuthMode === "online" ? (
                <span
                  className={`inline-flex h-8 w-8 items-center justify-center rounded-full border text-[0.75rem] font-semibold transition ${
                    accountMenuOpen
                      ? "border-[var(--md-accent)] bg-[var(--md-selected)] text-[var(--md-text)]"
                      : "border-[var(--md-border)] bg-[var(--md-surface)] text-[var(--md-text)] hover:bg-[var(--md-hover)]"
                  }`}
                >
                  {userInitial || <UserIcon className="h-4 w-4" />}
                </span>
              ) : (
                <span
                  className={`inline-flex h-8 w-8 items-center justify-center rounded-full transition ${
                    accountMenuOpen
                      ? "bg-[var(--md-selected)] text-[var(--md-accent)]"
                      : "text-[var(--md-text-2)] hover:bg-[var(--md-hover)] hover:text-[var(--md-text)]"
                  }`}
                >
                  <SettingsIcon className="h-4 w-4" />
                </span>
              )}
            </button>

            <AnchoredPopover
              open={accountMenuOpen}
              triggerRef={accountMenuTriggerRef}
              onClose={closeAccountMenu}
              role="menu"
              ariaLabel={tr("workspace.accountMenuAria")}
              widthClassName="w-60"
            >
              {/* Top Status Header */}
              <div className="mb-1 border-b border-[var(--md-border-soft)] px-2.5 py-2">
                {initialAuthMode === "online" ? (
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      <UserIcon className="h-3.5 w-3.5 shrink-0 text-[var(--md-text-3)]" />
                      <span className="truncate text-[0.8125rem] font-semibold text-[var(--md-text)]">
                        {userDisplayName}
                      </span>
                    </div>
                    <div
                      style={{ color: "var(--md-ok-text)" }}
                      className="inline-flex items-center gap-1 text-[0.6875rem] font-medium"
                    >
                      <ShieldCheckIcon className="h-3 w-3 shrink-0" />
                      <span>{tr("workspace.modeOnlineLabel")}</span>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[0.75rem] font-semibold text-[var(--md-text)]">
                      {tr("workspace.modeLocalLabel")}
                    </span>
                    <span className="rounded-full border border-[var(--md-border)] bg-[var(--md-surface-2)] px-2 py-0.5 text-[0.6875rem] font-medium text-[var(--md-text-3)]">
                      LOCAL
                    </span>
                  </div>
                )}
              </div>

              {/* Group 1: Settings, Security Center (online), Manage Accounts */}
              <div className="space-y-0.5">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setActivePopover(null);
                    setSettingsInitialTab("appearance");
                    setSettingsOpen(true);
                  }}
                  className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-[0.75rem] text-[var(--md-text)] transition hover:bg-[var(--md-hover)] md:min-h-[32px]"
                >
                  <span className="flex items-center gap-2">
                    <SettingsIcon className="h-3.5 w-3.5 shrink-0 text-[var(--md-text-2)]" />
                    <span>{tr("workspace.settings")}</span>
                  </span>
                  <kbd className="rounded border border-[var(--md-border)] bg-[var(--md-surface-2)] px-1.5 py-0.5 font-mono text-[0.6875rem] leading-none text-[var(--md-text-3)]">
                    ,
                  </kbd>
                </button>

                {initialAuthMode === "online" && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setActivePopover(null);
                      setSettingsInitialTab("security");
                      setSettingsOpen(true);
                    }}
                    className="flex min-h-[44px] w-full items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-[0.75rem] text-[var(--md-text)] transition hover:bg-[var(--md-hover)] md:min-h-[32px]"
                  >
                    <ShieldCheckIcon className="h-3.5 w-3.5 shrink-0 text-[var(--md-text-2)]" />
                    <span>{tr("workspace.securityCenter")}</span>
                  </button>
                )}

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setActivePopover(null);
                    setEditingAccount(null);
                    setWizardOpen(true);
                  }}
                  className="flex min-h-[44px] w-full items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-[0.75rem] text-[var(--md-text)] transition hover:bg-[var(--md-hover)] md:min-h-[32px]"
                >
                  <MailIcon className="h-3.5 w-3.5 shrink-0 text-[var(--md-text-2)]" />
                  <span>{tr("workspace.manageAccounts")}</span>
                </button>
              </div>

              {/* Group 2: Keyboard Shortcuts */}
              <div className="my-1 border-t border-[var(--md-border-soft)] pt-1">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setActivePopover(null);
                    setShortcutsOpen(true);
                  }}
                  className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-[0.75rem] text-[var(--md-text)] transition hover:bg-[var(--md-hover)] md:min-h-[32px]"
                >
                  <span className="flex items-center gap-2">
                    <KeyboardIcon className="h-3.5 w-3.5 shrink-0 text-[var(--md-text-2)]" />
                    <span>{tr("workspace.shortcutsLabel")}</span>
                  </span>
                  <kbd className="rounded border border-[var(--md-border)] bg-[var(--md-surface-2)] px-1.5 py-0.5 font-mono text-[0.6875rem] leading-none text-[var(--md-text-3)]">
                    ?
                  </kbd>
                </button>
              </div>

              {/* Group 3: Sign Out (Online only, separated destructive action) */}
              {initialAuthMode === "online" && (
                <div className="mt-1 border-t border-[var(--md-border-soft)] pt-1">
                  <button
                    type="button"
                    role="menuitem"
                    disabled={loggingOut}
                    onClick={() => {
                      if (loggingOut) return;
                      setActivePopover(null);
                      setLoggingOut(true);
                      void logoutApi()
                        .catch(() => undefined)
                        .finally(() => {
                          router.replace("/login");
                          router.refresh();
                        });
                    }}
                    style={{ color: "var(--md-danger-text)" }}
                    className="flex min-h-[44px] w-full items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-[0.75rem] font-medium transition hover:bg-[var(--md-danger-bg)] disabled:opacity-50 md:min-h-[32px]"
                  >
                    <LogOutIcon className="h-3.5 w-3.5 shrink-0" />
                    <span>{loggingOut ? tr("workspace.loggingOut") : tr("workspace.logout")}</span>
                  </button>
                </div>
              )}
            </AnchoredPopover>
          </div>
        </div>
      </header>

      {/* Collapsible Demo Sandbox Banner (WCAG >= 4.5:1 across all 8 themes) */}
      {demoMode && !demoBannerCollapsed && (
        <div
          role="status"
          style={{
            borderColor: "var(--md-warn-border)",
            backgroundColor: "var(--md-warn-bg)",
            color: "var(--md-warn-text)",
          }}
          className="z-20 flex shrink-0 items-center justify-between gap-2 border-b px-3.5 py-1.5 text-[0.75rem] font-medium"
        >
          <div className="flex min-w-0 items-center gap-2">
            <InfoCircleIcon className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{tr("workspace.demoBannerText")}</span>
          </div>
          <button
            type="button"
            onClick={() => setDemoBannerCollapsed(true)}
            aria-label={tr("workspace.demoBannerCollapse")}
            title={tr("workspace.demoBannerCollapse")}
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg transition hover:opacity-80 md:min-h-[28px] md:min-w-[28px]"
          >
            <CloseIcon className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Main 3-Pane Workbench (Desktop >= 1024px) / 2-Pane + Drawer (Tablet 768~1023px) / 1-Pane Switcher (Mobile < 768px) */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Navigation Sidebar (212px / xl:224px, desktop >= 1024px, Regular Liquid Glass) */}
        <aside
          aria-label={tr("workspace.sidebarNavAria")}
          className="md-glass-sidebar hidden h-full min-h-0 shrink-0 flex-col overflow-hidden p-2.5 lg:flex lg:w-[212px] xl:w-[224px]"
        >
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain">
            {/* Primary 5 System Mailboxes + Collapsible More Mailboxes */}
            <nav className="space-y-0.5">
              {FOLDER_ITEMS.filter((item) => PRIMARY_FOLDER_IDS.includes(item.id)).map((item) => {
                const Icon = item.icon;
                const active =
                  activeFolder === item.id && !activeCustomFolder && !debouncedQuery.trim();
                const count = getFolderCount(item.id);
                const showCount = shouldShowFolderCount(item.id) && count > 0;
                const isStarred = item.id === "starred";
                const isInbox = item.id === "inbox";
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={active ? "page" : undefined}
                    onClick={() => {
                      setActivePopover(null);
                      setActiveCustomFolder(null);
                      setActiveFolder(item.id);
                      if (item.id === "inbox") setActiveAccountId(null);
                    }}
                    style={{
                      paddingTop: "var(--md-nav-py)",
                      paddingBottom: "var(--md-nav-py)",
                    }}
                    className={`flex min-h-[28px] w-full items-center justify-between rounded-[10px] px-2.5 text-[0.8125rem] transition ${
                      active
                        ? "bg-[var(--md-selected)] font-semibold text-[var(--md-text)]"
                        : "text-[var(--md-text-2)] hover:bg-[var(--md-hover)] hover:text-[var(--md-text)]"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <Icon
                        filled={isStarred ? active : undefined}
                        style={isStarred ? { color: "var(--md-star)" } : undefined}
                        className={`h-3.5 w-3.5 shrink-0 ${
                          !isStarred && active ? "text-[var(--md-selected-bar)]" : ""
                        }`}
                      />
                      <span className="truncate">{tr(item.labelKey)}</span>
                    </span>
                    {showCount && (
                      <span
                        className={`shrink-0 tabular-nums text-[0.6875rem] ${
                          isInbox
                            ? active
                              ? "font-semibold text-[var(--md-selected-bar)]"
                              : "font-semibold text-[var(--md-text)]"
                            : active
                              ? "font-semibold text-[var(--md-selected-bar)]"
                              : "text-[var(--md-text-3)]"
                        }`}
                      >
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}

              {/* Collapsible More Mailboxes (Archive / Junk / Trash) */}
              <div className="pt-1">
                <button
                  type="button"
                  aria-expanded={effectiveSidebarSections.moreMailboxes}
                  aria-controls="sidebar-more-mailboxes"
                  onClick={() => toggleSidebarSection("moreMailboxes")}
                  className="flex min-h-[28px] w-full items-center gap-1 rounded-[10px] px-2 text-left text-[0.6875rem] font-semibold text-[var(--md-text-3)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text-2)]"
                >
                  <ChevronDownIcon
                    className={`h-3 w-3 shrink-0 transition-transform duration-150 ${
                      effectiveSidebarSections.moreMailboxes ? "rotate-0" : "-rotate-90"
                    }`}
                  />
                  <span className="truncate">{tr("workspace.moreMailboxes")}</span>
                </button>

                {effectiveSidebarSections.moreMailboxes && (
                  <div id="sidebar-more-mailboxes" className="mt-0.5 space-y-0.5">
                    {FOLDER_ITEMS.filter((item) => MORE_FOLDER_IDS.includes(item.id)).map(
                      (item) => {
                        const Icon = item.icon;
                        const active =
                          activeFolder === item.id &&
                          !activeCustomFolder &&
                          !debouncedQuery.trim();
                        const count = getFolderCount(item.id);
                        const showCount = shouldShowFolderCount(item.id) && count > 0;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            aria-current={active ? "page" : undefined}
                            onClick={() => {
                              setActivePopover(null);
                              setActiveCustomFolder(null);
                              setActiveFolder(item.id);
                            }}
                            style={{
                              paddingTop: "var(--md-nav-py)",
                              paddingBottom: "var(--md-nav-py)",
                            }}
                            className={`flex min-h-[28px] w-full items-center justify-between rounded-[10px] px-2.5 text-[0.8125rem] transition ${
                              active
                                ? "bg-[var(--md-selected)] font-semibold text-[var(--md-text)]"
                                : "text-[var(--md-text-2)] hover:bg-[var(--md-hover)] hover:text-[var(--md-text)]"
                            }`}
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <Icon
                                className={`h-3.5 w-3.5 shrink-0 ${
                                  active ? "text-[var(--md-selected-bar)]" : ""
                                }`}
                              />
                              <span className="truncate">{tr(item.labelKey)}</span>
                            </span>
                            {showCount && (
                              <span className="shrink-0 tabular-nums text-[0.6875rem] text-[var(--md-text-3)]">
                                {count}
                              </span>
                            )}
                          </button>
                        );
                      }
                    )}
                  </div>
                )}
              </div>
            </nav>

            {/* Collapsible Custom Folders Group */}
            <div className="space-y-1 border-t border-[var(--md-border-soft)] pt-2.5">
              <div className="flex items-center justify-between gap-1">
                <button
                  type="button"
                  aria-expanded={effectiveSidebarSections.folders}
                  aria-controls="sidebar-custom-folders"
                  onClick={handleToggleFoldersSection}
                  className="flex min-h-[28px] min-w-0 flex-1 items-center gap-1 rounded-[6px] px-2 text-left text-[0.6875rem] font-semibold text-[var(--md-text-3)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text-2)]"
                >
                  <ChevronDownIcon
                    className={`h-3 w-3 shrink-0 transition-transform duration-150 ${
                      effectiveSidebarSections.folders ? "rotate-0" : "-rotate-90"
                    }`}
                  />
                  <span className="truncate">{tr("workspace.foldersShort")}</span>
                </button>
                <button
                  type="button"
                  onClick={handleStartCreateFolder}
                  title={tr("workspace.newCustomFolder")}
                  aria-label={tr("workspace.newCustomFolder")}
                  className="inline-flex min-h-[28px] min-w-[28px] shrink-0 items-center justify-center rounded-[6px] text-[var(--md-accent)] transition hover:bg-[var(--md-selected)]"
                >
                  <PlusIcon className="h-3.5 w-3.5" />
                </button>
              </div>

              {effectiveSidebarSections.folders && (
                <div id="sidebar-custom-folders" className="space-y-1">
                  {creatingFolder && (
                    <div className="flex items-center gap-1 px-0.5">
                      <input
                        type="text"
                        value={newFolderName}
                        onChange={(e) => setNewFolderName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            void handleCreateSidebarFolder();
                          } else if (e.key === "Escape") {
                            e.preventDefault();
                            e.stopPropagation();
                            setCreatingFolder(false);
                          }
                        }}
                        placeholder={tr("workspace.customFolderPlaceholder")}
                        className="min-h-[28px] min-w-0 flex-1 rounded-[6px] border border-[var(--md-border)] bg-[var(--md-surface)] px-2 py-1 text-[0.75rem] text-[var(--md-text)] outline-none focus:border-[var(--md-accent)]"
                      />
                      <button
                        type="button"
                        onClick={() => void handleCreateSidebarFolder()}
                        className="min-h-[28px] shrink-0 rounded-[6px] bg-[var(--md-primary)] px-2 text-[0.6875rem] font-medium text-[var(--md-primary-fg)]"
                      >
                        {tr("common.add")}
                      </button>
                    </div>
                  )}

                  {customFolders.length > 0 && (
                    <div className="space-y-0.5">
                      {customFolders.map((folder) => {
                        const active =
                          activeCustomFolder === folder.name && !debouncedQuery.trim();
                        const folderMenuOpen =
                          activePopover !== null &&
                          typeof activePopover === "object" &&
                          activePopover.surface === "desktop" &&
                          activePopover.kind === "sidebar-folder" &&
                          activePopover.folderName === folder.name;
                        return (
                          <div
                            key={folder.name}
                            data-selected={active ? "true" : undefined}
                            data-menu-open={folderMenuOpen ? "true" : undefined}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              activeDesktopRowTriggerRef.current =
                                sidebarFolderTriggerRefs.current[folder.name] ?? null;
                              setActivePopover({
                                kind: "sidebar-folder",
                                folderName: folder.name,
                                surface: "desktop",
                                point: { x: e.clientX, y: e.clientY },
                              });
                            }}
                            className={`md-sidebar-row group flex min-h-[28px] items-center rounded-[10px] text-[0.8125rem] transition ${
                              active
                                ? "bg-[var(--md-selected)] font-semibold text-[var(--md-text)]"
                                : "text-[var(--md-text-2)] hover:bg-[var(--md-hover)] hover:text-[var(--md-text)]"
                            }`}
                          >
                            <button
                              type="button"
                              aria-current={active ? "page" : undefined}
                              onClick={() => {
                                setActivePopover(null);
                                setActiveCustomFolder(folder.name);
                              }}
                              style={{
                                paddingTop: "var(--md-nav-py)",
                                paddingBottom: "var(--md-nav-py)",
                              }}
                              className="flex min-h-[28px] min-w-0 flex-1 items-center justify-between gap-1.5 pl-2.5 pr-2 text-left"
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <FolderIcon
                                  className={`h-3.5 w-3.5 shrink-0 ${
                                    active ? "text-[var(--md-selected-bar)]" : ""
                                  }`}
                                />
                                <span className="truncate">{folder.name}</span>
                              </span>
                              {folder.count > 0 && (
                                <span className="shrink-0 tabular-nums text-[0.6875rem] text-[var(--md-text-3)]">
                                  {folder.count}
                                </span>
                              )}
                            </button>

                            <button
                              ref={(el) => {
                                sidebarFolderTriggerRefs.current[folder.name] = el;
                              }}
                              type="button"
                              aria-haspopup="menu"
                              aria-expanded={folderMenuOpen}
                              aria-label={tr("workspace.folderActionsAria")}
                              onClick={(e) => {
                                activeDesktopRowTriggerRef.current = e.currentTarget;
                                setActivePopover(
                                  folderMenuOpen
                                    ? null
                                    : {
                                        kind: "sidebar-folder",
                                        folderName: folder.name,
                                        surface: "desktop",
                                      }
                                );
                              }}
                              className="md-sidebar-row-action md-touch-visible inline-flex min-h-[28px] shrink-0 items-center justify-center rounded-[6px] text-[var(--md-text-3)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)]"
                            >
                              <MoreHorizontalIcon className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Collapsible Accounts Group */}
            <div className="space-y-1 border-t border-[var(--md-border-soft)] pt-2.5">
              <div className="flex items-center justify-between gap-1">
                <button
                  type="button"
                  aria-expanded={effectiveSidebarSections.accounts}
                  aria-controls="sidebar-accounts"
                  onClick={() => toggleSidebarSection("accounts")}
                  className="flex min-h-[28px] min-w-0 flex-1 items-center gap-1 rounded-[6px] px-2 text-left text-[0.6875rem] font-semibold text-[var(--md-text-3)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text-2)]"
                >
                  <ChevronDownIcon
                    className={`h-3 w-3 shrink-0 transition-transform duration-150 ${
                      effectiveSidebarSections.accounts ? "rotate-0" : "-rotate-90"
                    }`}
                  />
                  <span className="truncate">{tr("workspace.accountsTitle")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActivePopover(null);
                    setEditingAccount(null);
                    setWizardOpen(true);
                  }}
                  title={tr("workspace.addAccount")}
                  aria-label={tr("workspace.addAccount")}
                  className="inline-flex min-h-[28px] min-w-[28px] shrink-0 items-center justify-center rounded-[6px] text-[var(--md-accent)] transition hover:bg-[var(--md-selected)]"
                >
                  <PlusIcon className="h-3.5 w-3.5" />
                </button>
              </div>

              {effectiveSidebarSections.accounts && (
                <div id="sidebar-accounts">
                  {accounts.length === 0 ? (
                    <button
                      type="button"
                      onClick={() => {
                        setActivePopover(null);
                        setEditingAccount(null);
                        setWizardOpen(true);
                      }}
                      className="w-full rounded-[10px] border border-dashed border-[var(--md-border)] p-2.5 text-left text-[0.75rem] text-[var(--md-text-3)] transition hover:border-[var(--md-accent)] hover:text-[var(--md-text-2)]"
                    >
                      {tr("workspace.noAccountsCard")}
                    </button>
                  ) : (
                    <div className="space-y-0.5">
                      {accounts.map((acc, idx) => {
                        const selected = activeAccountId === acc.id;
                        const hasError = acc.syncStatus === "error";
                        const accountRowMenuOpen =
                          activePopover !== null &&
                          typeof activePopover === "object" &&
                          activePopover.surface === "desktop" &&
                          activePopover.kind === "sidebar-account" &&
                          activePopover.accountId === acc.id;
                        const shortcutTip =
                          idx < 9
                            ? ` · ${tr("workspace.accountShortcutHintPrefix")}${idx + 1}${tr(
                                "workspace.accountShortcutHintSuffix"
                              )}`
                            : "";
                        const accountTitle = `${acc.displayName || acc.email}${shortcutTip}${
                          acc.lastError ? ` · ${acc.lastError}` : ""
                        }`;
                        return (
                          <div
                            key={acc.id}
                            data-selected={selected ? "true" : undefined}
                            data-menu-open={accountRowMenuOpen ? "true" : undefined}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              activeDesktopRowTriggerRef.current =
                                sidebarAccountTriggerRefs.current[acc.id] ?? null;
                              setActivePopover({
                                kind: "sidebar-account",
                                accountId: acc.id,
                                surface: "desktop",
                                point: { x: e.clientX, y: e.clientY },
                              });
                            }}
                            className={`md-sidebar-row group flex min-h-[28px] items-center rounded-[10px] text-[0.8125rem] transition ${
                              selected
                                ? "bg-[var(--md-selected)] font-semibold text-[var(--md-text)]"
                                : "text-[var(--md-text-2)] hover:bg-[var(--md-hover)] hover:text-[var(--md-text)]"
                            }`}
                          >
                            <button
                              type="button"
                              aria-pressed={selected}
                              onClick={() => {
                                setActivePopover(null);
                                setActiveAccountId(selected ? null : acc.id);
                              }}
                              style={{
                                paddingTop: "var(--md-nav-py)",
                                paddingBottom: "var(--md-nav-py)",
                              }}
                              className="flex min-h-[28px] min-w-0 flex-1 items-center justify-between gap-1.5 pl-2.5 pr-2 text-left"
                              title={accountTitle}
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <AccountDot colorKey={acc.badgeColor} isDark={isDark} size={8} />
                                <span className="truncate">{acc.displayName || acc.email}</span>
                              </span>
                              {(hasError || acc.unreadCount > 0) && (
                                <span className="flex shrink-0 items-center gap-1">
                                  {hasError && (
                                    <span
                                      title={acc.lastError || tr("workspace.syncError")}
                                      aria-label={tr("workspace.syncError")}
                                      style={{ color: "var(--md-danger-text)" }}
                                      className="inline-flex items-center"
                                    >
                                      <AlertTriangleIcon className="h-3.5 w-3.5 shrink-0" />
                                    </span>
                                  )}
                                  {acc.unreadCount > 0 && (
                                    <span className="tabular-nums text-[0.6875rem] text-[var(--md-text-3)]">
                                      {acc.unreadCount}
                                    </span>
                                  )}
                                </span>
                              )}
                            </button>

                            <button
                              ref={(el) => {
                                sidebarAccountTriggerRefs.current[acc.id] = el;
                              }}
                              type="button"
                              aria-haspopup="menu"
                              aria-expanded={accountRowMenuOpen}
                              aria-label={tr("workspace.accountActionsAria")}
                              onClick={(e) => {
                                activeDesktopRowTriggerRef.current = e.currentTarget;
                                setActivePopover(
                                  accountRowMenuOpen
                                    ? null
                                    : {
                                        kind: "sidebar-account",
                                        accountId: acc.id,
                                        surface: "desktop",
                                      }
                                );
                              }}
                              className="md-sidebar-row-action md-touch-visible inline-flex min-h-[28px] shrink-0 items-center justify-center rounded-[6px] text-[var(--md-text-3)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)]"
                            >
                              <MoreHorizontalIcon className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Pending Scheduled Sends Indicator */}
            {pendingScheduled.length > 0 && (
              <div className="space-y-1 border-t border-[var(--md-border-soft)] pt-2.5">
                <button
                  type="button"
                  aria-expanded={showScheduledList}
                  aria-controls="sidebar-scheduled-list"
                  onClick={() => setShowScheduledList((v) => !v)}
                  className="flex min-h-[28px] w-full items-center justify-between gap-1.5 rounded-[10px] px-2.5 py-1.5 text-left text-[0.75rem] font-medium text-[var(--md-text)] transition hover:bg-[var(--md-hover)]"
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <ClockIcon className="h-3.5 w-3.5 shrink-0 text-[var(--md-accent)]" />
                    <span className="truncate">
                      {tr("workspace.scheduledBannerPrefix")}
                      {pendingScheduled.length} {tr("workspace.scheduledBannerSuffix")}
                    </span>
                  </span>
                  <ChevronDownIcon
                    className={`h-3 w-3 shrink-0 text-[var(--md-text-3)] transition-transform duration-150 ${
                      showScheduledList ? "rotate-0" : "-rotate-90"
                    }`}
                  />
                </button>

                {showScheduledList && (
                  <div id="sidebar-scheduled-list" className="space-y-1 px-0.5">
                    {pendingScheduled.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-1.5 rounded-[10px] bg-[var(--md-hover)]/60 px-2 py-1.5"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-[0.75rem] font-medium text-[var(--md-text)]">
                            {item.payload.subject || tr("workspace.untitledSubject")}
                          </div>
                          <div className="tabular-nums text-[0.6875rem] text-[var(--md-text-3)]">
                            {new Date(item.sendAt).toLocaleString(
                              locale === "en" ? "en-US" : "zh-CN",
                              {
                                month: "2-digit",
                                day: "2-digit",
                                hour: "2-digit",
                                minute: "2-digit",
                                hour12: false,
                              }
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleCancelScheduledSend(item)}
                          aria-label={tr("common.cancel")}
                          className="inline-flex min-h-[28px] min-w-[28px] shrink-0 items-center justify-center rounded-[6px] text-[var(--md-text-3)] transition hover:text-[var(--md-danger-text)]"
                        >
                          <CloseIcon className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Sidebar Bottom: Apple iCloud-style Compact Storage Meter (no static security card) */}
          <div className="mt-2 shrink-0">
            <StorageMeterCard
              variant="compact"
              refreshToken={storageRefreshToken}
              onOpenStorageSettings={() => {
                setActivePopover(null);
                setSettingsInitialTab("storage");
                setSettingsOpen(true);
              }}
            />
          </div>

          {/* Desktop Sidebar Portaled Row Menus (solid surface, zero clipping, single-popover coordinated) */}
          <AnchoredPopover
            open={desktopPopoverAccount !== null}
            triggerRef={activeDesktopRowTriggerRef}
            anchorPoint={desktopAccountPopover?.point ?? null}
            onClose={closeDesktopRowPopover}
            role="menu"
            ariaLabel={tr("workspace.accountActionsAria")}
            widthClassName="w-48"
          >
            {desktopPopoverAccount && (
              <div className="space-y-0.5">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const targetId = desktopPopoverAccount.id;
                    setActivePopover(null);
                    void handleSyncSingleAccount(targetId);
                  }}
                  className="flex min-h-[32px] w-full items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-[0.75rem] text-[var(--md-text)] transition hover:bg-[var(--md-hover)]"
                >
                  <RefreshIcon className="h-3.5 w-3.5 shrink-0 text-[var(--md-text-2)]" />
                  <span>{tr("workspace.syncAccountNow")}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const targetAcc = desktopPopoverAccount;
                    setActivePopover(null);
                    setEditingAccount(targetAcc);
                    setWizardOpen(true);
                  }}
                  className="flex min-h-[32px] w-full items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-[0.75rem] text-[var(--md-text)] transition hover:bg-[var(--md-hover)]"
                >
                  <SettingsIcon className="h-3.5 w-3.5 shrink-0 text-[var(--md-text-2)]" />
                  <span>{tr("workspace.accountSettingsAndEdit")}</span>
                </button>
              </div>
            )}
          </AnchoredPopover>

          <AnchoredPopover
            open={desktopFolderPopover !== null}
            triggerRef={activeDesktopRowTriggerRef}
            anchorPoint={desktopFolderPopover?.point ?? null}
            onClose={closeDesktopRowPopover}
            role="menu"
            ariaLabel={tr("workspace.folderActionsAria")}
            widthClassName="w-44"
          >
            {desktopFolderPopover && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const folderName = desktopFolderPopover.folderName;
                  setActivePopover(null);
                  void handleDeleteSidebarFolder(folderName);
                }}
                style={{ color: "var(--md-danger-text)" }}
                className="flex min-h-[32px] w-full items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-[0.75rem] font-medium transition hover:bg-[var(--md-danger-bg)]"
              >
                <TrashIcon className="h-3.5 w-3.5 shrink-0" />
                <span>{tr("workspace.deleteFolder")}</span>
              </button>
            )}
          </AnchoredPopover>
        </aside>

        {/* Middle Message List Pane */}
        <MessageListPane
          title={listTitle}
          messages={messages}
          total={totalMessages}
          loading={listLoading}
          selectedId={selectedId}
          checkedIds={checkedIds}
          quickFilter={quickFilter}
          groupMode={groupMode}
          isDark={isDark}
          accountsCount={accounts.length}
          hasAccountFilter={Boolean(activeAccountId)}
          loadingOlder={loadingOlder}
          hasMore={hasMore}
          loadingMore={loadingMore}
          mobileVisible={mobilePane === "list"}
          filterMenuOpen={activePopover === "list-filter"}
          onFilterMenuOpenChange={(open) =>
            setActivePopover((prev) =>
              open ? "list-filter" : prev === "list-filter" ? null : prev
            )
          }
          onClearAccountFilter={() => {
            setActivePopover(null);
            setActiveAccountId(null);
          }}
          onOpenWizard={() => {
            setActivePopover(null);
            setEditingAccount(null);
            setWizardOpen(true);
          }}
          onChangeQuickFilter={setQuickFilter}
          onChangeGroupMode={(mode) => {
            setActivePopover(null);
            setGroupMode(mode);
            setDetail(null);
            setThreadDetail(null);
            setSelectedId(null);
          }}
          onLoadOlder={() => void handleLoadOlder()}
          onLoadMore={() => void handleLoadMore()}
          onSelectMessage={(msg) => void openMessage(msg)}
          onToggleCheck={(id) =>
            setCheckedIds((prev) => {
              const next = new Set(prev);
              if (next.has(id)) next.delete(id);
              else next.add(id);
              return next;
            })
          }
          onToggleCheckAll={() => {
            if (messages.length > 0 && messages.every((m) => checkedIds.has(m.id))) {
              setCheckedIds(new Set());
            } else {
              setCheckedIds(new Set(messages.map((m) => m.id)));
            }
          }}
          onBatchAction={(action) => void handleBatchAction(action)}
          onToggleStar={(msg) => void handleToggleStarInList(msg)}
        />

        {/* Right Reading Pane */}
        <MessageReaderPane
          detail={detail}
          threadDetail={threadDetail}
          loading={detailLoading}
          isDark={isDark}
          customFolders={customFolders}
          quickReplyText={quickReplyText}
          quickReplySending={quickReplySending}
          quickReplyRef={quickReplyRef}
          mobileVisible={mobilePane === "reader"}
          moreMenuOpen={activePopover === "reader-more"}
          onMoreMenuOpenChange={(open) =>
            setActivePopover((prev) =>
              open ? "reader-more" : prev === "reader-more" ? null : prev
            )
          }
          onBackToList={() => {
            setActivePopover(null);
            setMobilePane("list");
          }}
          onNotify={showToast}
          onChangeQuickReply={setQuickReplyText}
          onSendQuickReply={() => void handleSendQuickReply()}
          onExpandReply={(replyAll, targetMsg) =>
            openReplyCompose(replyAll, quickReplyText, targetMsg)
          }
          onForward={(targetMsg) => openForwardCompose(targetMsg)}
          onAction={(act, targetMsg) => void handleDetailAction(act, targetMsg)}
          onSnooze={(until) => void handleSnoozeMessage(until)}
          onMoveCustomFolder={(folder) => void handleMoveCustomFolder(folder)}
          onComposeMailto={openComposeMailto}
          onLoadRemoteImages={() => {
            if (detail) void openMessage(detail, true);
          }}
          onContinueDraft={handleContinueDraft}
        />
      </div>

      {/* Mobile Bottom Navigation Bar (< 768px, list view) */}
      {mobilePane === "list" && (
        <MobileBottomBar
          activeFolder={activeFolder}
          activeAccountId={activeAccountId}
          inboxUnread={folderCounts.inboxUnread}
          drawerOpen={drawerOpen}
          onSelectInbox={() => {
            setActivePopover(null);
            setActiveCustomFolder(null);
            setActiveFolder("inbox");
            setActiveAccountId(null);
            setMobilePane("list");
          }}
          onSelectStarred={() => {
            setActivePopover(null);
            setActiveCustomFolder(null);
            setActiveFolder("starred");
            setMobilePane("list");
          }}
          onOpenCompose={openComposeNew}
          onOpenDrawer={() => {
            setActivePopover(null);
            setDrawerOpen(true);
          }}
          onOpenSettings={() => {
            setActivePopover(null);
            setSettingsInitialTab("appearance");
            setSettingsOpen(true);
          }}
        />
      )}

      {/* Mobile & Tablet Slide-Out Drawer (< 1024px) */}
      <MobileDrawer
        open={drawerOpen}
        onClose={() => {
          setActivePopover(null);
          setDrawerOpen(false);
        }}
        activeFolder={activeFolder}
        activeCustomFolder={activeCustomFolder}
        activeAccountId={activeAccountId}
        hasSearchQuery={Boolean(debouncedQuery.trim())}
        folderItems={FOLDER_ITEMS}
        getFolderCount={getFolderCount}
        customFolders={customFolders}
        creatingFolder={creatingFolder}
        newFolderName={newFolderName}
        onChangeNewFolderName={setNewFolderName}
        onStartCreateFolder={handleStartCreateFolder}
        onCancelCreateFolder={() => setCreatingFolder(false)}
        onCreateCustomFolder={() => void handleCreateSidebarFolder()}
        onSelectCustomFolder={(name) => {
          setActivePopover(null);
          setActiveCustomFolder(name);
          setMobilePane("list");
        }}
        onDeleteCustomFolder={(name) => void handleDeleteSidebarFolder(name)}
        accounts={accounts}
        isDark={isDark}
        pendingScheduled={pendingScheduled}
        showScheduledList={showScheduledList}
        onToggleScheduledList={() => setShowScheduledList((v) => !v)}
        onCancelScheduledSend={(item) => void handleCancelScheduledSend(item)}
        sections={effectiveSidebarSections}
        onToggleMoreMailboxes={() => toggleSidebarSection("moreMailboxes")}
        onToggleFolders={handleToggleFoldersSection}
        onToggleAccounts={() => toggleSidebarSection("accounts")}
        activeRowPopover={
          activePopover !== null &&
          typeof activePopover === "object" &&
          activePopover.surface === "drawer"
            ? (activePopover as DrawerRowPopover)
            : null
        }
        onRowPopoverChange={(next) => setActivePopover(next)}
        storageRefreshToken={storageRefreshToken}
        onSelectFolder={(id) => {
          setActivePopover(null);
          setActiveCustomFolder(null);
          setActiveFolder(id);
          if (id === "inbox") setActiveAccountId(null);
          setMobilePane("list");
        }}
        onSelectAccount={(accountId) => {
          setActivePopover(null);
          setActiveAccountId(accountId);
          setMobilePane("list");
        }}
        onOpenWizard={(editAccount) => {
          setEditingAccount(editAccount);
          setWizardOpen(true);
        }}
        onSyncAccount={(accountId) => void handleSyncSingleAccount(accountId)}
        onOpenStorageSettings={() => {
          setSettingsInitialTab("storage");
          setSettingsOpen(true);
        }}
      />

      {/* Toast Feedback */}
      {toast && (
        <div
          style={
            toast.type === "err"
              ? {
                  borderColor: "var(--md-danger-border)",
                  backgroundColor: "var(--md-danger-fill)",
                  color: "#ffffff",
                  boxShadow: "var(--md-shadow-popover)",
                }
              : {
                  borderColor: "var(--md-border)",
                  backgroundColor: "var(--md-primary)",
                  color: "var(--md-primary-fg)",
                  boxShadow: "var(--md-shadow-popover)",
                }
          }
          className="fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] left-4 right-4 z-50 rounded-[14px] border px-4 py-2.5 text-[0.78125rem] font-medium md:left-auto md:bottom-5 md:right-5"
        >
          {toast.text}
        </div>
      )}

      {/* Modals */}
      <AccountWizardModal
        open={wizardOpen}
        onClose={() => setWizardOpen(false)}
        presets={presets}
        accounts={accounts}
        initialEditAccount={editingAccount}
        isDark={isDark}
        demoMode={demoMode}
        onSaved={async () => {
          await Promise.all([loadAccountsAndPresets(), loadMessages()]);
        }}
      />

      <ComposeModal
        open={composeOpen}
        onClose={() => setComposeOpen(false)}
        accounts={accounts}
        initialData={composeInitial}
        isDark={isDark}
        onSent={async () => {
          showToast(tr("workspace.toastSent"));
          await loadMessages();
        }}
        onScheduled={async () => {
          showToast(tr("workspace.toastScheduledSend"));
          await Promise.all([loadPendingScheduled(), loadMessages()]);
        }}
        onDraftSaved={loadMessages}
      />

      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        authMode={initialAuthMode}
        username={initialUsername}
        accounts={accounts}
        initialTab={settingsInitialTab}
        onOpenAccounts={() => {
          setEditingAccount(null);
          setWizardOpen(true);
        }}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onRulesApplied={() => void loadMessages()}
      />
    </div>
  );
}
