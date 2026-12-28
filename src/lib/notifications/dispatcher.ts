import crypto from "node:crypto";
import { isDemoMode } from "@/lib/demo-mode";
import { logger } from "@/lib/logger";
import { publishRealtimeEvent } from "@/lib/realtime/event-bus";
import type { NotificationChannelPublicDto, NotificationProvider } from "@/lib/v22-types";
import {
  DEFAULT_CHANNEL_COOLDOWN_SECONDS,
  getNotificationChannelWithSecret,
  listEnabledNotificationChannelsWithSecrets,
  recordNotificationChannelStatus,
  type BarkChannelConfig,
  type ExtendedNotificationFilters,
  type FeishuChannelConfig,
  type NotificationChannelConfig,
  type NotificationChannelInternalRecord,
  type NtfyChannelConfig,
  type TelegramChannelConfig,
  type WebhookChannelConfig,
  type WecomChannelConfig,
} from "./channel-service";
import {
  NotificationSsrfError,
  safeNotificationFetch,
  sanitizeNotificationError,
  type SafeNotificationFetchOptions,
} from "./ssrf-guard";

export const DEFAULT_EXCLUDED_FOLDER_ROLES = new Set(["junk", "trash", "sent", "drafts"]);

export interface NotificationMailItem {
  messageId: string;
  accountId: string;
  accountEmail?: string;
  folderRole: string;
  senderName: string;
  senderAddress: string;
  subject: string;
  receivedAt: number;
  isRead?: boolean;
  isStarred?: boolean;
}

export interface BuiltNotificationRequest {
  url: string;
  method: "POST";
  headers: Record<string, string>;
  body: string;
}

export interface DispatchNotificationsOptions extends SafeNotificationFetchOptions {
  nowMs?: number;
  channels?: NotificationChannelInternalRecord[];
  bypassCooldown?: boolean;
}

export interface DispatchNotificationsReport {
  skipped: boolean;
  reason?: string;
  evaluatedChannels: number;
  sent: number;
  failed: number;
  skippedCooldown: number;
  skippedFilter: number;
}

export interface TestNotificationResult {
  ok: boolean;
  statusCode?: number;
  error?: string;
  ssrfBlocked?: boolean;
  notFound?: boolean;
  channel?: NotificationChannelPublicDto | null;
}

const GLOBAL_COOLDOWN_KEY = "__maildockNotificationCooldowns";
const GLOBAL_INFLIGHT_KEY = "__maildockNotificationInFlight";

function getCooldownMap(): Map<string, number> {
  const g = globalThis as unknown as Record<string, Map<string, number> | undefined>;
  if (!g[GLOBAL_COOLDOWN_KEY]) {
    g[GLOBAL_COOLDOWN_KEY] = new Map();
  }
  return g[GLOBAL_COOLDOWN_KEY]!;
}

function getInFlightChannelSet(): Set<string> {
  const g = globalThis as unknown as Record<string, Set<string> | undefined>;
  if (!g[GLOBAL_INFLIGHT_KEY]) {
    g[GLOBAL_INFLIGHT_KEY] = new Set();
  }
  return g[GLOBAL_INFLIGHT_KEY]!;
}

export function resetNotificationCooldownsForTest(): void {
  getCooldownMap().clear();
  getInFlightChannelSet().clear();
}

function formatSenderLabel(item: NotificationMailItem): string {
  const name = item.senderName.trim();
  const addr = item.senderAddress.trim();
  if (name && addr && name.toLowerCase() !== addr.toLowerCase()) {
    return `${name} <${addr}>`;
  }
  return name || addr || "未知发件人";
}

