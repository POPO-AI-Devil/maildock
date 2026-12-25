"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Archive,
  FileEdit,
  Inbox,
  Keyboard,
  Lock,
  LogOut,
  Mail,
  Moon,
  PenSquare,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings2,
  Star,
  Sun,
  Trash2,
  User,
  X,
} from "lucide-react";
import {
  batchMessagesApi,
  deleteMessageApi,
  fetchAccounts,
  fetchMessageDetailApi,
  fetchMessagesApi,
  fetchPresets,
  logoutApi,
  patchMessageApi,
  sendMessageJsonApi,
  syncAccountApi,
  syncAllApi,
  type ClientAccount,
  type ClientMessageDetail,
  type ClientMessageSummary,
  type FolderCounts,
} from "@/lib/client/api";
import { useMaildockTheme } from "@/lib/client/theme";
import type { MailProviderPreset } from "@/lib/presets";
import { AccountDot } from "./AccountBadge";
import { AccountWizardModal } from "./AccountWizardModal";
import { ComposeModal, type ComposeInitialData } from "./ComposeModal";
import { MessageListPane, type ListQuickFilter } from "./MessageListPane";
import { MessageReaderPane } from "./MessageReaderPane";
import { ShortcutsModal } from "./ShortcutsModal";

type ViewFolder = "inbox" | "starred" | "sent" | "drafts" | "archive" | "trash";

const FOLDER_ITEMS: Array<{
  id: ViewFolder;
  label: string;
  icon: typeof Inbox;
}> = [
  { id: "inbox", label: "统一收件箱", icon: Inbox },
  { id: "starred", label: "已加星标", icon: Star },
  { id: "sent", label: "已发送", icon: Send },
  { id: "drafts", label: "本地草稿", icon: FileEdit },
  { id: "archive", label: "归档", icon: Archive },
  { id: "trash", label: "回收站", icon: Trash2 },
];

