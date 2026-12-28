import crypto from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDbContext } from "@/db";
import { notificationChannels, type NotificationChannelRow } from "@/db/schema";
import { decryptSecret, encryptSecret } from "@/lib/security/crypto";
import {
  NOTIFICATION_PROVIDERS,
  isNotificationProvider,
  type NotificationChannelFilters,
  type NotificationChannelPublicDto,
  type NotificationProvider,
} from "@/lib/v22-types";
import { assertSafeNotificationUrl, sanitizeNotificationError } from "./ssrf-guard";

export const MAX_NOTIFICATION_CHANNELS = 30;
export const DEFAULT_CHANNEL_COOLDOWN_SECONDS = 30;
export const TEST_NOTIFY_RATE_LIMIT_WINDOW_MS = 60_000;
export const TEST_NOTIFY_RATE_LIMIT_MAX_REQUESTS = 5;
export const TEST_NOTIFY_GLOBAL_RATE_LIMIT_MAX_REQUESTS = 15;

const SAFE_PATH_SEGMENT_RE = /^[A-Za-z0-9._~-]{1,256}$/;
const TELEGRAM_BOT_TOKEN_RE = /^\d{5,20}:[A-Za-z0-9_-]{20,128}$/;
const TELEGRAM_CHAT_ID_RE = /^-?[A-Za-z0-9_@.-]{1,128}$/;
const SAFE_HEADER_NAME_RE = /^[A-Za-z0-9-]{1,64}$/;
const QUIET_TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export interface BarkChannelConfig {
  serverUrl: string;
  deviceKey: string;
  sound?: string;
  group?: string;
}

export interface TelegramChannelConfig {
  botToken: string;
  chatId: string;
}

export interface NtfyChannelConfig {
  serverUrl: string;
  topic: string;
  token?: string;
  priority?: "min" | "low" | "default" | "high" | "urgent";
}

export interface FeishuChannelConfig {
  webhookUrl: string;
  signingSecret?: string;
}

export interface WecomChannelConfig {
  webhookUrl: string;
}

export interface WebhookChannelConfig {
  url: string;
  secret?: string;
  signatureHeader?: string;
}

export type NotificationChannelConfigMap = {
  bark: BarkChannelConfig;
  telegram: TelegramChannelConfig;
  ntfy: NtfyChannelConfig;
  feishu: FeishuChannelConfig;
  wecom: WecomChannelConfig;
  webhook: WebhookChannelConfig;
};

export type NotificationChannelConfig = NotificationChannelConfigMap[NotificationProvider];

export interface ExtendedNotificationFilters extends NotificationChannelFilters {
  cooldownSeconds?: number;
}

export interface NotificationChannelInternalRecord {
  id: string;
  name: string;
  provider: NotificationProvider;
  enabled: boolean;
  config: NotificationChannelConfig;
  filters: ExtendedNotificationFilters;
  lastStatus: string | null;
  lastError: string | null;
  lastNotifiedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

const filtersSchema = z
  .object({
    accountIds: z.array(z.string().trim().min(1).max(128)).max(50).optional(),
    folderRoles: z.array(z.string().trim().min(1).max(64)).max(20).optional(),
    senderAllowlist: z.array(z.string().trim().min(1).max(254)).max(100).optional(),
    senderBlocklist: z.array(z.string().trim().min(1).max(254)).max(100).optional(),
    subjectKeywords: z.array(z.string().trim().min(1).max(120)).max(50).optional(),
    onlyStarred: z.boolean().optional(),
    onlyUnread: z.boolean().optional(),
    cooldownSeconds: z.coerce.number().int().min(0).max(3600).optional(),
    quietHours: z
      .object({
        enabled: z.boolean(),
        start: z.string().regex(QUIET_TIME_RE, "免打扰开始时间格式须为 HH:MM"),
        end: z.string().regex(QUIET_TIME_RE, "免打扰结束时间格式须为 HH:MM"),
      })
      .optional(),
  })
  .strict();

const barkConfigSchema = z
  .object({
    serverUrl: z.string().trim().max(512).optional(),
    deviceKey: z.string().trim().max(256).optional(),
    url: z.string().trim().max(1024).optional(),
    sound: z.string().trim().max(64).optional(),
    group: z.string().trim().max(64).optional(),
  })
  .superRefine((val, ctx) => {
    if (!val.deviceKey && !val.url) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "请填写 Bark Device Key 或完整的 Bark 推送地址",
      });
    }
  });

