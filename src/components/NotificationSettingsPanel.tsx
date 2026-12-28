"use client";

import { useEffect, useMemo, useState } from "react";
import { ApiRequestError, fetchAccounts, type ClientAccount } from "@/lib/client/api";
import { useMaildockPreferences } from "@/lib/client/preferences";
import {
  DEFAULT_REALTIME_NOTIFICATION_PREFERENCES,
  createNotificationChannelApi,
  deleteNotificationChannelApi,
  fetchNotificationChannelsApi,
  fetchRealtimeNotificationPreferencesApi,
  testNotificationChannelApi,
  updateNotificationChannelApi,
  updateRealtimeNotificationPreferencesApi,
  type RealtimeNotificationPreferences,
} from "@/lib/client/v22-notify-api";
import type { Locale } from "@/lib/themes";
import type { NotificationChannelPublicDto, NotificationProvider } from "@/lib/v22-types";
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  CloseIcon,
  LoaderIcon,
  PlusIcon,
  SendIcon,
  ShieldCheckIcon,
  TrashIcon,
} from "./Icons";

type BrowserPermissionState = "granted" | "denied" | "default" | "unsupported";

interface ProviderPreset {
  id: NotificationProvider;
  labelZh: string;
  labelEn: string;
  descZh: string;
  descEn: string;
  defaultNameZh: string;
  defaultNameEn: string;
}

const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  {
    id: "bark",
    labelZh: "Bark",
    labelEn: "Bark",
    descZh: "iOS 秒达弹窗推送",
    descEn: "Instant iOS push alerts",
    defaultNameZh: "Bark iOS 通知",
    defaultNameEn: "Bark iOS",
  },
  {
    id: "telegram",
    labelZh: "Telegram",
    labelEn: "Telegram",
    descZh: "Bot 机器人纯文本消息",
    descEn: "Plain-text Bot messages",
    defaultNameZh: "Telegram 机器人",
    defaultNameEn: "Telegram Bot",
  },
  {
    id: "ntfy",
    labelZh: "ntfy",
    labelEn: "ntfy",
    descZh: "开源轻量主题订阅推送",
    descEn: "Self-hosted pub-sub push",
    defaultNameZh: "ntfy 订阅推送",
    defaultNameEn: "ntfy Topic",
  },
  {
    id: "feishu",
    labelZh: "飞书机器人",
    labelEn: "Feishu Bot",
    descZh: "飞书群自定义 Webhook",
    descEn: "Feishu group webhook",
    defaultNameZh: "飞书邮件提醒",
    defaultNameEn: "Feishu Alerts",
  },
  {
    id: "wecom",
    labelZh: "企业微信",
    labelEn: "WeCom Bot",
    descZh: "企微群机器人 Webhook",
    descEn: "WeCom group webhook",
    defaultNameZh: "企业微信提醒",
    defaultNameEn: "WeCom Alerts",
  },
  {
    id: "webhook",
    labelZh: "通用 Webhook",
    labelEn: "Webhook",
    descZh: "自定义 HTTPS JSON 回调",
    descEn: "Signed HTTPS JSON callback",
    defaultNameZh: "自定义 Webhook",
    defaultNameEn: "Custom Webhook",
  },
] as const;