export function MaildockWorkspace({
  initialAuthMode = "local",
  initialUsername = null,
}: {
  initialAuthMode?: "local" | "online";
  initialUsername?: string | null;
} = {}) {
  // Theme state (Light Paper default + Graphite Dark toggle persisted in localStorage)
  const router = useRouter();
  const { isDark, toggleTheme } = useMaildockTheme();
  const [loggingOut, setLoggingOut] = useState(false);

  // Navigation & filter state
  const [activeFolder, setActiveFolder] = useState<ViewFolder>("inbox");
  const [activeAccountId, setActiveAccountId] = useState<string | null>(null);
  const [quickFilter, setQuickFilter] = useState<ListQuickFilter>("all");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");

  // Data state
  const [presets, setPresets] = useState<MailProviderPreset[]>([]);
  const [accounts, setAccounts] = useState<ClientAccount[]>([]);
  const [messages, setMessages] = useState<ClientMessageSummary[]>([]);
  const [totalMessages, setTotalMessages] = useState(0);
  const [folderCounts, setFolderCounts] = useState<FolderCounts>({
    inboxUnread: 0,
    starred: 0,
    drafts: 0,
    sent: 0,
    archive: 0,
    trash: 0,
  });

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ClientMessageDetail | null>(null);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());

  // Loading & feedback state
  const [listLoading, setListLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [toast, setToast] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Quick reply state
  const [quickReplyText, setQuickReplyText] = useState("");
  const [quickReplySending, setQuickReplySending] = useState(false);

  // Modals
  const [wizardOpen, setWizardOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<ClientAccount | null>(null);
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeInitial, setComposeInitial] = useState<ComposeInitialData | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const quickReplyRef = useRef<HTMLTextAreaElement>(null);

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
      showToast(err instanceof Error ? err.message : "加载账号配置失败", "err");
    }
  }, [showToast]);

  const loadMessages = useCallback(async () => {
    try {
      const data = await fetchMessagesApi({
        q: debouncedQuery || undefined,
        accountId: activeAccountId || undefined,
        folder: debouncedQuery.trim() ? "all" : activeFolder,
        unreadOnly: quickFilter === "unread",
        hasAttachments: quickFilter === "attachments",
      });
      setMessages(data.messages);
      setTotalMessages(data.total);
      setFolderCounts(data.folderCounts);
      setCheckedIds(new Set());
    } catch (err) {
      showToast(err instanceof Error ? err.message : "加载邮件列表失败", "err");
    } finally {
      setListLoading(false);
    }
  }, [activeAccountId, activeFolder, debouncedQuery, quickFilter, showToast]);

  useEffect(() => {
    let active = true;
    Promise.all([fetchPresets(), fetchAccounts()])
      .then(([presetList, accList]) => {
        if (!active) return;
        setPresets(presetList);
        setAccounts(accList);
      })
      .catch((err) => {
        if (active) showToast(err instanceof Error ? err.message : "加载账号配置失败", "err");
      });
    return () => {
      active = false;
    };
  }, [showToast]);

  useEffect(() => {
    let active = true;
    fetchMessagesApi({
      q: debouncedQuery || undefined,
      accountId: activeAccountId || undefined,
      folder: debouncedQuery.trim() ? "all" : activeFolder,
      unreadOnly: quickFilter === "unread",
      hasAttachments: quickFilter === "attachments",
    })
      .then((data) => {
        if (!active) return;
        setMessages(data.messages);
        setTotalMessages(data.total);
        setFolderCounts(data.folderCounts);
        setCheckedIds(new Set());
      })
      .catch((err) => {
        if (active) showToast(err instanceof Error ? err.message : "加载邮件列表失败", "err");
      })
      .finally(() => {
        if (active) setListLoading(false);
      });
    return () => {
      active = false;
    };
  }, [activeAccountId, activeFolder, debouncedQuery, quickFilter, showToast]);

  const openMessage = useCallback(
    async (msg: ClientMessageSummary, allowRemote = false) => {
      setSelectedId(msg.id);
      setDetailLoading(true);
      setQuickReplyText("");
      try {
        const d = await fetchMessageDetailApi(msg.id, allowRemote);
        setDetail(d);
        if (!msg.isRead) {
          await patchMessageApi(msg.id, { isRead: true });
          setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, isRead: true } : m)));
          setDetail((prev) => (prev && prev.id === msg.id ? { ...prev, isRead: true } : prev));
          void loadAccountsAndPresets();
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : "读取邮件详情失败", "err");
      } finally {
        setDetailLoading(false);
      }
    },
    [loadAccountsAndPresets, showToast]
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
      if (failed.length > 0) {
        showToast(`部分账号同步失败：${failed[0]?.email} (${failed[0]?.error})`, "err");
      } else {
        showToast("所有账号已完成增量同步");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "同步失败", "err");
    } finally {
      setSyncing(false);
    }
  }, [accounts.length, loadAccountsAndPresets, loadMessages, showToast, syncing]);

  const handleSyncSingleAccount = async (id: string) => {
    setSyncing(true);
    try {
      await syncAccountApi(id);
      await Promise.all([loadAccountsAndPresets(), loadMessages()]);
      showToast("账号增量同步完成");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "同步失败", "err");
    } finally {
      setSyncing(false);
    }
  };

  const handleDetailAction = useCallback(
    async (action: { isRead?: boolean; isStarred?: boolean; archive?: boolean; trash?: boolean }) => {
      if (!detail) return;
      try {
        if (action.trash) {
          await deleteMessageApi(detail.id);
          setDetail(null);
          setSelectedId(null);
          showToast(
            detail.folderRole === "trash" || detail.folderRole === "drafts"
              ? "邮件已彻底删除"
              : "已移至回收站"
          );
          await Promise.all([loadMessages(), loadAccountsAndPresets()]);
          return;
        }
        await patchMessageApi(detail.id, {
          isRead: action.isRead,
          isStarred: action.isStarred,
          archive: action.archive,
        });

        if (action.archive) {
          setDetail(null);
          setSelectedId(null);
          showToast("邮件已归档");
          await Promise.all([loadMessages(), loadAccountsAndPresets()]);
          return;
        }

        setDetail((prev) =>
          prev
            ? {
                ...prev,
                isRead: action.isRead ?? prev.isRead,
                isStarred: action.isStarred ?? prev.isStarred,
              }
            : null
        );
        setMessages((prev) =>
          prev.map((m) =>
            m.id === detail.id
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
        showToast(err instanceof Error ? err.message : "操作失败", "err");
      }
    },
    [detail, loadAccountsAndPresets, loadMessages, showToast]
  );

  const openComposeNew = useCallback(() => {
    setComposeInitial({
      mode: "new",
      accountId: activeAccountId || accounts[0]?.id || "",
      to: "",
      subject: "",
      textBody: "",
    });
    setComposeOpen(true);
  }, [accounts, activeAccountId]);

  const openReplyCompose = useCallback(
    (replyAll: boolean, prefillText = "") => {
      if (!detail) return;
      const ccList = replyAll
        ? [
            ...detail.to.map((t) => t.address),
            ...detail.cc.map((c) => c.address),
          ].filter((addr) => addr && addr.toLowerCase() !== detail.accountEmail.toLowerCase())
        : [];
      const subj = detail.subject.startsWith("Re:") ? detail.subject : `Re: ${detail.subject}`;
      const quoted = `\n\n---- 原始邮件 ----\n发件人: ${detail.fromAddress}\n时间: ${new Date(
        detail.dateMs
      ).toLocaleString("zh-CN")}\n\n${detail.textBody}`;

      setComposeInitial({
        mode: replyAll ? "replyAll" : "reply",
        accountId: detail.accountId,
        lockSenderAccount: true,
        to: detail.fromAddress,
        cc: ccList.join(", "),
        subject: subj,
        textBody: `${prefillText}${quoted}`,
        inReplyTo: detail.messageId ?? undefined,
        references: detail.referencesHeader
          ? `${detail.referencesHeader} ${detail.messageId ?? ""}`.trim()
          : detail.messageId ?? undefined,
      });
      setComposeOpen(true);
    },
    [detail]
  );

  const handleContinueDraft = (draftDetail: ClientMessageDetail) => {
    setComposeInitial({
      mode: "draft",
      draftId: draftDetail.id,
      accountId: draftDetail.accountId,
      to: draftDetail.to.map((t) => t.address).join(", "),
      cc: draftDetail.cc.map((c) => c.address).join(", "),
      subject: draftDetail.subject === "(草稿无主题)" ? "" : draftDetail.subject,
      textBody: draftDetail.textBody,
      inReplyTo: draftDetail.inReplyTo ?? undefined,
      references: draftDetail.referencesHeader ?? undefined,
    });
    setComposeOpen(true);
  };

  const handleSendQuickReply = async () => {
    if (!detail || !quickReplyText.trim() || quickReplySending) return;
    setQuickReplySending(true);
    try {
      const subj = detail.subject.startsWith("Re:") ? detail.subject : `Re: ${detail.subject}`;
      await sendMessageJsonApi({
        accountId: detail.accountId,
        to: [detail.fromAddress],
        subject: subj,
        textBody: quickReplyText.trim(),
        inReplyTo: detail.messageId ?? undefined,
        references: detail.referencesHeader
          ? `${detail.referencesHeader} ${detail.messageId ?? ""}`.trim()
          : detail.messageId ?? undefined,
      });
      setQuickReplyText("");
      showToast(`已通过 ${detail.accountEmail} 发送回复`);
      void loadMessages();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "快捷回复发送失败", "err");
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
        setDetail(null);
        setSelectedId(null);
      }
      await Promise.all([loadMessages(), loadAccountsAndPresets()]);
      showToast(`已批量处理 ${ids.length} 封邮件`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "批量处理失败", "err");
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
      showToast(err instanceof Error ? err.message : "星标操作失败", "err");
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
        if (shortcutsOpen) setShortcutsOpen(false);
        else if (composeOpen) setComposeOpen(false);
        else if (wizardOpen) setWizardOpen(false);
        else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        return;
      }

      if (isTyping || wizardOpen || composeOpen) return;

      if (e.key === "/") {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }
      if (e.key === "?") {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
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
    composeOpen,
    detail,
    handleDetailAction,
    messages,
    openComposeNew,
    openMessage,
    selectedId,
    shortcutsOpen,
    wizardOpen,
  ]);

  const listTitle = useMemo(() => {
    if (debouncedQuery.trim()) {
      return `跨账号搜索：“${debouncedQuery.trim()}”`;
    }
    const folderLabel = FOLDER_ITEMS.find((f) => f.id === activeFolder)?.label ?? "收件箱";
    if (activeAccountId) {
      const acc = accounts.find((a) => a.id === activeAccountId);
      return `${acc?.displayName || acc?.email || "账号"} · ${folderLabel}`;
    }
    return folderLabel;
  }, [accounts, activeAccountId, activeFolder, debouncedQuery]);

  const syncSummaryLabel = useMemo(() => {
    if (syncing) return "同步中...";
    const errAcc = accounts.find((a) => a.syncStatus === "error");
    if (errAcc) return "同步异常";
    const latest = accounts.reduce<number | null>(
      (max, a) => (a.lastSyncedAt && (!max || a.lastSyncedAt > max) ? a.lastSyncedAt : max),
      null
    );
    if (!latest) return "点击同步";
    return `已同步 ${new Date(latest).toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    })}`;
  }, [accounts, syncing]);

  const getFolderCount = (id: ViewFolder): number => {
    switch (id) {
      case "inbox":
        return folderCounts.inboxUnread;
      case "starred":
        return folderCounts.starred;
      case "drafts":
        return folderCounts.drafts;
      case "sent":
        return folderCounts.sent;
      case "archive":
        return folderCounts.archive;
      case "trash":
        return folderCounts.trash;
    }
  };

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[var(--md-bg)] text-[var(--md-text)]">
      {/* Top Bar */}
      <header className="flex h-13 shrink-0 items-center justify-between gap-4 border-b border-[var(--md-border)] bg-[var(--md-bg)] px-4">
        {/* Brand */}
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--md-primary-bg)] text-[var(--md-primary-text)]">
            <Mail className="h-4 w-4" />
          </div>
          <span className="text-[15px] font-semibold tracking-tight">Maildock</span>
          <span className="hidden rounded-md border border-[var(--md-border)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--md-text-muted)] sm:inline-block">
            {initialAuthMode === "online" ? "ONLINE" : "LOCAL"}
          </span>
        </div>

        {/* Global Cross-Account FTS5 Search */}
        <div className="relative flex-1 max-w-xl">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--md-text-muted)]" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="跨账号全文搜索中文主题、发件人、正文或附件...（按 / 聚焦）"
            className="w-full rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] py-1.5 pl-9 pr-14 text-[12.5px] outline-none transition focus:border-[var(--md-selected-border)]"
          />
          {searchInput ? (
            <button
              type="button"
              onClick={() => setSearchInput("")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-[var(--md-text-muted)] hover:text-[var(--md-text)]"
              aria-label="清除搜索"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : (
            <kbd className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded border border-[var(--md-border)] px-1.5 py-0.2 text-[10px] font-mono text-[var(--md-text-muted)]">
              /
            </kbd>
          )}
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleSyncAll()}
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--md-border)] bg-[var(--md-surface)] px-3 py-1 text-[12px] text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-subtle)]"
          >
            <RefreshCw className={`h-3 w-3 ${syncing ? "animate-spin text-[var(--md-selected-border)]" : ""}`} />
            <span>{syncSummaryLabel}</span>
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            title={isDark ? "切换极简纸感浅色" : "切换护眼石墨深色"}
            className="rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] p-1.5 text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-subtle)]"
            aria-label="切换主题"
          >
            {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={() => setShortcutsOpen(true)}
            title="键盘快捷键 (?)"
            className="rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] p-1.5 text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-subtle)]"
            aria-label="快捷键帮助"
          >
            <Keyboard className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={openComposeNew}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--md-primary-bg)] px-3.5 py-1.5 text-[12.5px] font-medium text-[var(--md-primary-text)] hover:bg-[var(--md-primary-hover)]"
          >
            <PenSquare className="h-3.5 w-3.5" />
            <span>写信 (C)</span>
          </button>

          {initialAuthMode === "online" && (
            <div className="flex items-center gap-1.5 border-l border-[var(--md-border)] pl-2">
              <span
                className="hidden items-center gap-1 rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-1 text-[12px] text-[var(--md-text-secondary)] md:inline-flex"
                title={`当前登录用户：${initialUsername ?? "admin"}`}
              >
                <User className="h-3.5 w-3.5 text-[var(--md-text-muted)]" />
                <span className="max-w-[110px] truncate font-medium">
                  {initialUsername ?? "admin"}
                </span>
              </span>
              <button
                type="button"
                disabled={loggingOut}
                onClick={() => {
                  if (loggingOut) return;
                  setLoggingOut(true);
                  void logoutApi()
                    .catch(() => undefined)
                    .finally(() => {
                      router.replace("/login");
                      router.refresh();
                    });
                }}
                title="退出登录"
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-1 text-[12px] text-[var(--md-text-secondary)] hover:border-rose-500/40 hover:text-rose-600 dark:hover:text-rose-400 disabled:opacity-50"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>{loggingOut ? "退出中" : "退出登录"}</span>
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Main 3-Pane Workbench */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left Navigation Sidebar (~204px) */}
        <aside className="flex w-[204px] shrink-0 flex-col justify-between border-r border-[var(--md-border)] bg-[var(--md-sidebar)] p-2.5">
          <div className="space-y-4 overflow-y-auto">
            {/* Views */}
            <nav className="space-y-0.5">
              {FOLDER_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeFolder === item.id && !debouncedQuery.trim();
                const count = getFolderCount(item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveFolder(item.id);
                      if (item.id === "inbox") setActiveAccountId(null);
                    }}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[12.5px] transition ${
                      active
                        ? "bg-[var(--md-selected-bg)] font-semibold text-[var(--md-selected-border)]"
                        : "text-[var(--md-text-secondary)] hover:bg-black/5 dark:hover:bg-white/5"
                    }`}
                  >
                    <span className="flex items-center gap-2 truncate">
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {count > 0 && (
                      <span className="text-[11px] tabular-nums opacity-80">{count}</span>
                    )}
                  </button>
                );
              })}
            </nav>

            {/* Accounts Tree */}
            <div className="space-y-1.5 border-t border-[var(--md-border)] pt-3">
              <div className="flex items-center justify-between px-2">
                <span className="text-[11px] font-semibold text-[var(--md-text-muted)]">
                  邮箱账号
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setEditingAccount(null);
                    setWizardOpen(true);
                  }}
                  className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] font-medium text-[var(--md-selected-border)] hover:bg-[var(--md-selected-bg)]"
                >
                  <Plus className="h-3 w-3" />
                  <span>添加</span>
                </button>
              </div>

              {accounts.length === 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setEditingAccount(null);
                    setWizardOpen(true);
                  }}
                  className="w-full rounded-lg border border-dashed border-[var(--md-border)] p-3 text-left text-[11.5px] text-[var(--md-text-muted)] hover:border-[var(--md-selected-border)]"
                >
                  暂无绑定邮箱，点击添加 163 / Gmail / QQ 邮箱
                </button>
              ) : (
                <div className="space-y-0.5">
                  {accounts.map((acc) => {
                    const selected = activeAccountId === acc.id;
                    return (
                      <div
                        key={acc.id}
                        className={`group flex items-center justify-between rounded-lg px-2 py-1.5 text-[12px] transition ${
                          selected
                            ? "bg-[var(--md-selected-bg)] font-semibold text-[var(--md-text)]"
                            : "text-[var(--md-text-secondary)] hover:bg-black/5 dark:hover:bg-white/5"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setActiveAccountId(selected ? null : acc.id)}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                          title={acc.lastError || acc.email}
                        >
                          <AccountDot colorKey={acc.badgeColor} isDark={isDark} size={8} />
                          <span className="truncate">{acc.displayName || acc.email}</span>
                        </button>

                        <div className="flex items-center gap-1 shrink-0">
                          {acc.unreadCount > 0 && (
                            <span className="text-[11px] tabular-nums text-[var(--md-text-muted)]">
                              {acc.unreadCount}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleSyncSingleAccount(acc.id)}
                            title="同步此账号"
                            className="hidden rounded p-0.5 text-[var(--md-text-muted)] hover:text-[var(--md-selected-border)] group-hover:inline-flex"
                          >
                            <RefreshCw className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingAccount(acc);
                              setWizardOpen(true);
                            }}
                            title="账号设置"
                            className="hidden rounded p-0.5 text-[var(--md-text-muted)] hover:text-[var(--md-text)] group-hover:inline-flex"
                          >
                            <Settings2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Local encryption footer */}
          <div className="mt-2 flex items-center gap-1.5 rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-2 text-[10.5px] text-[var(--md-text-muted)]">
            <Lock className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
            <span className="leading-tight">
              {initialAuthMode === "online"
                ? "凭据 AES-256-GCM 加密 · 密钥隔离 · 会话鉴权保护"
                : "凭据本地 AES-256-GCM 加密 · 密钥隔离 · 仅本机访问"}
            </span>
          </div>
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
          isDark={isDark}
          accountsCount={accounts.length}
          hasAccountFilter={Boolean(activeAccountId)}
          onClearAccountFilter={() => setActiveAccountId(null)}
          onOpenWizard={() => {
            setEditingAccount(null);
            setWizardOpen(true);
          }}
          onChangeQuickFilter={setQuickFilter}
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
          loading={detailLoading}
          isDark={isDark}
          quickReplyText={quickReplyText}
          quickReplySending={quickReplySending}
          quickReplyRef={quickReplyRef}
          onChangeQuickReply={setQuickReplyText}
          onSendQuickReply={() => void handleSendQuickReply()}
          onExpandReply={(replyAll) => openReplyCompose(replyAll, quickReplyText)}
          onAction={(act) => void handleDetailAction(act)}
          onLoadRemoteImages={() => {
            if (detail) void openMessage(detail, true);
          }}
          onContinueDraft={handleContinueDraft}
        />
      </div>

      {/* Toast Feedback */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 rounded-lg border px-4 py-2.5 text-[12.5px] font-medium shadow-lg ${
            toast.type === "err"
              ? "border-rose-500/40 bg-rose-600 text-white"
              : "border-[var(--md-border)] bg-[var(--md-primary-bg)] text-[var(--md-primary-text)]"
          }`}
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
          showToast("邮件已发送");
          await loadMessages();
        }}
        onDraftSaved={loadMessages}
      />

      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </div>
  );
}