const telegramConfigSchema = z.object({
  botToken: z
    .string()
    .trim()
    .regex(TELEGRAM_BOT_TOKEN_RE, "Telegram Bot Token 格式无效"),
  chatId: z
    .string()
    .trim()
    .regex(TELEGRAM_CHAT_ID_RE, "Telegram Chat ID 格式无效"),
});

const ntfyConfigSchema = z.object({
  serverUrl: z.string().trim().max(512).optional(),
  topic: z
    .string()
    .trim()
    .regex(SAFE_PATH_SEGMENT_RE, "ntfy Topic 仅支持字母、数字及 . _ ~ -"),
  token: z.string().trim().max(512).optional(),
  priority: z.enum(["min", "low", "default", "high", "urgent"]).optional(),
});

const feishuConfigSchema = z.object({
  webhookUrl: z.string().trim().min(1, "请填写飞书 Webhook 地址").max(2048),
  signingSecret: z.string().trim().max(256).optional(),
});

const wecomConfigSchema = z.object({
  webhookUrl: z.string().trim().min(1, "请填写企业微信 Webhook 地址").max(2048),
});

const webhookConfigSchema = z.object({
  url: z.string().trim().min(1, "请填写 Webhook 目标地址").max(2048),
  secret: z.string().trim().max(256).optional(),
  signatureHeader: z
    .string()
    .trim()
    .regex(SAFE_HEADER_NAME_RE, "签名请求头仅支持字母、数字和连字符")
    .optional(),
});

const createChannelSchema = z.object({
  name: z.string().trim().min(1, "请填写通知渠道名称").max(80),
  provider: z.enum(NOTIFICATION_PROVIDERS),
  enabled: z.boolean().optional().default(true),
  config: z.record(z.string(), z.unknown()),
  filters: filtersSchema.optional().default({}),
});

const updateChannelSchema = z.object({
  name: z.string().trim().min(1, "通知渠道名称不能为空").max(80).optional(),
  provider: z.enum(NOTIFICATION_PROVIDERS).optional(),
  enabled: z.boolean().optional(),
  config: z.record(z.string(), z.unknown()).optional(),
  filters: filtersSchema.optional(),
});

function buildChannelAad(id: string, provider: NotificationProvider): string {
  return `notification-channel:${id}:${provider}`;
}

function normalizeOriginBase(rawUrl: string): string {
  const parsed = assertSafeNotificationUrl(rawUrl);
  return `${parsed.protocol}//${parsed.host}`;
}

export function normalizeAndValidateChannelConfig(
  provider: NotificationProvider,
  rawConfig: unknown
): NotificationChannelConfig {
  switch (provider) {
    case "bark": {
      const parsed = barkConfigSchema.parse(rawConfig);
      let serverUrl = parsed.serverUrl?.trim() || "https://api.day.app";
      let deviceKey = parsed.deviceKey?.trim() || "";

      if (parsed.url && !deviceKey) {
        const parsedFull = assertSafeNotificationUrl(parsed.url);
        const segments = parsedFull.pathname.split("/").filter(Boolean);
        if (segments.length === 0) {
          throw new Error("Bark 完整地址中缺少 Device Key 路径段");
        }
        deviceKey = decodeURIComponent(segments[segments.length - 1]!);
        const basePath = segments.slice(0, -1).join("/");
        serverUrl = `${parsedFull.protocol}//${parsedFull.host}${basePath ? `/${basePath}` : ""}`;
      }

      const validatedServer = assertSafeNotificationUrl(serverUrl);
      const cleanServer = `${validatedServer.protocol}//${validatedServer.host}${validatedServer.pathname.replace(/\/+$/, "")}`;

      if (!SAFE_PATH_SEGMENT_RE.test(deviceKey)) {
        throw new Error("Bark Device Key 格式无效，仅支持字母、数字及 . _ ~ -");
      }

      return {
        serverUrl: cleanServer,
        deviceKey,
        ...(parsed.sound ? { sound: parsed.sound } : {}),
        group: parsed.group || "Maildock",
      };
    }

    case "telegram": {
      const parsed = telegramConfigSchema.parse(rawConfig);
      // Verify Telegram endpoint satisfies SSRF guard
      assertSafeNotificationUrl("https://api.telegram.org/bot_check/sendMessage");
      return {
        botToken: parsed.botToken,
        chatId: parsed.chatId,
      };
    }

    case "ntfy": {
      const parsed = ntfyConfigSchema.parse(rawConfig);
      const validatedServer = assertSafeNotificationUrl(parsed.serverUrl?.trim() || "https://ntfy.sh");
      const cleanServer = `${validatedServer.protocol}//${validatedServer.host}${validatedServer.pathname.replace(/\/+$/, "")}`;
      return {
        serverUrl: cleanServer,
        topic: parsed.topic,
        ...(parsed.token ? { token: parsed.token } : {}),
        priority: parsed.priority ?? "default",
      };
    }

    case "feishu": {
      const parsed = feishuConfigSchema.parse(rawConfig);
      const validated = assertSafeNotificationUrl(parsed.webhookUrl);
      return {
        webhookUrl: validated.toString(),
        ...(parsed.signingSecret ? { signingSecret: parsed.signingSecret } : {}),
      };
    }

    case "wecom": {
      const parsed = wecomConfigSchema.parse(rawConfig);
      const validated = assertSafeNotificationUrl(parsed.webhookUrl);
      return {
        webhookUrl: validated.toString(),
      };
    }

    case "webhook": {
      const parsed = webhookConfigSchema.parse(rawConfig);
      const validated = assertSafeNotificationUrl(parsed.url);
      return {
        url: validated.toString(),
        ...(parsed.secret ? { secret: parsed.secret } : {}),
        ...(parsed.signatureHeader ? { signatureHeader: parsed.signatureHeader } : {}),
      };
    }
  }
}