const COPY = {
  "zh-CN": {
    loading: "正在加载通知与实时推送设置…",
    realtimeSectionTitle: "桌面与实时推送",
    browserNotifyTitle: "浏览器桌面通知",
    browserNotifyDesc: "收到新邮件时通过系统通知中心提醒（仅显示发件人与主题）",
    permissionGranted: "已授权",
    permissionDenied: "已拒绝",
    permissionDefault: "未授权",
    permissionUnsupported: "浏览器不支持",
    requestPermissionBtn: "授权通知",
    permissionDeniedHint: "浏览器已拒绝通知权限，请在浏览器站点设置中手动允许。",
    sseTitle: "SSE 实时增量刷新",
    sseDesc: "通过持久事件流即时同步新邮件与发信状态，无需频繁整页刷新",
    imapIdleTitle: "轻量 IMAP IDLE 唤醒",
    imapIdleDesc: "按账号启用低开销退避唤醒检测，进一步降低新邮件到达延迟",
    presetsSectionTitle: "快速添加多渠道通知",
    presetsDesc: "支持加密存储凭据、HTTPS 公网严格防 SSRF 校验及批次合并防轰炸。",
    channelsSectionTitle: "已配置的通知渠道",
    channelsEmpty: "尚未配置外部通知渠道。点击上方任一卡片即可快速接入。",
    addChannelTitle: "新增通知渠道",
    cancelBtn: "取消",
    saveBtn: "保存渠道",
    savingBtn: "保存中…",
    nameLabel: "渠道名称",
    namePlaceholder: "例如：工作邮箱 Bark 提醒",
    accountFilterLabel: "监听账号范围",
    accountFilterAll: "全部启用账号（默认排除垃圾邮件/废纸篓/已发送）",
    cooldownLabel: "防轰炸冷却时间（秒）",
    httpsOnlyNote: "所有外部地址强制仅允许 HTTPS 公网域名，且加密存储于本地 SQLite。",
    barkServerLabel: "Bark 服务地址",
    barkKeyLabel: "Device Key（或直接粘贴完整 Bark URL）",
    barkKeyPlaceholder: "例如：aBcDeFg123456 或 https://api.day.app/xxxx",
    barkSoundLabel: "提示音（可选）",
    barkSoundPlaceholder: "例如：bell / glass",
    tgTokenLabel: "Bot Token",
    tgTokenPlaceholder: "例如：123456789:AAHxxxxxxxxxxxxxxxxxxxx",
    tgChatIdLabel: "Chat ID",
    tgChatIdPlaceholder: "例如：123456789 或 -1001234567890",
    ntfyServerLabel: "ntfy 服务地址",
    ntfyTopicLabel: "Topic 主题名",
    ntfyTopicPlaceholder: "例如：maildock-alerts-private",
    ntfyTokenLabel: "访问令牌 Bearer Token（可选）",
    ntfyTokenPlaceholder: "私有主题可填写 tk_xxxx",
    feishuUrlLabel: "飞书 Webhook 地址",
    feishuUrlPlaceholder: "https://open.feishu.cn/open-apis/bot/v2/hook/...",
    feishuSecretLabel: "签名密钥（可选）",
    feishuSecretPlaceholder: "若机器人开启了签名校验请填写",
    wecomUrlLabel: "企业微信 Webhook 地址",
    wecomUrlPlaceholder: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=...",
    webhookUrlLabel: "HTTPS 回调地址",
    webhookUrlPlaceholder: "https://hooks.example.com/maildock",
    webhookSecretLabel: "HMAC 签名密钥（可选）",
    webhookSecretPlaceholder: "用于生成 X-Maildock-Signature 签名头",
    webhookHeaderLabel: "自定义签名头名称（可选）",
    webhookHeaderPlaceholder: "默认 X-Maildock-Signature",
    testBtn: "测试推送",
    testingBtn: "测试中…",
    deleteBtn: "删除",
    confirmDeleteBtn: "确认删除",
    statusOk: "推送正常",
    statusError: "推送异常",
    statusUntested: "尚未测试",
    lastNotifiedPrefix: "最近推送：",
    createdOk: "通知渠道已加密保存。",
    deletedOk: "通知渠道已删除。",
    testOk: "测试通知发送成功！",
    prefsSaved: "实时推送偏好已更新。",
    errLoadFail: "加载通知设置失败",
    errActionFail: "操作失败，请稍后重试",
  },
  en: {
    loading: "Loading notification and realtime settings…",
    realtimeSectionTitle: "Desktop & Realtime Push",
    browserNotifyTitle: "Browser Desktop Notifications",
    browserNotifyDesc: "Alert via OS notification center on new mail (sender & subject only)",
    permissionGranted: "Granted",
    permissionDenied: "Denied",
    permissionDefault: "Not Requested",
    permissionUnsupported: "Unsupported",
    requestPermissionBtn: "Allow",
    permissionDeniedHint:
      "Notifications are blocked by the browser. Please re-enable them in site settings.",
    sseTitle: "SSE Realtime Stream",
    sseDesc: "Receive lightweight live sync and send updates without manual refreshes",
    imapIdleTitle: "Lightweight IMAP IDLE Wake",
    imapIdleDesc: "Per-account backoff wake coordination for lower new-mail arrival latency",
    presetsSectionTitle: "Quick-Add Notification Channels",
    presetsDesc:
      "Credentials are encrypted at rest with strict HTTPS-only SSRF protection and batch anti-spam.",
    channelsSectionTitle: "Configured Channels",
    channelsEmpty: "No external notification channels configured yet. Pick a preset above to add one.",
    addChannelTitle: "Add Notification Channel",
    cancelBtn: "Cancel",
    saveBtn: "Save Channel",
    savingBtn: "Saving…",
    nameLabel: "Channel Name",
    namePlaceholder: "e.g. Work Inbox Bark Alert",
    accountFilterLabel: "Account Scope",
    accountFilterAll: "All enabled accounts (excludes Junk / Trash / Sent by default)",
    cooldownLabel: "Cooldown Window (seconds)",
    httpsOnlyNote:
      "Endpoints must use public HTTPS domains; secrets are AES-256-GCM encrypted in SQLite.",
    barkServerLabel: "Bark Server URL",
    barkKeyLabel: "Device Key (or full Bark URL)",
    barkKeyPlaceholder: "e.g. aBcDeFg123456 or https://api.day.app/xxxx",
    barkSoundLabel: "Sound (optional)",
    barkSoundPlaceholder: "e.g. bell / glass",
    tgTokenLabel: "Bot Token",
    tgTokenPlaceholder: "e.g. 123456789:AAHxxxxxxxxxxxxxxxxxxxx",
    tgChatIdLabel: "Chat ID",
    tgChatIdPlaceholder: "e.g. 123456789 or -1001234567890",
    ntfyServerLabel: "ntfy Server URL",
    ntfyTopicLabel: "Topic Name",
    ntfyTopicPlaceholder: "e.g. maildock-alerts-private",
    ntfyTokenLabel: "Bearer Token (optional)",
    ntfyTokenPlaceholder: "Optional access token for private topics",
    feishuUrlLabel: "Feishu Webhook URL",
    feishuUrlPlaceholder: "https://open.feishu.cn/open-apis/bot/v2/hook/...",
    feishuSecretLabel: "Signing Secret (optional)",
    feishuSecretPlaceholder: "Required only if signature verification is enabled",
    wecomUrlLabel: "WeCom Webhook URL",
    wecomUrlPlaceholder: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=...",
    webhookUrlLabel: "HTTPS Endpoint URL",
    webhookUrlPlaceholder: "https://hooks.example.com/maildock",
    webhookSecretLabel: "HMAC Signing Secret (optional)",
    webhookSecretPlaceholder: "Used to compute X-Maildock-Signature header",
    webhookHeaderLabel: "Custom Signature Header (optional)",
    webhookHeaderPlaceholder: "Default: X-Maildock-Signature",
    testBtn: "Test Push",
    testingBtn: "Testing…",
    deleteBtn: "Delete",
    confirmDeleteBtn: "Confirm Delete",
    statusOk: "Healthy",
    statusError: "Error",
    statusUntested: "Untested",
    lastNotifiedPrefix: "Last push: ",
    createdOk: "Notification channel encrypted and saved.",
    deletedOk: "Notification channel deleted.",
    testOk: "Test notification delivered successfully.",
    prefsSaved: "Realtime preferences updated.",
    errLoadFail: "Failed to load notification settings",
    errActionFail: "Action failed, please try again",
  },
} as const;

function BellIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.65}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M5.5 8.5C5.5 6 7.5 4 10 4C12.5 4 14.5 6 14.5 8.5V12.5L16.25 14.5H3.75L5.5 12.5V8.5Z" />
      <path d="M8.5 15.5C8.85 16.3 9.4 16.75 10 16.75C10.6 16.75 11.15 16.3 11.5 15.5" />
    </svg>
  );
}

function readBrowserPermission(): BrowserPermissionState {
  if (typeof window === "undefined" || typeof Notification === "undefined") {
    return "unsupported";
  }
  const p = Notification.permission;
  if (p === "granted" || p === "denied" || p === "default") {
    return p;
  }
  return "default";
}

export interface NotificationSettingsPanelProps {
  locale?: Locale;
  accounts?: ClientAccount[];
  demoMode?: boolean;
}

export function NotificationSettingsPanel({
  locale: propLocale,
  accounts: propAccounts,
  demoMode = false,
}: NotificationSettingsPanelProps = {}) {
  const { locale: prefLocale } = useMaildockPreferences();
  const locale: Locale = propLocale ?? prefLocale;
  const t = COPY[locale === "en" ? "en" : "zh-CN"];

  const [prefs, setPrefs] = useState<RealtimeNotificationPreferences>(
    DEFAULT_REALTIME_NOTIFICATION_PREFERENCES
  );
  const [browserPermission, setBrowserPermission] =
    useState<BrowserPermissionState>("default");
  const [channels, setChannels] = useState<NotificationChannelPublicDto[]>([]);
  const [accounts, setAccounts] = useState<ClientAccount[]>(propAccounts ?? []);
  const [loading, setLoading] = useState(true);
  const [savingPrefs, setSavingPrefs] = useState(false);

  // Add form state
  const [addingProvider, setAddingProvider] = useState<NotificationProvider | null>(null);
  const [formName, setFormName] = useState("");
  const [formAccountId, setFormAccountId] = useState("");
  const [formCooldownSec, setFormCooldownSec] = useState("30");
  // Provider-specific fields
  const [barkServerUrl, setBarkServerUrl] = useState("https://api.day.app");
  const [barkDeviceKey, setBarkDeviceKey] = useState("");
  const [barkSound, setBarkSound] = useState("");
  const [tgBotToken, setTgBotToken] = useState("");
  const [tgChatId, setTgChatId] = useState("");
  const [ntfyServerUrl, setNtfyServerUrl] = useState("https://ntfy.sh");
  const [ntfyTopic, setNtfyTopic] = useState("");
  const [ntfyToken, setNtfyToken] = useState("");
  const [feishuUrl, setFeishuUrl] = useState("");
  const [feishuSecret, setFeishuSecret] = useState("");
  const [wecomUrl, setWecomUrl] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [webhookSigHeader, setWebhookSigHeader] = useState("");

  const [savingChannel, setSavingChannel] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const [notice, setNotice] = useState<string | null>(null);
  const [demoNotice, setDemoNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleMutationError = (err: unknown) => {
    const message = err instanceof Error ? err.message : t.errActionFail;
    if (demoMode || (err instanceof ApiRequestError && err.status === 403)) {
      setDemoNotice(message);
      return;
    }
    setError(message);
  };

  useEffect(() => {
    let active = true;
    Promise.all([
      fetchNotificationChannelsApi(),
      fetchRealtimeNotificationPreferencesApi(),
      propAccounts ? Promise.resolve(propAccounts) : fetchAccounts().catch(() => []),
    ])
      .then(([channelList, loadedPrefs, accountList]) => {
        if (!active) return;
        setBrowserPermission(readBrowserPermission());
        setChannels(channelList);
        setPrefs(loadedPrefs);
        setAccounts(accountList);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : t.errLoadFail);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [propAccounts, t.errLoadFail]);

  const providerLabelMap = useMemo(() => {
    const map = new Map<NotificationProvider, string>();
    for (const p of PROVIDER_PRESETS) {
      map.set(p.id, locale === "en" ? p.labelEn : p.labelZh);
    }
    return map;
  }, [locale]);

  const resetFormFields = () => {
    setFormName("");
    setFormAccountId("");
    setFormCooldownSec("30");
    setBarkServerUrl("https://api.day.app");
    setBarkDeviceKey("");
    setBarkSound("");
    setTgBotToken("");
    setTgChatId("");
    setNtfyServerUrl("https://ntfy.sh");
    setNtfyTopic("");
    setNtfyToken("");
    setFeishuUrl("");
    setFeishuSecret("");
    setWecomUrl("");
    setWebhookUrl("");
    setWebhookSecret("");
    setWebhookSigHeader("");
  };

  const openPresetForm = (preset: ProviderPreset) => {
    setError(null);
    setNotice(null);
    resetFormFields();
    setAddingProvider(preset.id);
    setFormName(locale === "en" ? preset.defaultNameEn : preset.defaultNameZh);
  };

  const updatePrefToggle = async (patch: Partial<RealtimeNotificationPreferences>) => {
    if (savingPrefs) return;
    setError(null);
    setDemoNotice(null);
    setNotice(null);
    setSavingPrefs(true);
    try {
      const updated = await updateRealtimeNotificationPreferencesApi(patch);
      setPrefs(updated);
      setNotice(t.prefsSaved);
    } catch (err) {
      handleMutationError(err);
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleRequestBrowserPermission = async () => {
    if (typeof window === "undefined" || typeof Notification === "undefined") {
      setBrowserPermission("unsupported");
      return;
    }
    setError(null);
    try {
      const result = await Notification.requestPermission();
      setBrowserPermission(result);
      if (result === "granted") {
        await updatePrefToggle({ browserNotificationsEnabled: true });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t.errActionFail);
    }
  };

  const handleToggleBrowserNotifications = async () => {
    const nextEnabled = !prefs.browserNotificationsEnabled;
    if (nextEnabled) {
      const perm = readBrowserPermission();
      setBrowserPermission(perm);
      if (perm === "unsupported") {
        return;
      }
      if (perm === "default") {
        await handleRequestBrowserPermission();
        return;
      }
      if (perm === "denied") {
        setError(t.permissionDeniedHint);
        return;
      }
    }
    await updatePrefToggle({ browserNotificationsEnabled: nextEnabled });
  };

  const buildConfigFromForm = (provider: NotificationProvider): Record<string, unknown> => {
    switch (provider) {
      case "bark": {
        const keyInput = barkDeviceKey.trim();
        const isFullUrl = keyInput.startsWith("https://") || keyInput.startsWith("http://");
        return {
          ...(isFullUrl
            ? { url: keyInput }
            : { serverUrl: barkServerUrl.trim() || "https://api.day.app", deviceKey: keyInput }),
          ...(barkSound.trim() ? { sound: barkSound.trim() } : {}),
          group: "Maildock",
        };
      }
      case "telegram":
        return {
          botToken: tgBotToken.trim(),
          chatId: tgChatId.trim(),
        };
      case "ntfy":
        return {
          serverUrl: ntfyServerUrl.trim() || "https://ntfy.sh",
          topic: ntfyTopic.trim(),
          ...(ntfyToken.trim() ? { token: ntfyToken.trim() } : {}),
        };
      case "feishu":
        return {
          webhookUrl: feishuUrl.trim(),
          ...(feishuSecret.trim() ? { signingSecret: feishuSecret.trim() } : {}),
        };
      case "wecom":
        return {
          webhookUrl: wecomUrl.trim(),
        };
      case "webhook":
        return {
          url: webhookUrl.trim(),
          ...(webhookSecret.trim() ? { secret: webhookSecret.trim() } : {}),
          ...(webhookSigHeader.trim() ? { signatureHeader: webhookSigHeader.trim() } : {}),
        };
    }
  };

  const handleCreateChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addingProvider || savingChannel) return;
    setError(null);
    setDemoNotice(null);
    setNotice(null);
    setSavingChannel(true);
    try {
      const parsedCooldown = Number(formCooldownSec);
      const cooldownSeconds =
        Number.isFinite(parsedCooldown) && parsedCooldown >= 0
          ? Math.min(3600, Math.trunc(parsedCooldown))
          : 30;

      const created = await createNotificationChannelApi({
        name: formName.trim(),
        provider: addingProvider,
        enabled: true,
        config: buildConfigFromForm(addingProvider),
        filters: {
          ...(formAccountId ? { accountIds: [formAccountId] } : {}),
          cooldownSeconds,
        },
      });
      setChannels((prev) => [created, ...prev]);
      setAddingProvider(null);
      resetFormFields();
      setNotice(t.createdOk);
    } catch (err) {
      handleMutationError(err);
    } finally {
      setSavingChannel(false);
    }
  };

  const handleToggleChannel = async (ch: NotificationChannelPublicDto) => {
    if (togglingId) return;
    setError(null);
    setDemoNotice(null);
    setNotice(null);
    setTogglingId(ch.id);
    try {
      const updated = await updateNotificationChannelApi(ch.id, { enabled: !ch.enabled });
      setChannels((prev) => prev.map((item) => (item.id === ch.id ? updated : item)));
    } catch (err) {
      handleMutationError(err);
    } finally {
      setTogglingId(null);
    }
  };

  const handleTestChannel = async (ch: NotificationChannelPublicDto) => {
    if (testingId) return;
    setError(null);
    setDemoNotice(null);
    setNotice(null);
    setTestingId(ch.id);
    try {
      const res = await testNotificationChannelApi(ch.id);
      if (res.channel) {
        setChannels((prev) => prev.map((item) => (item.id === ch.id ? res.channel! : item)));
      }
      if (res.ok) {
        setNotice(`${ch.name}: ${t.testOk}`);
      } else {
        setError(res.error || t.errActionFail);
      }
    } catch (err) {
      handleMutationError(err);
      // Refresh channel status in case lastError was persisted
      fetchNotificationChannelsApi()
        .then((latest) => setChannels(latest))
        .catch(() => undefined);
    } finally {
      setTestingId(null);
    }
  };

  const handleDeleteChannel = async (id: string) => {
    if (deletingId) return;
    setError(null);
    setDemoNotice(null);
    setNotice(null);
    setDeletingId(id);
    try {
      await deleteNotificationChannelApi(id);
      setChannels((prev) => prev.filter((item) => item.id !== id));
      setConfirmDeleteId(null);
      setNotice(t.deletedOk);
    } catch (err) {
      handleMutationError(err);
    } finally {
      setDeletingId(null);
    }
  };

  const permissionBadge = useMemo(() => {
    if (browserPermission === "granted") {
      return {
        label: t.permissionGranted,
        style: {
          borderColor: "var(--md-ok-border)",
          backgroundColor: "var(--md-ok-bg)",
          color: "var(--md-ok-text)",
        },
      };
    }
    if (browserPermission === "denied") {
      return {
        label: t.permissionDenied,
        style: {
          borderColor: "var(--md-danger-border)",
          backgroundColor: "var(--md-danger-bg)",
          color: "var(--md-danger-text)",
        },
      };
    }
    return {
      label:
        browserPermission === "unsupported" ? t.permissionUnsupported : t.permissionDefault,
      style: {
        borderColor: "var(--md-warn-border)",
        backgroundColor: "var(--md-warn-bg)",
        color: "var(--md-warn-text)",
      },
    };
  }, [browserPermission, t]);

  const formatTimestamp = (ms: number | null) =>
    ms
      ? new Date(ms).toLocaleString(locale === "en" ? "en-US" : "zh-CN", {
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        })
      : "--";

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-8 text-[0.8125rem] text-[var(--md-text-3)]">
        <LoaderIcon className="h-4 w-4" />
        <span>{t.loading}</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {demoNotice && (
        <div
          role="status"
          style={{
            borderColor: "var(--md-warn-border)",
            backgroundColor: "var(--md-warn-bg)",
            color: "var(--md-warn-text)",
          }}
          className="flex items-start gap-2 rounded-[14px] border px-3.5 py-2.5 text-[0.75rem]"
        >
          <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 break-words">{demoNotice}</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          style={{
            borderColor: "var(--md-danger-border)",
            backgroundColor: "var(--md-danger-bg)",
            color: "var(--md-danger-text)",
          }}
          className="flex items-start gap-2 rounded-[14px] border px-3.5 py-2.5 text-[0.75rem]"
        >
          <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 break-words">{error}</span>
        </div>
      )}

      {notice && (
        <div
          role="status"
          style={{
            borderColor: "var(--md-ok-border)",
            backgroundColor: "var(--md-ok-bg)",
            color: "var(--md-ok-text)",
          }}
          className="flex items-center gap-2 rounded-[14px] border px-3.5 py-2.5 text-[0.75rem]"
        >
          <CheckCircleIcon className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Top Toggle Group: Browser Desktop Notification + SSE + Lightweight IMAP IDLE */}
      <div>
        <div className="md-inset-section-title">{t.realtimeSectionTitle}</div>
        <div className="md-inset-group">
          <div className="md-inset-row">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[0.8125rem] font-semibold text-[var(--md-text)]">
                  {t.browserNotifyTitle}
                </span>
                <span
                  style={permissionBadge.style}
                  className="inline-flex items-center rounded-full border px-2 py-0.5 text-[0.6875rem] font-semibold"
                >
                  {permissionBadge.label}
                </span>
              </div>
              <p className="mt-0.5 text-[0.75rem] text-[var(--md-text-3)]">
                {t.browserNotifyDesc}
              </p>
              {browserPermission === "denied" && (
                <p className="mt-1 text-[0.6875rem] text-[var(--md-danger-text)]">
                  {t.permissionDeniedHint}
                </p>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {browserPermission === "default" && (
                <button
                  type="button"
                  onClick={handleRequestBrowserPermission}
                  className="inline-flex min-h-[44px] items-center rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-3 text-[0.75rem] font-medium text-[var(--md-text)] transition hover:bg-[var(--md-hover)] md:min-h-[30px]"
                >
                  {t.requestPermissionBtn}
                </button>
              )}
              <button
                type="button"
                role="switch"
                aria-checked={
                  prefs.browserNotificationsEnabled && browserPermission === "granted"
                }
                aria-label={t.browserNotifyTitle}
                disabled={savingPrefs || browserPermission === "unsupported"}
                onClick={handleToggleBrowserNotifications}
                className="md-switch disabled:opacity-50"
              />
            </div>
          </div>

          <div className="md-inset-row">
            <div className="min-w-0 flex-1">
              <div className="text-[0.8125rem] font-semibold text-[var(--md-text)]">
                {t.sseTitle}
              </div>
              <p className="mt-0.5 text-[0.75rem] text-[var(--md-text-3)]">{t.sseDesc}</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={prefs.sseEnabled}
              aria-label={t.sseTitle}
              disabled={savingPrefs}
              onClick={() => updatePrefToggle({ sseEnabled: !prefs.sseEnabled })}
              className="md-switch disabled:opacity-50"
            />
          </div>

          <div className="md-inset-row">
            <div className="min-w-0 flex-1">
              <div className="text-[0.8125rem] font-semibold text-[var(--md-text)]">
                {t.imapIdleTitle}
              </div>
              <p className="mt-0.5 text-[0.75rem] text-[var(--md-text-3)]">{t.imapIdleDesc}</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={prefs.imapIdleEnabled}
              aria-label={t.imapIdleTitle}
              disabled={savingPrefs}
              onClick={() => updatePrefToggle({ imapIdleEnabled: !prefs.imapIdleEnabled })}
              className="md-switch disabled:opacity-50"
            />
          </div>
        </div>
      </div>

      {/* Quick-Add 6 Provider Preset Cards */}
      <div>
        <div className="md-inset-section-title">{t.presetsSectionTitle}</div>
        <p className="mb-2.5 px-3.5 text-[0.75rem] text-[var(--md-text-2)]">{t.presetsDesc}</p>
        <div className="md-inset-group p-3.5">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {PROVIDER_PRESETS.map((preset) => {
              const selected = addingProvider === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => openPresetForm(preset)}
                  aria-pressed={selected}
                  className={`flex min-h-[56px] flex-col items-start justify-between rounded-[10px] border p-2.5 text-left transition active:scale-[0.98] ${
                    selected
                      ? "border-[var(--md-selected-bar)] bg-[var(--md-selected)]"
                      : "border-[var(--md-border)] bg-[var(--md-bg)] hover:bg-[var(--md-hover)]"
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-1">
                    <span className="text-[0.8125rem] font-semibold text-[var(--md-text)]">
                      {locale === "en" ? preset.labelEn : preset.labelZh}
                    </span>
                    <PlusIcon className="h-3.5 w-3.5 shrink-0 text-[var(--md-text-3)]" />
                  </div>
                  <span className="mt-1 text-[0.6875rem] text-[var(--md-text-3)]">
                    {locale === "en" ? preset.descEn : preset.descZh}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Add Channel Form */}
      {addingProvider && (
        <form onSubmit={handleCreateChannel} className="md-inset-group p-4 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BellIcon className="h-4 w-4 text-[var(--md-accent)]" />
              <h3 className="text-[0.8125rem] font-semibold text-[var(--md-text)]">
                {t.addChannelTitle} · {providerLabelMap.get(addingProvider)}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => {
                setAddingProvider(null);
                resetFormFields();
              }}
              aria-label={t.cancelBtn}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] text-[var(--md-text-3)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)] md:min-h-[30px] md:min-w-[30px]"
            >
              <CloseIcon className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-[0.75rem] font-medium text-[var(--md-text-2)]">
                {t.nameLabel}
              </span>
              <input
                type="text"
                required
                maxLength={80}
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                placeholder={t.namePlaceholder}
                className="w-full min-h-[40px] rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-1.5 text-[0.8125rem] text-[var(--md-text)] placeholder:text-[var(--md-text-3)]"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[0.75rem] font-medium text-[var(--md-text-2)]">
                {t.cooldownLabel}
              </span>
              <input
                type="number"
                min={0}
                max={3600}
                value={formCooldownSec}
                onChange={(e) => setFormCooldownSec(e.target.value)}
                className="w-full min-h-[40px] rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-1.5 text-[0.8125rem] tabular-nums text-[var(--md-text)]"
              />
            </label>
          </div>

          {addingProvider === "bark" && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-[0.75rem] font-medium text-[var(--md-text-2)]">
                  {t.barkServerLabel}
                </span>
                <input
                  type="url"
                  value={barkServerUrl}
                  onChange={(e) => setBarkServerUrl(e.target.value)}
                  placeholder="https://api.day.app"
                  className="w-full min-h-[40px] rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-1.5 text-[0.8125rem] text-[var(--md-text)]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[0.75rem] font-medium text-[var(--md-text-2)]">
                  {t.barkSoundLabel}
                </span>
                <input
                  type="text"
                  maxLength={64}
                  value={barkSound}
                  onChange={(e) => setBarkSound(e.target.value)}
                  placeholder={t.barkSoundPlaceholder}
                  className="w-full min-h-[40px] rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-1.5 text-[0.8125rem] text-[var(--md-text)]"
                />
              </label>
              <label className="block space-y-1 sm:col-span-2">
                <span className="text-[0.75rem] font-medium text-[var(--md-text-2)]">
                  {t.barkKeyLabel}
                </span>
                <input
                  type="password"
                  required
                  value={barkDeviceKey}
                  onChange={(e) => setBarkDeviceKey(e.target.value)}
                  placeholder={t.barkKeyPlaceholder}
                  autoComplete="off"
                  className="w-full min-h-[40px] rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-1.5 font-mono text-[0.75rem] text-[var(--md-text)]"
                />
              </label>
            </div>
          )}

          {addingProvider === "telegram" && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-[0.75rem] font-medium text-[var(--md-text-2)]">
                  {t.tgTokenLabel}
                </span>
                <input
                  type="password"
                  required
                  value={tgBotToken}
                  onChange={(e) => setTgBotToken(e.target.value)}
                  placeholder={t.tgTokenPlaceholder}
                  autoComplete="off"
                  className="w-full min-h-[40px] rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-1.5 font-mono text-[0.75rem] text-[var(--md-text)]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[0.75rem] font-medium text-[var(--md-text-2)]">
                  {t.tgChatIdLabel}
                </span>
                <input
                  type="text"
                  required
                  value={tgChatId}
                  onChange={(e) => setTgChatId(e.target.value)}
                  placeholder={t.tgChatIdPlaceholder}
                  className="w-full min-h-[40px] rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-1.5 font-mono text-[0.75rem] text-[var(--md-text)]"
                />
              </label>
            </div>
          )}

          {addingProvider === "ntfy" && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-[0.75rem] font-medium text-[var(--md-text-2)]">
                  {t.ntfyServerLabel}
                </span>
                <input
                  type="url"
                  value={ntfyServerUrl}
                  onChange={(e) => setNtfyServerUrl(e.target.value)}
                  placeholder="https://ntfy.sh"
                  className="w-full min-h-[40px] rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-1.5 text-[0.8125rem] text-[var(--md-text)]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[0.75rem] font-medium text-[var(--md-text-2)]">
                  {t.ntfyTopicLabel}
                </span>
                <input
                  type="text"
                  required
                  value={ntfyTopic}
                  onChange={(e) => setNtfyTopic(e.target.value)}
                  placeholder={t.ntfyTopicPlaceholder}
                  className="w-full min-h-[40px] rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-1.5 font-mono text-[0.75rem] text-[var(--md-text)]"
                />
              </label>
              <label className="block space-y-1 sm:col-span-2">
                <span className="text-[0.75rem] font-medium text-[var(--md-text-2)]">
                  {t.ntfyTokenLabel}
                </span>
                <input
                  type="password"
                  value={ntfyToken}
                  onChange={(e) => setNtfyToken(e.target.value)}
                  placeholder={t.ntfyTokenPlaceholder}
                  autoComplete="off"
                  className="w-full min-h-[40px] rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-1.5 font-mono text-[0.75rem] text-[var(--md-text)]"
                />
              </label>
            </div>
          )}

          {addingProvider === "feishu" && (
            <div className="space-y-3">
              <label className="block space-y-1">
                <span className="text-[0.75rem] font-medium text-[var(--md-text-2)]">
                  {t.feishuUrlLabel}
                </span>
                <input
                  type="url"
                  required
                  value={feishuUrl}
                  onChange={(e) => setFeishuUrl(e.target.value)}
                  placeholder={t.feishuUrlPlaceholder}
                  className="w-full min-h-[40px] rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-1.5 font-mono text-[0.75rem] text-[var(--md-text)]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[0.75rem] font-medium text-[var(--md-text-2)]">
                  {t.feishuSecretLabel}
                </span>
                <input
                  type="password"
                  value={feishuSecret}
                  onChange={(e) => setFeishuSecret(e.target.value)}
                  placeholder={t.feishuSecretPlaceholder}
                  autoComplete="off"
                  className="w-full min-h-[40px] rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-1.5 font-mono text-[0.75rem] text-[var(--md-text)]"
                />
              </label>
            </div>
          )}

          {addingProvider === "wecom" && (
            <label className="block space-y-1">
              <span className="text-[0.75rem] font-medium text-[var(--md-text-2)]">
                {t.wecomUrlLabel}
              </span>
              <input
                type="url"
                required
                value={wecomUrl}
                onChange={(e) => setWecomUrl(e.target.value)}
                placeholder={t.wecomUrlPlaceholder}
                className="w-full min-h-[40px] rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-1.5 font-mono text-[0.75rem] text-[var(--md-text)]"
              />
            </label>
          )}

          {addingProvider === "webhook" && (
            <div className="space-y-3">
              <label className="block space-y-1">
                <span className="text-[0.75rem] font-medium text-[var(--md-text-2)]">
                  {t.webhookUrlLabel}
                </span>
                <input
                  type="url"
                  required
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  placeholder={t.webhookUrlPlaceholder}
                  className="w-full min-h-[40px] rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-1.5 font-mono text-[0.75rem] text-[var(--md-text)]"
                />
              </label>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-[0.75rem] font-medium text-[var(--md-text-2)]">
                    {t.webhookSecretLabel}
                  </span>
                  <input
                    type="password"
                    value={webhookSecret}
                    onChange={(e) => setWebhookSecret(e.target.value)}
                    placeholder={t.webhookSecretPlaceholder}
                    autoComplete="off"
                    className="w-full min-h-[40px] rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-1.5 font-mono text-[0.75rem] text-[var(--md-text)]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[0.75rem] font-medium text-[var(--md-text-2)]">
                    {t.webhookHeaderLabel}
                  </span>
                  <input
                    type="text"
                    value={webhookSigHeader}
                    onChange={(e) => setWebhookSigHeader(e.target.value)}
                    placeholder={t.webhookHeaderPlaceholder}
                    className="w-full min-h-[40px] rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-1.5 font-mono text-[0.75rem] text-[var(--md-text)]"
                  />
                </label>
              </div>
            </div>
          )}

          {accounts.length > 0 && (
            <label className="block space-y-1">
              <span className="text-[0.75rem] font-medium text-[var(--md-text-2)]">
                {t.accountFilterLabel}
              </span>
              <select
                value={formAccountId}
                onChange={(e) => setFormAccountId(e.target.value)}
                className="w-full min-h-[40px] rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-1.5 text-[0.8125rem] text-[var(--md-text)]"
              >
                <option value="">{t.accountFilterAll}</option>
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.displayName ? `${acc.displayName} (${acc.email})` : acc.email}
                  </option>
                ))}
              </select>
            </label>
          )}

          <div className="flex items-center gap-2 rounded-[10px] border border-[var(--md-border-soft)] bg-[var(--md-bg)] px-3 py-2 text-[0.6875rem] text-[var(--md-text-2)]">
            <ShieldCheckIcon className="h-3.5 w-3.5 shrink-0 text-[var(--md-ok-icon)]" />
            <span>{t.httpsOnlyNote}</span>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setAddingProvider(null);
                resetFormFields();
              }}
              className="inline-flex min-h-[44px] items-center rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-3.5 text-[0.8125rem] font-medium text-[var(--md-text)] transition hover:bg-[var(--md-hover)] md:min-h-[34px]"
            >
              {t.cancelBtn}
            </button>
            <button
              type="submit"
              disabled={savingChannel}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] bg-[var(--md-primary)] px-4 text-[0.8125rem] font-semibold text-[var(--md-primary-fg)] transition hover:bg-[var(--md-primary-hover)] disabled:opacity-60 md:min-h-[34px]"
            >
              {savingChannel && <LoaderIcon className="h-3.5 w-3.5" />}
              <span>{savingChannel ? t.savingBtn : t.saveBtn}</span>
            </button>
          </div>
        </form>
      )}

      {/* Existing Channels List */}
      <div>
        <div className="md-inset-section-title">{t.channelsSectionTitle}</div>
        <div className="md-inset-group">
          {channels.length === 0 ? (
            <div className="px-4 py-6 text-center text-[0.8125rem] text-[var(--md-text-3)]">
              {t.channelsEmpty}
            </div>
          ) : (
            channels.map((ch) => {
              const isTesting = testingId === ch.id;
              const isDeleting = deletingId === ch.id;
              const isConfirmingDelete = confirmDeleteId === ch.id;
              const statusBadgeStyle =
                ch.lastStatus === "ok"
                  ? {
                      borderColor: "var(--md-ok-border)",
                      backgroundColor: "var(--md-ok-bg)",
                      color: "var(--md-ok-text)",
                    }
                  : ch.lastStatus === "error"
                    ? {
                        borderColor: "var(--md-danger-border)",
                        backgroundColor: "var(--md-danger-bg)",
                        color: "var(--md-danger-text)",
                      }
                    : {
                        borderColor: "var(--md-border)",
                        backgroundColor: "var(--md-bg)",
                        color: "var(--md-text-3)",
                      };
              const statusText =
                ch.lastStatus === "ok"
                  ? t.statusOk
                  : ch.lastStatus === "error"
                    ? t.statusError
                    : t.statusUntested;

              return (
                <div
                  key={ch.id}
                  className="md-inset-row flex-col items-stretch gap-2.5 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-[0.8125rem] font-semibold text-[var(--md-text)]">
                        {ch.name}
                      </span>
                      <span className="rounded-full border border-[var(--md-border)] bg-[var(--md-bg)] px-2 py-0.5 text-[0.6875rem] font-medium text-[var(--md-text-2)]">
                        {providerLabelMap.get(ch.provider) ?? ch.provider}
                      </span>
                      <span
                        style={statusBadgeStyle}
                        className="rounded-full border px-2 py-0.5 text-[0.6875rem] font-semibold"
                      >
                        {statusText}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[0.75rem] text-[var(--md-text-3)]">
                      {ch.endpointSummary && (
                        <span className="truncate font-mono text-[0.6875rem]">
                          {ch.endpointSummary}
                        </span>
                      )}
                      {ch.lastNotifiedAt && (
                        <span className="tabular-nums text-[0.6875rem]">
                          {t.lastNotifiedPrefix}
                          {formatTimestamp(ch.lastNotifiedAt)}
                        </span>
                      )}
                    </div>

                    {ch.lastError && (
                      <p className="break-words text-[0.6875rem] text-[var(--md-danger-text)]">
                        {ch.lastError}
                      </p>
                    )}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isTesting}
                      onClick={() => handleTestChannel(ch)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-3 text-[0.75rem] font-medium text-[var(--md-text)] transition hover:bg-[var(--md-hover)] disabled:opacity-50 md:min-h-[30px]"
                    >
                      {isTesting ? (
                        <LoaderIcon className="h-3.5 w-3.5" />
                      ) : (
                        <SendIcon className="h-3.5 w-3.5 text-[var(--md-accent)]" />
                      )}
                      <span>{isTesting ? t.testingBtn : t.testBtn}</span>
                    </button>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={ch.enabled}
                      aria-label={ch.name}
                      disabled={togglingId === ch.id}
                      onClick={() => handleToggleChannel(ch)}
                      className="md-switch disabled:opacity-50"
                    />

                    {isConfirmingDelete ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => handleDeleteChannel(ch.id)}
                          className="inline-flex min-h-[44px] items-center rounded-[10px] bg-[var(--md-danger-fill)] px-2.5 text-[0.75rem] font-semibold text-white transition hover:opacity-90 disabled:opacity-60 md:min-h-[30px]"
                        >
                          {t.confirmDeleteBtn}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="inline-flex min-h-[44px] items-center rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 text-[0.75rem] text-[var(--md-text-2)] transition hover:bg-[var(--md-hover)] md:min-h-[30px]"
                        >
                          {t.cancelBtn}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(ch.id)}
                        aria-label={`${t.deleteBtn} ${ch.name}`}
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] text-[var(--md-text-3)] transition hover:border-[var(--md-danger-border)] hover:bg-[var(--md-danger-bg)] hover:text-[var(--md-danger-text)] md:min-h-[30px] md:min-w-[30px]"
                      >
                        <TrashIcon className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