function sanitizeLineText(input: string, maxLen = 140): string {
  const cleaned = input.replace(/[\r\n\0\t]+/g, " ").trim();
  if (!cleaned) return "(无主题)";
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

function isWithinQuietHours(
  quietHours: ExtendedNotificationFilters["quietHours"],
  nowMs: number
): boolean {
  if (!quietHours?.enabled) return false;
  const parseMinutes = (hhmm: string): number | null => {
    const parts = hhmm.split(":");
    const h = Number(parts[0]);
    const m = Number(parts[1]);
    if (!Number.isInteger(h) || !Number.isInteger(m)) return null;
    return h * 60 + m;
  };
  const startMin = parseMinutes(quietHours.start);
  const endMin = parseMinutes(quietHours.end);
  if (startMin === null || endMin === null || startMin === endMin) return false;

  const d = new Date(nowMs);
  const curMin = d.getHours() * 60 + d.getMinutes();

  if (startMin < endMin) {
    return curMin >= startMin && curMin < endMin;
  }
  // Overnight window, e.g. 23:00 -> 07:00
  return curMin >= startMin || curMin < endMin;
}

export function filterNotificationItemsForChannel(
  items: NotificationMailItem[],
  filters: ExtendedNotificationFilters,
  nowMs: number = Date.now()
): NotificationMailItem[] {
  if (items.length === 0) return [];
  if (isWithinQuietHours(filters.quietHours, nowMs)) {
    return [];
  }

  const allowedAccounts =
    filters.accountIds && filters.accountIds.length > 0
      ? new Set(filters.accountIds)
      : null;
  const allowedFolders =
    filters.folderRoles && filters.folderRoles.length > 0
      ? new Set(filters.folderRoles.map((r) => r.toLowerCase()))
      : null;
  const allowlist = (filters.senderAllowlist ?? [])
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const blocklist = (filters.senderBlocklist ?? [])
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const keywords = (filters.subjectKeywords ?? [])
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean);

  return items.filter((item) => {
    const role = (item.folderRole || "inbox").toLowerCase();
    // Always exclude junk/trash/sent/drafts by default unless explicitly opted in via folderRoles
    // (junk is strictly never notified to avoid spam bursts)
    if (role === "junk") {
      return false;
    }
    if (allowedFolders) {
      if (!allowedFolders.has(role)) return false;
    } else if (DEFAULT_EXCLUDED_FOLDER_ROLES.has(role)) {
      return false;
    }

    if (allowedAccounts && !allowedAccounts.has(item.accountId)) {
      return false;
    }
    if (filters.onlyUnread && item.isRead) {
      return false;
    }
    if (filters.onlyStarred && !item.isStarred) {
      return false;
    }

    const senderHaystack = `${item.senderName} ${item.senderAddress}`.toLowerCase();
    if (blocklist.length > 0 && blocklist.some((b) => senderHaystack.includes(b))) {
      return false;
    }
    if (allowlist.length > 0 && !allowlist.some((a) => senderHaystack.includes(a))) {
      return false;
    }

    if (keywords.length > 0) {
      const subjectLower = (item.subject || "").toLowerCase();
      if (!keywords.some((kw) => subjectLower.includes(kw))) {
        return false;
      }
    }

    return true;
  });
}

export function buildNotificationSummaryText(items: NotificationMailItem[]): {
  title: string;
  body: string;
} {
  if (items.length === 1) {
    const item = items[0]!;
    const sender = sanitizeLineText(formatSenderLabel(item), 100);
    const subject = sanitizeLineText(item.subject, 140);
    return {
      title: "Maildock 新邮件",
      body: `发件人: ${sender}\n主题: ${subject}`,
    };
  }

  const title = `Maildock 收到 ${items.length} 封新邮件`;
  const previewLines = items.slice(0, 3).map((item, idx) => {
    const sender = sanitizeLineText(formatSenderLabel(item), 64);
    const subject = sanitizeLineText(item.subject, 80);
    return `${idx + 1}. ${sender} · ${subject}`;
  });
  if (items.length > 3) {
    previewLines.push(`… 其余 ${items.length - 3} 封新邮件`);
  }
  return {
    title,
    body: previewLines.join("\n"),
  };
}