/**
 * Generates a strictly redacted endpoint summary for display in the UI.
 * NEVER reveals Bark device keys, Telegram bot tokens, ntfy topics/tokens,
 * Feishu/WeCom webhook keys, query strings, or signing secrets.
 */
export function maskEndpointSummary(
  provider: NotificationProvider,
  config: NotificationChannelConfig
): string {
  try {
    switch (provider) {
      case "bark": {
        const cfg = config as BarkChannelConfig;
        return `${normalizeOriginBase(cfg.serverUrl)}/****`;
      }
      case "telegram": {
        const cfg = config as TelegramChannelConfig;
        const tail = cfg.chatId.length > 4 ? cfg.chatId.slice(-4) : "****";
        return `https://api.telegram.org/bot**** (chat ****${tail})`;
      }
      case "ntfy": {
        const cfg = config as NtfyChannelConfig;
        return `${normalizeOriginBase(cfg.serverUrl)}/****`;
      }
      case "feishu": {
        const cfg = config as FeishuChannelConfig;
        return `${normalizeOriginBase(cfg.webhookUrl)}/****`;
      }
      case "wecom": {
        const cfg = config as WecomChannelConfig;
        return `${normalizeOriginBase(cfg.webhookUrl)}/****`;
      }
      case "webhook": {
        const cfg = config as WebhookChannelConfig;
        return `${normalizeOriginBase(cfg.url)}/****`;
      }
    }
  } catch {
    return "https://****";
  }
}

function parseFiltersJsonSafe(rawJson: string): ExtendedNotificationFilters {
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    const checked = filtersSchema.safeParse(parsed);
    return checked.success ? checked.data : {};
  } catch {
    return {};
  }
}

function decryptChannelConfig(row: NotificationChannelRow): NotificationChannelConfig | null {
  if (!row.encryptedConfig || !isNotificationProvider(row.provider)) {
    return null;
  }
  try {
    const plaintext = decryptSecret(row.encryptedConfig, buildChannelAad(row.id, row.provider));
    return JSON.parse(plaintext) as NotificationChannelConfig;
  } catch {
    return null;
  }
}