function computeFeishuSign(timestampSec: string, secret: string): string {
  const stringToSign = `${timestampSec}\n${secret}`;
  return crypto.createHmac("sha256", stringToSign).digest("base64");
}

/**
 * Constructs the outbound HTTPS request for any of the 6 native notification providers.
 * Pure function so payloads can be exhaustively unit-tested without network I/O.
 */
export function buildNotificationRequest(
  provider: NotificationProvider,
  config: NotificationChannelConfig,
  items: NotificationMailItem[],
  options: { nowMs?: number; isTest?: boolean } = {}
): BuiltNotificationRequest {
  const nowMs = options.nowMs ?? Date.now();
  const { title, body } = options.isTest
    ? {
        title: "Maildock 测试通知",
        body: "这是一条来自 Maildock 通知中心的安全测试推送，配置已生效。",
      }
    : buildNotificationSummaryText(items);

  switch (provider) {
    case "bark": {
      const cfg = config as BarkChannelConfig;
      const base = cfg.serverUrl.replace(/\/+$/, "");
      const payload: Record<string, string> = {
        title,
        body,
        group: cfg.group || "Maildock",
      };
      if (cfg.sound) {
        payload.sound = cfg.sound;
      }
      return {
        url: `${base}/${encodeURIComponent(cfg.deviceKey)}`,
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
        },
        body: JSON.stringify(payload),
      };
    }

    case "telegram": {
      const cfg = config as TelegramChannelConfig;
      // Plain text ONLY: intentionally omit parse_mode to prevent HTML/Markdown injection
      const payload = {
        chat_id: cfg.chatId,
        text: `${title}\n${body}`,
        disable_web_page_preview: true,
      };
      return {
        url: `https://api.telegram.org/bot${cfg.botToken}/sendMessage`,
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
        },
        body: JSON.stringify(payload),
      };
    }

    case "ntfy": {
      const cfg = config as NtfyChannelConfig;
      const base = cfg.serverUrl.replace(/\/+$/, "");
      const headers: Record<string, string> = {
        "Content-Type": "text/plain; charset=utf-8",
        Title: options.isTest ? "Maildock Test Notification" : "Maildock New Mail",
        Priority: cfg.priority || "default",
      };
      if (cfg.token) {
        headers.Authorization = `Bearer ${cfg.token}`;
      }
      return {
        url: `${base}/${encodeURIComponent(cfg.topic)}`,
        method: "POST",
        headers,
        body: `${title}\n${body}`,
      };
    }

    case "feishu": {
      const cfg = config as FeishuChannelConfig;
      const payload: Record<string, unknown> = {
        msg_type: "text",
        content: {
          text: `${title}\n${body}`,
        },
      };
      if (cfg.signingSecret) {
        const timestamp = String(Math.floor(nowMs / 1000));
        payload.timestamp = timestamp;
        payload.sign = computeFeishuSign(timestamp, cfg.signingSecret);
      }
      return {
        url: cfg.webhookUrl,
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
        },
        body: JSON.stringify(payload),
      };
    }

    case "wecom": {
      const cfg = config as WecomChannelConfig;
      const payload = {
        msg_type: "text",
        text: {
          content: `${title}\n${body}`,
        },
      };
      return {
        url: cfg.webhookUrl,
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
        },
        body: JSON.stringify(payload),
      };
    }

    case "webhook": {
      const cfg = config as WebhookChannelConfig;
      const primary = items[0];
      // Privacy-preserving payload: NEVER include email textBody, rawHtmlBody, or snippet
      const basePayload: Record<string, unknown> = options.isTest
        ? {
            event: "mail.test",
            accountId: "test",
            sender: "Maildock",
            subject: "Maildock 安全测试通知",
            receivedAt: nowMs,
          }
        : {
            event: "mail.received",
            accountId: primary?.accountId ?? "",
            sender: primary ? sanitizeLineText(formatSenderLabel(primary), 120) : "",
            subject:
              items.length === 1 && primary
                ? sanitizeLineText(primary.subject, 160)
                : `${items.length} 封新邮件（含 ${sanitizeLineText(primary?.subject ?? "", 100)}）`,
            receivedAt: primary?.receivedAt ?? nowMs,
            ...(items.length > 1
              ? {
                  count: items.length,
                  items: items.slice(0, 10).map((it) => ({
                    accountId: it.accountId,
                    sender: sanitizeLineText(formatSenderLabel(it), 120),
                    subject: sanitizeLineText(it.subject, 160),
                    receivedAt: it.receivedAt,
                  })),
                }
              : {}),
          };

      const bodyStr = JSON.stringify(basePayload);
      const headers: Record<string, string> = {
        "Content-Type": "application/json; charset=utf-8",
        "X-Maildock-Event": options.isTest ? "mail.test" : "mail.received",
      };

      if (cfg.secret) {
        const tsSec = String(Math.floor(nowMs / 1000));
        const sig = crypto
          .createHmac("sha256", cfg.secret)
          .update(`${tsSec}.${bodyStr}`, "utf8")
          .digest("hex");
        headers["X-Maildock-Timestamp"] = tsSec;
        headers[cfg.signatureHeader || "X-Maildock-Signature"] = `sha256=${sig}`;
      }

      return {
        url: cfg.url,
        method: "POST",
        headers,
        body: bodyStr,
      };
    }
  }
}

/**
 * Dispatches new mail notifications across all enabled channels with filtering,
 * batch coalescing, per-channel cooldown anti-spam, and strict SSRF guard.
 */
export async function dispatchNewMailNotifications(
  items: NotificationMailItem[],
  options: DispatchNotificationsOptions = {}
): Promise<DispatchNotificationsReport> {
  if (isDemoMode()) {
    return {
      skipped: true,
      reason: "demo_mode",
      evaluatedChannels: 0,
      sent: 0,
      failed: 0,
      skippedCooldown: 0,
      skippedFilter: 0,
    };
  }

  if (items.length === 0) {
    return {
      skipped: true,
      reason: "no_items",
      evaluatedChannels: 0,
      sent: 0,
      failed: 0,
      skippedCooldown: 0,
      skippedFilter: 0,
    };
  }

  const nowMs = options.nowMs ?? Date.now();
  const channels = options.channels ?? listEnabledNotificationChannelsWithSecrets();
  if (channels.length === 0) {
    return {
      skipped: false,
      evaluatedChannels: 0,
      sent: 0,
      failed: 0,
      skippedCooldown: 0,
      skippedFilter: 0,
    };
  }

  const cooldownMap = getCooldownMap();
  const inFlightSet = getInFlightChannelSet();
  let sent = 0;
  let failed = 0;
  let skippedCooldown = 0;
  let skippedFilter = 0;

  await Promise.allSettled(
    channels.map(async (channel) => {
      if (!channel.enabled) {
        skippedFilter += 1;
        return;
      }

      const matched = filterNotificationItemsForChannel(items, channel.filters, nowMs);
      if (matched.length === 0) {
        skippedFilter += 1;
        return;
      }

      const cooldownSec =
        typeof channel.filters.cooldownSeconds === "number"
          ? channel.filters.cooldownSeconds
          : DEFAULT_CHANNEL_COOLDOWN_SECONDS;
      const cooldownMs = cooldownSec * 1000;
      const prevCooldownAt = cooldownMap.get(channel.id);

      // Atomically prevent concurrent duplicate pushes on the same channel before any await
      if (inFlightSet.has(channel.id)) {
        skippedCooldown += 1;
        return;
      }

      if (
        !options.bypassCooldown &&
        cooldownMs > 0 &&
        prevCooldownAt !== undefined &&
        nowMs - prevCooldownAt < cooldownMs
      ) {
        skippedCooldown += 1;
        return;
      }

      // Reserve in-flight lock and cooldown slot up front; roll back cooldown on failure
      inFlightSet.add(channel.id);
      cooldownMap.set(channel.id, nowMs);

      const reqSpec = buildNotificationRequest(channel.provider, channel.config, matched, {
        nowMs,
        isTest: false,
      });

      try {
        const res = await safeNotificationFetch(
          reqSpec.url,
          {
            method: reqSpec.method,
            headers: reqSpec.headers,
            body: reqSpec.body,
          },
          {
            lookupFn: options.lookupFn,
            fetchFn: options.fetchFn,
            httpsRequestFn: options.httpsRequestFn,
            timeoutMs: options.timeoutMs,
          }
        );

        if (!res.ok) {
          throw new Error(`通知服务端返回 HTTP ${res.status}`);
        }

        sent += 1;
        if (!options.channels) {
          recordNotificationChannelStatus(channel.id, {
            lastStatus: "ok",
            lastError: null,
            lastNotifiedAt: nowMs,
          });
        }
      } catch (err) {
        // Roll back reserved cooldown timestamp so failed pushes do not lock out retries
        if (prevCooldownAt === undefined) {
          cooldownMap.delete(channel.id);
        } else {
          cooldownMap.set(channel.id, prevCooldownAt);
        }
        failed += 1;
        const safeErr = sanitizeNotificationError(err);
        logger.warn("Notification dispatch failed", {
          channelId: channel.id,
          provider: channel.provider,
          error: safeErr,
        });
        if (!options.channels) {
          recordNotificationChannelStatus(channel.id, {
            lastStatus: "error",
            lastError: safeErr,
          });
        }
      } finally {
        inFlightSet.delete(channel.id);
      }
    })
  );

  if (sent > 0) {
    publishRealtimeEvent({
      type: "notification",
      delta: sent,
      ts: nowMs,
    });
  }

  return {
    skipped: false,
    evaluatedChannels: channels.length,
    sent,
    failed,
    skippedCooldown,
    skippedFilter,
  };
}