export function toPublicNotificationChannel(
  row: NotificationChannelRow,
  decryptedConfig?: NotificationChannelConfig | null
): NotificationChannelPublicDto {
  const provider: NotificationProvider = isNotificationProvider(row.provider)
    ? row.provider
    : "webhook";
  const cfg = decryptedConfig !== undefined ? decryptedConfig : decryptChannelConfig(row);
  const filters = parseFiltersJsonSafe(row.filtersJson);

  return {
    id: row.id,
    name: row.name,
    provider,
    enabled: Boolean(row.enabled),
    hasConfig: Boolean(row.encryptedConfig),
    endpointSummary: cfg ? maskEndpointSummary(provider, cfg) : null,
    filters,
    lastStatus: row.lastStatus ?? null,
    lastError: row.lastError ?? null,
    lastNotifiedAt: row.lastNotifiedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function listNotificationChannels(): NotificationChannelPublicDto[] {
  const ctx = getDbContext();
  const rows = ctx.db
    .select()
    .from(notificationChannels)
    .orderBy(desc(notificationChannels.createdAt))
    .all();
  return rows.map((row) => toPublicNotificationChannel(row));
}

export function getNotificationChannelPublic(id: string): NotificationChannelPublicDto | null {
  const ctx = getDbContext();
  const row = ctx.db
    .select()
    .from(notificationChannels)
    .where(eq(notificationChannels.id, id))
    .get();
  return row ? toPublicNotificationChannel(row) : null;
}

export function getNotificationChannelWithSecret(
  id: string
): NotificationChannelInternalRecord | null {
  const ctx = getDbContext();
  const row = ctx.db
    .select()
    .from(notificationChannels)
    .where(eq(notificationChannels.id, id))
    .get();
  if (!row || !isNotificationProvider(row.provider)) return null;

  const config = decryptChannelConfig(row);
  if (!config) return null;

  return {
    id: row.id,
    name: row.name,
    provider: row.provider,
    enabled: Boolean(row.enabled),
    config,
    filters: parseFiltersJsonSafe(row.filtersJson),
    lastStatus: row.lastStatus ?? null,
    lastError: row.lastError ?? null,
    lastNotifiedAt: row.lastNotifiedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function listEnabledNotificationChannelsWithSecrets(): NotificationChannelInternalRecord[] {
  const ctx = getDbContext();
  const rows = ctx.db
    .select()
    .from(notificationChannels)
    .where(eq(notificationChannels.enabled, true))
    .orderBy(desc(notificationChannels.createdAt))
    .all();

  const out: NotificationChannelInternalRecord[] = [];
  for (const row of rows) {
    if (!isNotificationProvider(row.provider)) continue;
    const config = decryptChannelConfig(row);
    if (!config) continue;
    out.push({
      id: row.id,
      name: row.name,
      provider: row.provider,
      enabled: true,
      config,
      filters: parseFiltersJsonSafe(row.filtersJson),
      lastStatus: row.lastStatus ?? null,
      lastError: row.lastError ?? null,
      lastNotifiedAt: row.lastNotifiedAt ?? null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    });
  }
  return out;
}

export function createNotificationChannel(input: unknown): NotificationChannelPublicDto {
  const parsed = createChannelSchema.parse(input);
  const ctx = getDbContext();

  const existingCount = ctx.db.select().from(notificationChannels).all().length;
  if (existingCount >= MAX_NOTIFICATION_CHANNELS) {
    throw new Error(`最多仅支持创建 ${MAX_NOTIFICATION_CHANNELS} 个通知渠道。`);
  }

  const normalizedConfig = normalizeAndValidateChannelConfig(parsed.provider, parsed.config);
  const id = crypto.randomUUID();
  const now = Date.now();
  const encryptedConfig = encryptSecret(
    JSON.stringify(normalizedConfig),
    buildChannelAad(id, parsed.provider)
  );

  const row: NotificationChannelRow = {
    id,
    name: parsed.name,
    provider: parsed.provider,
    encryptedConfig,
    enabled: parsed.enabled,
    filtersJson: JSON.stringify(parsed.filters ?? {}),
    lastStatus: null,
    lastError: null,
    lastNotifiedAt: null,
    createdAt: now,
    updatedAt: now,
  };

  ctx.db.insert(notificationChannels).values(row).run();
  return toPublicNotificationChannel(row, normalizedConfig);
}

export function updateNotificationChannel(
  id: string,
  input: unknown
): NotificationChannelPublicDto {
  const parsed = updateChannelSchema.parse(input);
  const ctx = getDbContext();

  const existing = ctx.db
    .select()
    .from(notificationChannels)
    .where(eq(notificationChannels.id, id))
    .get();
  if (!existing || !isNotificationProvider(existing.provider)) {
    throw new Error("通知渠道不存在");
  }

  const nextProvider: NotificationProvider = parsed.provider ?? existing.provider;
  if (parsed.provider && parsed.provider !== existing.provider && !parsed.config) {
    throw new Error("切换通知渠道类型时必须提供新的渠道配置");
  }

  let nextEncryptedConfig = existing.encryptedConfig;
  let nextDecryptedConfig: NotificationChannelConfig | null | undefined = undefined;

  if (parsed.config) {
    const normalized = normalizeAndValidateChannelConfig(nextProvider, parsed.config);
    nextEncryptedConfig = encryptSecret(
      JSON.stringify(normalized),
      buildChannelAad(id, nextProvider)
    );
    nextDecryptedConfig = normalized;
  }

  const now = Date.now();
  const nextName = parsed.name ?? existing.name;
  const nextEnabled = parsed.enabled ?? existing.enabled;
  const nextFiltersJson =
    parsed.filters !== undefined ? JSON.stringify(parsed.filters) : existing.filtersJson;

  ctx.db
    .update(notificationChannels)
    .set({
      name: nextName,
      provider: nextProvider,
      encryptedConfig: nextEncryptedConfig,
      enabled: nextEnabled,
      filtersJson: nextFiltersJson,
      updatedAt: now,
    })
    .where(eq(notificationChannels.id, id))
    .run();

  const updatedRow: NotificationChannelRow = {
    ...existing,
    name: nextName,
    provider: nextProvider,
    encryptedConfig: nextEncryptedConfig,
    enabled: nextEnabled,
    filtersJson: nextFiltersJson,
    updatedAt: now,
  };

  return toPublicNotificationChannel(updatedRow, nextDecryptedConfig);
}

export function deleteNotificationChannel(id: string): { deleted: boolean } {
  const ctx = getDbContext();
  const existing = ctx.db
    .select({ id: notificationChannels.id })
    .from(notificationChannels)
    .where(eq(notificationChannels.id, id))
    .get();
  if (!existing) {
    return { deleted: false };
  }
  ctx.db.delete(notificationChannels).where(eq(notificationChannels.id, id)).run();
  return { deleted: true };
}

export function recordNotificationChannelStatus(
  id: string,
  status: {
    lastStatus: "ok" | "error";
    lastError?: string | null;
    lastNotifiedAt?: number;
  }
): NotificationChannelPublicDto | null {
  const ctx = getDbContext();
  const existing = ctx.db
    .select()
    .from(notificationChannels)
    .where(eq(notificationChannels.id, id))
    .get();
  if (!existing) return null;

  const now = Date.now();
  const safeErr =
    status.lastError !== undefined && status.lastError !== null
      ? sanitizeNotificationError(status.lastError)
      : null;

  ctx.db
    .update(notificationChannels)
    .set({
      lastStatus: status.lastStatus,
      lastError: safeErr,
      lastNotifiedAt:
        status.lastStatus === "ok"
          ? (status.lastNotifiedAt ?? now)
          : existing.lastNotifiedAt,
      updatedAt: now,
    })
    .where(eq(notificationChannels.id, id))
    .run();

  return getNotificationChannelPublic(id);
}

// In-memory sliding-window rate limiter for POST /api/notifications/channels/[id]/test
const GLOBAL_TEST_LIMITER_KEY = "__maildockNotifyTestLimiter";
const MAX_TEST_LIMITER_KEYS = 2_000;

function getTestLimiterStore(): Map<string, number[]> {
  const g = globalThis as unknown as Record<string, Map<string, number[]> | undefined>;
  if (!g[GLOBAL_TEST_LIMITER_KEY]) {
    g[GLOBAL_TEST_LIMITER_KEY] = new Map();
  }
  return g[GLOBAL_TEST_LIMITER_KEY]!;
}

export function consumeNotificationTestRateLimit(
  key: string,
  nowMs: number = Date.now(),
  maxRequests: number = TEST_NOTIFY_RATE_LIMIT_MAX_REQUESTS,
  windowMs: number = TEST_NOTIFY_RATE_LIMIT_WINDOW_MS
): { allowed: true } | { allowed: false; retryAfterSeconds: number } {
  const store = getTestLimiterStore();
  const cutoff = nowMs - windowMs;
  const existing = (store.get(key) ?? []).filter((ts) => ts > cutoff);

  if (existing.length >= maxRequests) {
    // Refresh LRU order while preserving active rate-limit window
    store.delete(key);
    store.set(key, existing);
    const oldest = existing[0]!;
    const retryMs = Math.max(1000, oldest + windowMs - nowMs);
    return { allowed: false, retryAfterSeconds: Math.ceil(retryMs / 1000) };
  }

  if (store.size >= MAX_TEST_LIMITER_KEYS && !store.has(key)) {
    // Prune expired entries first before falling back to LRU eviction
    for (const [k, timestamps] of store.entries()) {
      const fresh = timestamps.filter((ts) => ts > cutoff);
      if (fresh.length === 0) {
        store.delete(k);
      } else {
        store.set(k, fresh);
      }
      if (store.size < MAX_TEST_LIMITER_KEYS) break;
    }

    while (store.size >= MAX_TEST_LIMITER_KEYS) {
      const oldestKey = store.keys().next().value;
      if (oldestKey === undefined) break;
      store.delete(oldestKey);
    }
  }

  existing.push(nowMs);
  store.delete(key);
  store.set(key, existing);
  return { allowed: true };
}

export function resetNotificationTestRateLimiterForTest(): void {
  getTestLimiterStore().clear();
}