/**
 * Sends a single safe test notification for the specified channel ID and persists
 * `lastStatus` / redacted `lastError` in SQLite.
 */
export async function sendTestNotificationForChannel(
  channelId: string,
  options: SafeNotificationFetchOptions & { nowMs?: number } = {}
): Promise<TestNotificationResult> {
  if (isDemoMode()) {
    return {
      ok: false,
      error: "演示沙箱模式已禁用通知测试推送。",
    };
  }

  const record = getNotificationChannelWithSecret(channelId);
  if (!record) {
    return {
      ok: false,
      notFound: true,
      error: "通知渠道不存在",
    };
  }

  const nowMs = options.nowMs ?? Date.now();
  const reqSpec = buildNotificationRequest(record.provider, record.config, [], {
    nowMs,
    isTest: true,
  });

  try {
    const res = await safeNotificationFetch(
      reqSpec.url,
      {
        method: reqSpec.method,
        headers: reqSpec.headers,
        body: reqSpec.body,
      },
      {
        lookupFn: options.lookupFn,
        fetchFn: options.fetchFn,
        httpsRequestFn: options.httpsRequestFn,
        timeoutMs: options.timeoutMs,
      }
    );

    if (!res.ok) {
      const errMsg = `远端服务返回 HTTP ${res.status}`;
      const updated = recordNotificationChannelStatus(record.id, {
        lastStatus: "error",
        lastError: errMsg,
      });
      return {
        ok: false,
        statusCode: res.status,
        error: errMsg,
        channel: updated,
      };
    }

    const updated = recordNotificationChannelStatus(record.id, {
      lastStatus: "ok",
      lastError: null,
      lastNotifiedAt: nowMs,
    });
    return {
      ok: true,
      statusCode: res.status,
      channel: updated,
    };
  } catch (err) {
    const safeErr = sanitizeNotificationError(err);
    const updated = recordNotificationChannelStatus(record.id, {
      lastStatus: "error",
      lastError: safeErr,
    });
    return {
      ok: false,
      ssrfBlocked: err instanceof NotificationSsrfError,
      error: safeErr,
      channel: updated,
    };
  }
}
