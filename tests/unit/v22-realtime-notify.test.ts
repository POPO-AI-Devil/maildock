import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import type http from "node:http";
import type https from "node:https";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getEventsRoute } from "@/app/api/events/route";
import {
  DELETE as deleteChannelRoute,
  PATCH as patchChannelRoute,
} from "@/app/api/notifications/channels/[id]/route";
import { POST as testChannelRoute } from "@/app/api/notifications/channels/[id]/test/route";
import {
  GET as listChannelsRoute,
  POST as createChannelRoute,
} from "@/app/api/notifications/channels/route";
import { getDbContext } from "@/db";
import { appSettings, messages, notificationChannels } from "@/db/schema";
import { DEMO_MODE_CODE } from "@/lib/demo-mode";
import { createAccount } from "@/lib/mail/account-service";
import {
  getImapIdleEnabled,
  getSyncSchedulerStatus,
  isImapIdleAllowedInRuntime,
  parseImapIdleSettingJson,
  runScheduledSendTick,
  runScheduledSyncTick,
  setImapIdleEnabled,
  wakeAccountWithBackoff,
} from "@/lib/mail/sync-scheduler";
import {
  createNotificationChannel,
  getNotificationChannelPublic,
  getNotificationChannelWithSecret,
  listNotificationChannels,
  recordNotificationChannelStatus,
  resetNotificationTestRateLimiterForTest,
} from "@/lib/notifications/channel-service";
import {
  buildNotificationRequest,
  dispatchNewMailNotifications,
  filterNotificationItemsForChannel,
  resetNotificationCooldownsForTest,
  sendTestNotificationForChannel,
  type NotificationMailItem,
} from "@/lib/notifications/dispatcher";
import {
  NotificationSsrfError,
  assertSafeNotificationUrl,
  isBlockedNotificationIp,
  resolveAndValidateNotificationUrl,
  safeNotificationFetch,
  sanitizeNotificationError,
} from "@/lib/notifications/ssrf-guard";
import {
  MAX_SSE_CLIENTS,
  SSE_KEEPALIVE_COMMENT,
  createRealtimeSseStream,
  getRealtimeClientCount,
  publishRealtimeEvent,
  resetRealtimeEventBusForTest,
  sanitizeRealtimeEvent,
} from "@/lib/realtime/event-bus";
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME, generateCsrfPair } from "@/lib/security/http-guard";
import { hashPasswordScrypt } from "@/lib/security/password";
import type { RealtimeEventPayload } from "@/lib/v22-types";
import { createIsolatedTestEnv, type IsolatedTestEnv } from "../helpers/test-env";

function makeAuthedLocalRequest(
  url: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal } = {}
): NextRequest {
  const { nonce, token } = generateCsrfPair();
  const headers: Record<string, string> = {
    host: "127.0.0.1:3000",
    origin: "http://127.0.0.1:3000",
    cookie: `${CSRF_COOKIE_NAME}=${nonce}`,
    [CSRF_HEADER_NAME]: token,
  };
  const bodyStr = init.body !== undefined ? JSON.stringify(init.body) : undefined;
  if (bodyStr !== undefined) {
    headers["content-type"] = "application/json";
  }
  return new NextRequest(url, {
    method: init.method ?? "GET",
    headers,
    body: bodyStr,
    signal: init.signal,
  });
}

describe("Maildock v2.2.0 Realtime SSE & Multi-Channel Notification Hub", () => {
  let env: IsolatedTestEnv;

  beforeEach(() => {
    env = createIsolatedTestEnv("maildock-v22-rt-notify-");
    resetRealtimeEventBusForTest();
    resetNotificationCooldownsForTest();
    resetNotificationTestRateLimiterForTest();
    delete process.env.MAILDOCK_DEMO;
    delete process.env.MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS;
  });

  afterEach(() => {
    resetRealtimeEventBusForTest();
    resetNotificationCooldownsForTest();
    resetNotificationTestRateLimiterForTest();
    delete process.env.MAILDOCK_DEMO;
    delete process.env.MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS;
    vi.restoreAllMocks();
    env.cleanup();
  });

  describe("1. Realtime Event Bus & GET /api/events SSE Stream", () => {
    it("enforces authentication in online mode (401 when unauthenticated)", async () => {
      process.env.MAILDOCK_MODE = "online";
      process.env.MAILDOCK_PUBLIC_ORIGIN = "https://mail.example.com";
      process.env.MAILDOCK_AUTH_USERNAME = "admin";
      process.env.MAILDOCK_AUTH_PASSWORD_HASH = hashPasswordScrypt("SuperSecretPass!2026");
      process.env.MAILDOCK_SESSION_SECRET = crypto.randomBytes(32).toString("hex");

      const req = new NextRequest("https://mail.example.com/api/events", {
        method: "GET",
        headers: { host: "mail.example.com" },
      });
      const res = await getEventsRoute(req);
      expect(res.status).toBe(401);
      expect(getRealtimeClientCount()).toBe(0);
    });

    it("returns strict SSE headers, enforces MAX_SSE_CLIENTS=20 (429 on 21st), and cleans up on abort", async () => {
      const controllers: AbortController[] = [];
      const responses: Response[] = [];

      for (let i = 0; i < MAX_SSE_CLIENTS; i++) {
        const ac = new AbortController();
        controllers.push(ac);
        const req = makeAuthedLocalRequest("http://127.0.0.1:3000/api/events", {
          signal: ac.signal,
        });
        const res = await getEventsRoute(req);
        expect(res.status).toBe(200);
        if (i === 0) {
          expect(res.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
          expect(res.headers.get("cache-control")).toBe("no-cache, no-store, no-transform");
          expect(res.headers.get("x-accel-buffering")).toBe("no");
        }
        responses.push(res);
      }

      expect(getRealtimeClientCount()).toBe(MAX_SSE_CLIENTS);

      // 21st connection must be rejected with HTTP 429
      const overflowAc = new AbortController();
      const overflowRes = await getEventsRoute(
        makeAuthedLocalRequest("http://127.0.0.1:3000/api/events", {
          signal: overflowAc.signal,
        })
      );
      expect(overflowRes.status).toBe(429);
      const overflowJson = (await overflowRes.json()) as { code: string };
      expect(overflowJson.code).toBe("SSE_CLIENT_LIMIT_EXCEEDED");

      // Abort 1 client -> slot freed -> new client succeeds
      controllers[0]!.abort();
      expect(getRealtimeClientCount()).toBe(MAX_SSE_CLIENTS - 1);

      const recoveredAc = new AbortController();
      const recoveredRes = await getEventsRoute(
        makeAuthedLocalRequest("http://127.0.0.1:3000/api/events", {
          signal: recoveredAc.signal,
        })
      );
      expect(recoveredRes.status).toBe(200);
      expect(getRealtimeClientCount()).toBe(MAX_SSE_CLIENTS);

      // Clean up all streams via abort -> zero leaked listeners
      recoveredAc.abort();
      for (const ac of controllers.slice(1)) {
        ac.abort();
      }
      expect(getRealtimeClientCount()).toBe(0);
    });

    it("emits keepalive heartbeat comments, delivers sanitized PII-free events, and stops cleanly on abort", async () => {
      const ac = new AbortController();
      const created = createRealtimeSseStream({
        signal: ac.signal,
        heartbeatIntervalMs: 60,
      });
      expect(created.ok).toBe(true);
      if (!created.ok) return;

      const reader = created.stream.getReader();
      const decoder = new TextDecoder();

      // 1. Initial comment frame
      const first = await reader.read();
      expect(first.done).toBe(false);
      expect(decoder.decode(first.value)).toContain(": connected");

      // 2. Publish event with extra PII fields (cast) -> must be stripped completely
      const unsafeInput = {
        type: "sync" as const,
        accountId: "acc-123",
        messageId: "msg-456",
        delta: 3,
        ts: 1700000000000,
        subject: "CONFIDENTIAL SALARY INFO",
        fromAddress: "ceo@corp.com",
        snippet: "Secret body snippet",
        textBody: "Top secret content",
      };
      publishRealtimeEvent(unsafeInput as unknown as RealtimeEventPayload);

      const second = await reader.read();
      const eventChunk = decoder.decode(second.value);
      expect(eventChunk).toContain("event: sync\n");
      expect(eventChunk).toContain('"accountId":"acc-123"');
      expect(eventChunk).toContain('"messageId":"msg-456"');
      expect(eventChunk).toContain('"delta":3');
      expect(eventChunk).not.toContain("CONFIDENTIAL");
      expect(eventChunk).not.toContain("ceo@corp.com");
      expect(eventChunk).not.toContain("Secret body");
      expect(eventChunk).not.toContain("Top secret");

      // Also verify sanitizeRealtimeEvent directly
      const sanitized = sanitizeRealtimeEvent(unsafeInput as unknown as RealtimeEventPayload);
      expect(Object.keys(sanitized).sort()).toEqual(["accountId", "delta", "messageId", "ts", "type"]);

      // 3. Wait for keepalive heartbeat comment
      const heartbeat = await reader.read();
      expect(decoder.decode(heartbeat.value)).toBe(SSE_KEEPALIVE_COMMENT);

      // 4. Abort cleans up timer & subscription and closes stream
      ac.abort();
      const afterAbort = await reader.read();
      expect(afterAbort.done).toBe(true);
      expect(getRealtimeClientCount()).toBe(0);
    });
  });

  describe("2. Independent Notification SSRF Guard", () => {
    it("blocks non-HTTPS schemes, credentials, loopback, private ranges, cloud metadata, and IPv6/SIIT/NAT64 variants", () => {
      const blockedUrls = [
        "http://api.day.app/mykey",
        "file:///etc/passwd",
        "ftp://example.com/hook",
        "https://user:pass@api.day.app/mykey",
        "https://127.0.0.1/hook",
        "https://127.0.0.2:8443/hook",
        "https://169.254.169.254/latest/meta-data/",
        "https://169.254.170.2/v2/credentials",
        "https://10.0.0.1/hook",
        "https://172.16.0.1/hook",
        "https://192.168.1.1/hook",
        "https://100.64.0.1/hook",
        "https://100.100.100.200/latest/meta-data/",
        "https://[::1]/hook",
        "https://[fc00::1]/hook",
        "https://[fd00:ec2::254]/latest/meta-data/",
        "https://[fe80::1]/hook",
        "https://[::ffff:169.254.169.254]/hook",
        "https://[::ffff:127.0.0.1]/hook",
        "https://[::ffff:0:169.254.169.254]/hook",
        "https://[64:ff9b::169.254.169.254]/hook",
        "https://[64:ff9b:1:7f00:1::1.1.1.1]/hook",
        "https://[64:ff9b:1::1.1.1.1]/hook",
        "https://localhost/hook",
        "https://metadata.google.internal/computeMetadata/v1/",
        "https://internal.service.local/hook",
        "https://0177.0.0.1/hook",
        "https://0x7f000001/hook",
        "https://2130706433/hook",
        "https://127.1/hook",
      ];

      for (const u of blockedUrls) {
        expect(() => assertSafeNotificationUrl(u), `Expected SSRF block for ${u}`).toThrow(
          NotificationSsrfError
        );
      }

      expect(isBlockedNotificationIp("::ffff:169.254.169.254")).toBe(true);
      expect(isBlockedNotificationIp("::ffff:0:10.0.0.1")).toBe(true);
      expect(isBlockedNotificationIp("64:ff9b::127.0.0.1")).toBe(true);
      expect(isBlockedNotificationIp("64:ff9b:1:7f00:1::1.1.1.1")).toBe(true);
      expect(isBlockedNotificationIp("64:ff9b:1::1.1.1.1")).toBe(true);
      expect(isBlockedNotificationIp("1.1.1.1")).toBe(false);
      expect(isBlockedNotificationIp("2606:4700:4700::1111")).toBe(false);
    });

    it("remains strictly unaffected by MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS and MAILDOCK_ALLOW_LOCAL_MOCK_MAIL", async () => {
      process.env.MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS =
        "127.0.0.1,10.0.0.1,192.168.1.10,169.254.169.254,localhost,mail.internal.local";
      process.env.MAILDOCK_ALLOW_LOCAL_MOCK_MAIL = "1";

      expect(() => assertSafeNotificationUrl("https://127.0.0.1/hook")).toThrow(
        NotificationSsrfError
      );
      expect(() => assertSafeNotificationUrl("https://10.0.0.1/hook")).toThrow(
        NotificationSsrfError
      );
      expect(() => assertSafeNotificationUrl("https://localhost/hook")).toThrow(
        NotificationSsrfError
      );
      expect(() => assertSafeNotificationUrl("https://mail.internal.local/hook")).toThrow(
        NotificationSsrfError
      );

      // Also when public hostname resolves to 127.0.0.1 via DNS
      await expect(
        resolveAndValidateNotificationUrl("https://hooks.example.com/notify", async () => [
          { address: "127.0.0.1", family: 4 },
        ])
      ).rejects.toThrow(NotificationSsrfError);

      // Even if one record is public and a second record is private/metadata
      await expect(
        resolveAndValidateNotificationUrl("https://hooks.example.com/notify", async () => [
          { address: "93.184.216.34", family: 4 },
          { address: "169.254.169.254", family: 4 },
        ])
      ).rejects.toThrow(NotificationSsrfError);
    });

    it("enforces redirect:manual (rejects 3xx), cancels response body immediately, and redacts secrets in errors", async () => {
      const cancelSpy = vi.fn().mockResolvedValue(undefined);
      let capturedInit: RequestInit | undefined;

      const redirectRes = {
        ok: false,
        status: 302,
        statusText: "Found",
        type: "basic",
        body: { cancel: cancelSpy },
      } as unknown as Response;

      await expect(
        safeNotificationFetch(
          "https://hooks.example.com/secret-token-xyz",
          { method: "POST", body: "{}" },
          {
            lookupFn: async () => [{ address: "93.184.216.34", family: 4 }],
            fetchFn: async (_input, init) => {
              capturedInit = init;
              return redirectRes;
            },
          }
        )
      ).rejects.toThrow(NotificationSsrfError);

      expect(capturedInit?.redirect).toBe("manual");
      expect(capturedInit?.signal).toBeInstanceOf(AbortSignal);
      expect(cancelSpy).toHaveBeenCalledTimes(1);

      // Normal 200 response also cancels body to prevent OOM
      const okCancelSpy = vi.fn().mockResolvedValue(undefined);
      const okRes = {
        ok: true,
        status: 200,
        statusText: "OK",
        type: "basic",
        body: { cancel: okCancelSpy },
      } as unknown as Response;

      const fetchResult = await safeNotificationFetch(
        "https://hooks.example.com/notify",
        { method: "POST", body: "{}" },
        {
          lookupFn: async () => [{ address: "93.184.216.34", family: 4 }],
          fetchFn: async () => okRes,
        }
      );
      expect(fetchResult.ok).toBe(true);
      expect(okCancelSpy).toHaveBeenCalledTimes(1);

      // Error redaction strips Telegram tokens (including 5-digit bot IDs) and full URLs
      const redacted = sanitizeNotificationError(
        new Error(
          "connect ECONNREFUSED https://api.telegram.org/bot123456789:AAHSecretBotTokenXYZ123456789/sendMessage token 12345:AAHFiveDigitBotSecretTokenXYZ Bearer super-secret-token"
        )
      );
      expect(redacted).not.toContain("AAHSecretBotTokenXYZ123456789");
      expect(redacted).not.toContain("AAHFiveDigitBotSecretTokenXYZ");
      expect(redacted).not.toContain("super-secret-token");
      expect(redacted).toContain("https://api.telegram.org/****");
    });

    it("pins validated DNS IPs into node:https lookup (prevents DNS Rebinding TOCTOU), preserves TLS SNI/Host, and destroys 3xx/200 streams", async () => {
      let capturedOptions: https.RequestOptions | null = null;
      const destroySpy = vi.fn();

      const fakeHttpsRequest = ((
        opts: https.RequestOptions,
        cb?: (res: http.IncomingMessage) => void
      ) => {
        capturedOptions = opts;
        const fakeReq = new EventEmitter() as unknown as http.ClientRequest;
        fakeReq.write = vi.fn().mockReturnValue(true);
        fakeReq.end = vi.fn(() => {
          const fakeRes = new EventEmitter() as unknown as http.IncomingMessage;
          fakeRes.statusCode = 200;
          fakeRes.statusMessage = "OK";
          fakeRes.destroy = destroySpy as unknown as typeof fakeRes.destroy;
          cb?.(fakeRes);
          return fakeReq;
        });
        return fakeReq;
      }) as unknown as typeof https.request;

      const lookupSpy = vi.fn().mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);

      const result = await safeNotificationFetch(
        "https://hooks.example.com:8443/notify",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ event: "mail.received" }),
        },
        {
          lookupFn: lookupSpy,
          httpsRequestFn: fakeHttpsRequest,
        }
      );

      expect(result).toEqual({ ok: true, status: 200, statusText: "OK" });
      expect(lookupSpy).toHaveBeenCalledTimes(1);
      expect(destroySpy).toHaveBeenCalledTimes(1);
      expect(capturedOptions).not.toBeNull();
      expect(capturedOptions!.hostname).toBe("hooks.example.com");
      expect(capturedOptions!.servername).toBe("hooks.example.com");
      expect(capturedOptions!.port).toBe(8443);
      expect(capturedOptions!.rejectUnauthorized).toBe(true);
      expect(capturedOptions!.agent).toBe(false);
      expect(capturedOptions!.signal).toBeInstanceOf(AbortSignal);
      expect((capturedOptions!.headers as Record<string, string>).Host).toBe(
        "hooks.example.com:8443"
      );

      // Verify custom pinned lookup returns ONLY the pre-validated IP and rejects mismatched hosts
      const pinnedLookup = capturedOptions!.lookup!;
      const resolvedPinned = await new Promise<{ address: string; family: number | undefined }>(
        (resolve, reject) => {
          pinnedLookup("hooks.example.com", {}, (err, address, family) => {
            if (err) reject(err);
            else resolve({ address: String(address), family });
          });
        }
      );
      expect(resolvedPinned).toEqual({ address: "93.184.216.34", family: 4 });
      expect(lookupSpy).toHaveBeenCalledTimes(1); // No second DNS query!

      await expect(
        new Promise((resolve, reject) => {
          pinnedLookup("rebound-evil.example", {}, (err, address) => {
            if (err) reject(err);
            else resolve(address);
          });
        })
      ).rejects.toThrow(NotificationSsrfError);

      // Verify 3xx redirect on node:https transport is rejected and stream destroyed
      const redirectDestroySpy = vi.fn();
      const redirectHttpsRequest = ((
        _opts: https.RequestOptions,
        cb?: (res: http.IncomingMessage) => void
      ) => {
        const fakeReq = new EventEmitter() as unknown as http.ClientRequest;
        fakeReq.write = vi.fn().mockReturnValue(true);
        fakeReq.end = vi.fn(() => {
          const fakeRes = new EventEmitter() as unknown as http.IncomingMessage;
          fakeRes.statusCode = 307;
          fakeRes.statusMessage = "Temporary Redirect";
          fakeRes.destroy = redirectDestroySpy as unknown as typeof fakeRes.destroy;
          cb?.(fakeRes);
          return fakeReq;
        });
        return fakeReq;
      }) as unknown as typeof https.request;

      await expect(
        safeNotificationFetch(
          "https://hooks.example.com/notify",
          { method: "POST", body: "{}" },
          {
            lookupFn: async () => [{ address: "93.184.216.34", family: 4 }],
            httpsRequestFn: redirectHttpsRequest,
          }
        )
      ).rejects.toThrow(NotificationSsrfError);
      expect(redirectDestroySpy).toHaveBeenCalledTimes(1);
    });
  });

  describe("3. Encrypted Channel Storage & Public DTO Zero Secret Leakage", () => {
    it("encrypts channel config with AES-256-GCM + AAD and never leaks secrets in DTO or raw DB", () => {
      const barkSecretKey = "SuperSecretBarkDeviceKey999";
      const barkDto = createNotificationChannel({
        name: "My iPhone Bark",
        provider: "bark",
        config: {
          serverUrl: "https://api.day.app",
          deviceKey: barkSecretKey,
          sound: "bell",
        },
      });

      const tgBotToken = "987654321:AAHSuperSecretTelegramTokenValue12345";
      const tgDto = createNotificationChannel({
        name: "My Telegram",
        provider: "telegram",
        config: {
          botToken: tgBotToken,
          chatId: "-100123456789",
        },
      });

      // Public DTOs never contain raw keys/tokens or encryptedConfig
      const serializedDtos = JSON.stringify([barkDto, tgDto, ...listNotificationChannels()]);
      expect(serializedDtos).not.toContain(barkSecretKey);
      expect(serializedDtos).not.toContain(tgBotToken);
      expect(serializedDtos).not.toContain("encryptedConfig");
      expect(barkDto.endpointSummary).toBe("https://api.day.app/****");
      expect(tgDto.endpointSummary).toBe("https://api.telegram.org/bot**** (chat ****6789)");

      // Raw SQLite row stores AES-256-GCM v1 envelope without plaintext secrets
      const ctx = getDbContext();
      const rawBarkRow = ctx.db
        .select()
        .from(notificationChannels)
        .where(eq(notificationChannels.id, barkDto.id))
        .get();
      expect(rawBarkRow).toBeDefined();
      expect(rawBarkRow!.encryptedConfig.startsWith("v1:")).toBe(true);
      expect(rawBarkRow!.encryptedConfig).not.toContain(barkSecretKey);

      // Tampering AAD (copying encryptedConfig to another channel ID) fails decryption
      ctx.db
        .update(notificationChannels)
        .set({ encryptedConfig: rawBarkRow!.encryptedConfig })
        .where(eq(notificationChannels.id, tgDto.id))
        .run();
      expect(getNotificationChannelWithSecret(tgDto.id)).toBeNull();
    });
  });

  describe("4. All 6 Provider Payloads, Batch Coalescing & Cooldown Anti-Spam", () => {
    const sampleItems: NotificationMailItem[] = [
      {
        messageId: "m-1",
        accountId: "acc-1",
        accountEmail: "me@example.com",
        folderRole: "inbox",
        senderName: "Alice",
        senderAddress: "alice@partner.com",
        subject: "Q4 <b>Budget</b> Review",
        receivedAt: 1700000100000,
        isRead: false,
      },
      {
        messageId: "m-2",
        accountId: "acc-1",
        accountEmail: "me@example.com",
        folderRole: "inbox",
        senderName: "Bob",
        senderAddress: "bob@partner.com",
        subject: "Release Checklist",
        receivedAt: 1700000200000,
        isRead: false,
      },
      {
        messageId: "m-3",
        accountId: "acc-1",
        accountEmail: "me@example.com",
        folderRole: "junk",
        senderName: "Spammer",
        senderAddress: "spam@bad.example",
        subject: "Win a prize",
        receivedAt: 1700000300000,
        isRead: false,
      },
    ];

    it("constructs exact native payloads for Bark, Telegram, ntfy, Feishu, WeCom, and Webhook", () => {
      const single = [sampleItems[0]!];

      // 1. Bark
      const barkReq = buildNotificationRequest(
        "bark",
        { serverUrl: "https://api.day.app", deviceKey: "key123", sound: "glass", group: "Maildock" },
        single
      );
      expect(barkReq.url).toBe("https://api.day.app/key123");
      const barkBody = JSON.parse(barkReq.body) as Record<string, unknown>;
      expect(barkBody).toMatchObject({
        title: "Maildock 新邮件",
        group: "Maildock",
        sound: "glass",
      });
      expect(String(barkBody.body)).toContain("Alice <alice@partner.com>");

      // 2. Telegram (plain text only, no parse_mode to prevent HTML injection)
      const tgReq = buildNotificationRequest(
        "telegram",
        { botToken: "123456:AAH_token_value_1234567890", chatId: "-100999" },
        single
      );
      expect(tgReq.url).toBe("https://api.telegram.org/bot123456:AAH_token_value_1234567890/sendMessage");
      const tgBody = JSON.parse(tgReq.body) as Record<string, unknown>;
      expect(tgBody.chat_id).toBe("-100999");
      expect(tgBody.parse_mode).toBeUndefined();
      expect(String(tgBody.text)).toContain("Q4 <b>Budget</b> Review");

      // 3. ntfy
      const ntfyReq = buildNotificationRequest(
        "ntfy",
        { serverUrl: "https://ntfy.sh", topic: "my-alerts", token: "tk_secret", priority: "high" },
        single
      );
      expect(ntfyReq.url).toBe("https://ntfy.sh/my-alerts");
      expect(ntfyReq.headers.Authorization).toBe("Bearer tk_secret");
      expect(ntfyReq.headers.Priority).toBe("high");
      expect(ntfyReq.body).toContain("Q4 <b>Budget</b> Review");

      // 4. Feishu
      const feishuReq = buildNotificationRequest(
        "feishu",
        {
          webhookUrl: "https://open.feishu.cn/open-apis/bot/v2/hook/abc",
          signingSecret: "feishu-sec",
        },
        single,
        { nowMs: 1700000000000 }
      );
      const feishuBody = JSON.parse(feishuReq.body) as {
        msg_type: string;
        content: { text: string };
        timestamp?: string;
        sign?: string;
      };
      expect(feishuBody.msg_type).toBe("text");
      expect(feishuBody.content.text).toContain("Alice");
      expect(feishuBody.timestamp).toBe("1700000000");
      expect(feishuBody.sign).toBeTruthy();

      // 5. WeCom
      const wecomReq = buildNotificationRequest(
        "wecom",
        { webhookUrl: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=abc" },
        single
      );
      const wecomBody = JSON.parse(wecomReq.body) as {
        msg_type: string;
        text: { content: string };
      };
      expect(wecomBody.msg_type).toBe("text");
      expect(wecomBody.text.content).toContain("Maildock 新邮件");

      // 6. Generic Webhook (privacy-preserving + optional HMAC signature)
      const webhookSecret = "whsec_test_123";
      const webhookReq = buildNotificationRequest(
        "webhook",
        {
          url: "https://hooks.example.com/maildock",
          secret: webhookSecret,
          signatureHeader: "X-Custom-Sig",
        },
        single,
        { nowMs: 1700000000000 }
      );
      const webhookBody = JSON.parse(webhookReq.body) as Record<string, unknown>;
      expect(webhookBody).toEqual({
        event: "mail.received",
        accountId: "acc-1",
        sender: "Alice <alice@partner.com>",
        subject: "Q4 <b>Budget</b> Review",
        receivedAt: 1700000100000,
      });
      expect(webhookBody.textBody).toBeUndefined();
      expect(webhookBody.snippet).toBeUndefined();
      const expectedSig = crypto
        .createHmac("sha256", webhookSecret)
        .update(`1700000000.${webhookReq.body}`, "utf8")
        .digest("hex");
      expect(webhookReq.headers["X-Custom-Sig"]).toBe(`sha256=${expectedSig}`);
    });

    it("filters out junk/trash/sent by default, coalesces multi-email batches, and enforces per-channel cooldown", async () => {
      const filtered = filterNotificationItemsForChannel(sampleItems, {
        accountIds: ["acc-1"],
      });
      expect(filtered.map((m) => m.messageId)).toEqual(["m-1", "m-2"]);

      createNotificationChannel({
        name: "Coalesce Bark",
        provider: "bark",
        config: { serverUrl: "https://api.day.app", deviceKey: "coalesceKey123" },
        filters: { accountIds: ["acc-1"], cooldownSeconds: 60 },
      });

      const sentPayloads: Array<{ url: string; body: string }> = [];
      const mockFetch = async (input: string | URL, init?: RequestInit): Promise<Response> => {
        sentPayloads.push({ url: String(input), body: String(init?.body ?? "") });
        return {
          ok: true,
          status: 200,
          statusText: "OK",
          type: "basic",
          body: { cancel: vi.fn().mockResolvedValue(undefined) },
        } as unknown as Response;
      };
      const mockLookup = async () => [{ address: "93.184.216.34", family: 4 }];

      // First batch with 2 inbox + 1 junk -> coalesced into 1 summary notification (junk excluded)
      const r1 = await dispatchNewMailNotifications(sampleItems, {
        nowMs: 1_700_000_000_000,
        fetchFn: mockFetch,
        lookupFn: mockLookup,
      });
      expect(r1.sent).toBe(1);
      expect(sentPayloads).toHaveLength(1);
      const body1 = JSON.parse(sentPayloads[0]!.body) as { title: string; body: string };
      expect(body1.title).toContain("2 封新邮件");
      expect(body1.body).not.toContain("Spammer");

      // Second batch within 60s cooldown -> skipped anti-spam
      const r2 = await dispatchNewMailNotifications([sampleItems[0]!], {
        nowMs: 1_700_000_020_000,
        fetchFn: mockFetch,
        lookupFn: mockLookup,
      });
      expect(r2.sent).toBe(0);
      expect(r2.skippedCooldown).toBe(1);
      expect(sentPayloads).toHaveLength(1);

      // Third batch after cooldown expires -> sent
      const r3 = await dispatchNewMailNotifications([sampleItems[0]!], {
        nowMs: 1_700_000_070_000,
        fetchFn: mockFetch,
        lookupFn: mockLookup,
      });
      expect(r3.sent).toBe(1);
      expect(sentPayloads).toHaveLength(2);
    });

    it("prevents concurrent duplicate dispatches via in-flight lock and rolls back cooldown on failure", async () => {
      const ch = createNotificationChannel({
        name: "Race Guard Bark",
        provider: "bark",
        config: { serverUrl: "https://api.day.app", deviceKey: "raceKey123" },
        filters: { accountIds: ["acc-1"], cooldownSeconds: 60 },
      });

      const mockLookup = async () => [{ address: "93.184.216.34", family: 4 }];
      let markFetchEntered: () => void = () => undefined;
      const firstFetchEntered = new Promise<void>((resolve) => {
        markFetchEntered = resolve;
      });
      let releaseFirstFetch: () => void = () => undefined;
      const gatePromise = new Promise<void>((resolve) => {
        releaseFirstFetch = resolve;
      });
      let fetchCalls = 0;

      const delayedSuccessFetch = async (): Promise<Response> => {
        fetchCalls += 1;
        markFetchEntered();
        await gatePromise;
        return {
          ok: true,
          status: 200,
          statusText: "OK",
          type: "basic",
          body: { cancel: vi.fn().mockResolvedValue(undefined) },
        } as unknown as Response;
      };

      // Launch two concurrent dispatches at the exact same timestamp before the first resolves
      const p1 = dispatchNewMailNotifications([sampleItems[0]!], {
        nowMs: 1_700_000_000_000,
        fetchFn: delayedSuccessFetch,
        lookupFn: mockLookup,
      });
      const p2 = dispatchNewMailNotifications([sampleItems[0]!], {
        nowMs: 1_700_000_000_000,
        fetchFn: delayedSuccessFetch,
        lookupFn: mockLookup,
      });

      await firstFetchEntered;
      releaseFirstFetch();

      const [res1, res2] = await Promise.all([p1, p2]);
      expect(fetchCalls).toBe(1);
      expect(res1.sent + res2.sent).toBe(1);
      expect(res1.skippedCooldown + res2.skippedCooldown).toBe(1);

      // Failure rollback: create a fresh channel, fail first push -> lastNotifiedAt stays null & cooldown rolls back
      const failCh = createNotificationChannel({
        name: "Rollback Bark",
        provider: "bark",
        config: { serverUrl: "https://api.day.app", deviceKey: "rollbackKey123" },
        filters: { accountIds: ["acc-1"], cooldownSeconds: 120 },
      });
      expect(failCh.lastNotifiedAt).toBeNull();

      let attempt = 0;
      const failThenSucceedFetch = async (): Promise<Response> => {
        attempt += 1;
        return {
          ok: attempt > 1,
          status: attempt > 1 ? 200 : 503,
          statusText: attempt > 1 ? "OK" : "Service Unavailable",
          type: "basic",
          body: { cancel: vi.fn().mockResolvedValue(undefined) },
        } as unknown as Response;
      };

      // Disable the first channel so we isolate failCh
      getDbContext()
        .db.update(notificationChannels)
        .set({ enabled: false })
        .where(eq(notificationChannels.id, ch.id))
        .run();

      const failReport = await dispatchNewMailNotifications([sampleItems[0]!], {
        nowMs: 1_700_000_000_000,
        fetchFn: failThenSucceedFetch,
        lookupFn: mockLookup,
      });
      expect(failReport.failed).toBe(1);
      const afterFailDto = getNotificationChannelPublic(failCh.id);
      expect(afterFailDto?.lastStatus).toBe("error");
      expect(afterFailDto?.lastNotifiedAt).toBeNull();

      // Immediate retry within 120s succeeds because failed push rolled back cooldown
      const retryReport = await dispatchNewMailNotifications([sampleItems[0]!], {
        nowMs: 1_700_000_001_000,
        fetchFn: failThenSucceedFetch,
        lookupFn: mockLookup,
      });
      expect(retryReport.sent).toBe(1);
      const afterOkDto = getNotificationChannelPublic(failCh.id);
      expect(afterOkDto?.lastStatus).toBe("ok");
      expect(afterOkDto?.lastNotifiedAt).toBe(1_700_000_001_000);

      // Subsequent error preserves the previous successful lastNotifiedAt instead of overwriting
      recordNotificationChannelStatus(failCh.id, {
        lastStatus: "error",
        lastError: "temporary network glitch",
      });
      const afterSecondErr = getNotificationChannelPublic(failCh.id);
      expect(afterSecondErr?.lastStatus).toBe("error");
      expect(afterSecondErr?.lastNotifiedAt).toBe(1_700_000_001_000);
    });
  });

  describe("5. API CRUD Routes, Rate Limiting & Demo Mode 403 Protection", () => {
    it("supports full CRUD via HTTP routes, blocks SSRF URLs on creation, and rate-limits test endpoint", async () => {
      // Create rejects http:// SSRF URL
      const badRes = await createChannelRoute(
        makeAuthedLocalRequest("http://127.0.0.1:3000/api/notifications/channels", {
          method: "POST",
          body: {
            name: "Bad Hook",
            provider: "webhook",
            config: { url: "http://127.0.0.1/hook" },
          },
        })
      );
      expect(badRes.status).toBe(400);

      // Create valid channel
      const createRes = await createChannelRoute(
        makeAuthedLocalRequest("http://127.0.0.1:3000/api/notifications/channels", {
          method: "POST",
          body: {
            name: "Ops Webhook",
            provider: "webhook",
            config: { url: "https://hooks.example.com/secret-path-999", secret: "topsecret" },
          },
        })
      );
      expect(createRes.status).toBe(201);
      const createdJson = (await createRes.json()) as {
        channel: { id: string; name: string; endpointSummary: string; enabled: boolean };
      };
      expect(createdJson.channel.endpointSummary).toBe("https://hooks.example.com/****");
      expect(JSON.stringify(createdJson)).not.toContain("secret-path-999");
      expect(JSON.stringify(createdJson)).not.toContain("topsecret");

      const id = createdJson.channel.id;

      // List channels
      const listRes = await listChannelsRoute(
        makeAuthedLocalRequest("http://127.0.0.1:3000/api/notifications/channels")
      );
      expect(listRes.status).toBe(200);
      const listJson = (await listRes.json()) as { channels: Array<{ id: string }> };
      expect(listJson.channels.some((c) => c.id === id)).toBe(true);

      // Patch channel
      const patchRes = await patchChannelRoute(
        makeAuthedLocalRequest(`http://127.0.0.1:3000/api/notifications/channels/${id}`, {
          method: "PATCH",
          body: { enabled: false, name: "Ops Webhook Paused" },
        }),
        { params: Promise.resolve({ id }) }
      );
      expect(patchRes.status).toBe(200);
      const patchJson = (await patchRes.json()) as {
        channel: { name: string; enabled: boolean };
      };
      expect(patchJson.channel.name).toBe("Ops Webhook Paused");
      expect(patchJson.channel.enabled).toBe(false);

      // Send test notification directly with mocked lookup/fetch to verify status persistence
      const testDirect = await sendTestNotificationForChannel(id, {
        lookupFn: async () => [{ address: "93.184.216.34", family: 4 }],
        fetchFn: async () =>
          ({
            ok: true,
            status: 200,
            statusText: "OK",
            type: "basic",
            body: { cancel: vi.fn().mockResolvedValue(undefined) },
          }) as unknown as Response,
      });
      expect(testDirect.ok).toBe(true);
      expect(testDirect.channel?.lastStatus).toBe("ok");

      // Rate-limit on POST /api/notifications/channels/[id]/test:
      // Fake channel IDs return 404 without creating per-channel buckets; real channel caps at 5/min
      const fakeIdRes = await testChannelRoute(
        makeAuthedLocalRequest(
          "http://127.0.0.1:3000/api/notifications/channels/non-existent-id/test",
          { method: "POST" }
        ),
        { params: Promise.resolve({ id: "non-existent-id" }) }
      );
      expect(fakeIdRes.status).toBe(404);

      for (let i = 0; i < 5; i++) {
        await testChannelRoute(
          makeAuthedLocalRequest(`http://127.0.0.1:3000/api/notifications/channels/${id}/test`, {
            method: "POST",
          }),
          { params: Promise.resolve({ id }) }
        );
      }
      const rateLimitedRes = await testChannelRoute(
        makeAuthedLocalRequest(`http://127.0.0.1:3000/api/notifications/channels/${id}/test`, {
          method: "POST",
        }),
        { params: Promise.resolve({ id }) }
      );
      expect(rateLimitedRes.status).toBe(429);
      expect(rateLimitedRes.headers.get("retry-after")).toBeTruthy();

      // Global rate limit (max 15/min across all channels & calls) blocks further calls across other channels
      const ch2 = createNotificationChannel({
        name: "Ops Webhook 2",
        provider: "webhook",
        config: { url: "https://hooks.example.com/hook-2" },
      });
      const ch3 = createNotificationChannel({
        name: "Ops Webhook 3",
        provider: "webhook",
        config: { url: "https://hooks.example.com/hook-3" },
      });
      for (let i = 0; i < 5; i++) {
        await testChannelRoute(
          makeAuthedLocalRequest(
            `http://127.0.0.1:3000/api/notifications/channels/${ch2.id}/test`,
            { method: "POST" }
          ),
          { params: Promise.resolve({ id: ch2.id }) }
        );
      }
      for (let i = 0; i < 4; i++) {
        await testChannelRoute(
          makeAuthedLocalRequest(
            `http://127.0.0.1:3000/api/notifications/channels/${ch3.id}/test`,
            { method: "POST" }
          ),
          { params: Promise.resolve({ id: ch3.id }) }
        );
      }
      // 1 (fakeId) + 5 (id) + 1 (id 429 counted against global) + 5 (ch2) + 3 (ch3) = 15 -> next must hit global 429
      const globalLimitedRes = await testChannelRoute(
        makeAuthedLocalRequest(
          `http://127.0.0.1:3000/api/notifications/channels/${ch3.id}/test`,
          { method: "POST" }
        ),
        { params: Promise.resolve({ id: ch3.id }) }
      );
      expect(globalLimitedRes.status).toBe(429);
      expect(globalLimitedRes.headers.get("retry-after")).toBeTruthy();

      // Delete channel
      const delRes = await deleteChannelRoute(
        makeAuthedLocalRequest(`http://127.0.0.1:3000/api/notifications/channels/${id}`, {
          method: "DELETE",
        }),
        { params: Promise.resolve({ id }) }
      );
      expect(delRes.status).toBe(200);
    });

    it("blocks mutating notification routes with 403 and skips outbound dispatch in Demo Mode", async () => {
      const ch = createNotificationChannel({
        name: "Pre-Demo Bark",
        provider: "bark",
        config: { serverUrl: "https://api.day.app", deviceKey: "demoKey123" },
      });

      process.env.MAILDOCK_DEMO = "1";

      const postRes = await createChannelRoute(
        makeAuthedLocalRequest("http://127.0.0.1:3000/api/notifications/channels", {
          method: "POST",
          body: {
            name: "Blocked",
            provider: "bark",
            config: { deviceKey: "abc" },
          },
        })
      );
      expect(postRes.status).toBe(403);
      expect(((await postRes.json()) as { code: string }).code).toBe(DEMO_MODE_CODE);

      const patchRes = await patchChannelRoute(
        makeAuthedLocalRequest(`http://127.0.0.1:3000/api/notifications/channels/${ch.id}`, {
          method: "PATCH",
          body: { enabled: false },
        }),
        { params: Promise.resolve({ id: ch.id }) }
      );
      expect(patchRes.status).toBe(403);

      const delRes = await deleteChannelRoute(
        makeAuthedLocalRequest(`http://127.0.0.1:3000/api/notifications/channels/${ch.id}`, {
          method: "DELETE",
        }),
        { params: Promise.resolve({ id: ch.id }) }
      );
      expect(delRes.status).toBe(403);

      const testRes = await testChannelRoute(
        makeAuthedLocalRequest(`http://127.0.0.1:3000/api/notifications/channels/${ch.id}/test`, {
          method: "POST",
        }),
        { params: Promise.resolve({ id: ch.id }) }
      );
      expect(testRes.status).toBe(403);

      const fetchSpy = vi.fn();
      const dispatchReport = await dispatchNewMailNotifications(
        [
          {
            messageId: "m-demo",
            accountId: "acc-demo",
            folderRole: "inbox",
            senderName: "Demo",
            senderAddress: "demo@example.com",
            subject: "Hello",
            receivedAt: Date.now(),
          },
        ],
        { fetchFn: fetchSpy }
      );
      expect(dispatchReport.skipped).toBe(true);
      expect(dispatchReport.reason).toBe("demo_mode");
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });

  describe("6. Sync Scheduler Realtime Events, Notifications & Lightweight IMAP IDLE Guard", () => {
    it("publishes sync & send events, notifies only new non-junk non-backfill mail, and guards IMAP IDLE in test/demo", async () => {
      const account = createAccount({
        email: "rt@example.com",
        displayName: "RT User",
        provider: "custom",
        imapHost: "127.0.0.1",
        imapPort: 1993,
        imapSecurity: "tls",
        smtpHost: "127.0.0.1",
        smtpPort: 1465,
        smtpSecurity: "tls",
        username: "rt@example.com",
        secret: "pass-123",
      });

      const ac = new AbortController();
      const streamRes = createRealtimeSseStream({ signal: ac.signal, heartbeatIntervalMs: 60_000 });
      expect(streamRes.ok).toBe(true);
      const reader = streamRes.ok ? streamRes.stream.getReader() : null;
      // Consume initial ": connected"
      await reader?.read();

      const notifiedBatches: NotificationMailItem[][] = [];
      const ctx = getDbContext();
      const now = Date.now();

      // Run sync tick that inserts: 1 recent inbox mail, 1 junk mail, 1 old historical mail (10 days ago)
      await runScheduledSyncTick({
        processScheduledSends: false,
        syncAccountFn: async (accountId) => {
          ctx.db
            .insert(messages)
            .values([
              {
                id: "msg-new-inbox",
                accountId,
                folderRole: "inbox",
                remoteFolder: "INBOX",
                imapUid: 101,
                subject: "Fresh Important Mail",
                fromName: "Alice",
                fromAddress: "alice@example.com",
                dateMs: now - 1000,
                createdAt: now,
                updatedAt: now,
              },
              {
                id: "msg-new-junk",
                accountId,
                folderRole: "junk",
                remoteFolder: "Junk",
                imapUid: 102,
                subject: "Junk Offer",
                fromName: "Spam",
                fromAddress: "spam@example.com",
                dateMs: now - 500,
                createdAt: now,
                updatedAt: now,
              },
              {
                id: "msg-old-backfill",
                accountId,
                folderRole: "inbox",
                remoteFolder: "INBOX",
                imapUid: 103,
                subject: "Old 10-day Mail",
                fromName: "Archive",
                fromAddress: "archive@example.com",
                dateMs: now - 10 * 86_400_000,
                createdAt: now,
                updatedAt: now,
              },
            ])
            .run();
          return { syncedMessages: 3 };
        },
        notifyFn: async (items) => {
          notifiedBatches.push(items);
          return {
            skipped: false,
            evaluatedChannels: 1,
            sent: 1,
            failed: 0,
            skippedCooldown: 0,
            skippedFilter: 0,
          };
        },
      });

      // Only the recent inbox mail should trigger notifications
      expect(notifiedBatches).toHaveLength(1);
      expect(notifiedBatches[0]!.map((m) => m.messageId)).toEqual(["msg-new-inbox"]);

      // Verify SSE sync event arrived (without PII)
      const syncChunk = new TextDecoder().decode((await reader!.read()).value);
      expect(syncChunk).toContain("event: sync\n");
      expect(syncChunk).toContain(`"accountId":"${account.id}"`);
      expect(syncChunk).toContain('"delta":3');
      expect(syncChunk).not.toContain("Fresh Important Mail");

      // loadOlder backfill must NEVER trigger notifications
      await runScheduledSyncTick({
        processScheduledSends: false,
        syncOptions: { loadOlder: true },
        syncAccountFn: async (accountId) => {
          ctx.db
            .insert(messages)
            .values({
              id: "msg-load-older",
              accountId,
              folderRole: "inbox",
              remoteFolder: "INBOX",
              imapUid: 104,
              subject: "Backfill Recent",
              fromName: "Backfill",
              fromAddress: "bf@example.com",
              dateMs: now,
              createdAt: now,
              updatedAt: now,
            })
            .run();
          return { syncedMessages: 1 };
        },
        notifyFn: async (items) => {
          notifiedBatches.push(items);
          return {
            skipped: false,
            evaluatedChannels: 0,
            sent: 0,
            failed: 0,
            skippedCooldown: 0,
            skippedFilter: 0,
          };
        },
      });
      expect(notifiedBatches).toHaveLength(1);
      // Consume loadOlder sync event
      await reader!.read();

      // Scheduled send tick publishes { type: "send" }
      await runScheduledSendTick({
        processFn: async () => ({ processed: 1, sent: 1, failed: 0, results: [] }),
      });
      const sendChunk = new TextDecoder().decode((await reader!.read()).value);
      expect(sendChunk).toContain("event: send\n");
      expect(sendChunk).toContain('"delta":1');

      ac.abort();

      // Shared preferences JSON must NOT enable IMAP IDLE from an unrelated generic `enabled: true`
      ctx.db
        .insert(appSettings)
        .values({
          key: "preferences",
          valueJson: JSON.stringify({ enabled: true, imapIdleEnabled: false }),
          updatedAt: Date.now(),
        })
        .run();
      expect(getImapIdleEnabled()).toBe(false);
      expect(
        parseImapIdleSettingJson(JSON.stringify({ enabled: true, imapIdleEnabled: false }), {
          allowGenericEnabled: true,
        })
      ).toBe(false);
      expect(
        parseImapIdleSettingJson(JSON.stringify({ enabled: true }), {
          allowGenericEnabled: false,
        })
      ).toBe(false);

      // IMAP IDLE setting persists, yet stays inactive in test runtime (never opens long-lived connection)
      expect(isImapIdleAllowedInRuntime()).toBe(false);
      setImapIdleEnabled(true);
      expect(getImapIdleEnabled()).toBe(true);
      expect(getSyncSchedulerStatus().imapIdleActive).toBe(false);

      // Overlapping scheduled sync tick blocks concurrent IDLE wake immediately
      let releaseSyncTick: () => void = () => undefined;
      const slowSyncPromise = runScheduledSyncTick({
        processScheduledSends: false,
        syncAccountFn: async () => {
          await new Promise<void>((resolve) => {
            releaseSyncTick = resolve;
          });
          return { syncedMessages: 0 };
        },
      });
      await Promise.resolve();
      const overlappedWake = await wakeAccountWithBackoff(account.id, {
        syncAccountFn: async () => ({ syncedMessages: 1 }),
      });
      expect(overlappedWake.skipped).toBe(true);
      expect(overlappedWake.reason).toBe("sync_tick_in_flight");
      releaseSyncTick();
      await slowSyncPromise;

      // Without injected mock sync fn, wakeAccountWithBackoff refuses external connection in test runtime
      const blockedWake = await wakeAccountWithBackoff(account.id);
      expect(blockedWake.skipped).toBe(true);
      expect(blockedWake.reason).toBe("test_runtime_blocked");

      // With injected mock failure, per-account backoff kicks in
      const failWake = await wakeAccountWithBackoff(account.id, {
        nowMs: 1_700_000_000_000,
        syncAccountFn: async () => {
          throw new Error("ETIMEDOUT");
        },
      });
      expect(failWake.ok).toBe(false);
      expect(failWake.backoffMs).toBeGreaterThan(0);

      const duringBackoff = await wakeAccountWithBackoff(account.id, {
        nowMs: 1_700_000_005_000,
        syncAccountFn: async () => ({ syncedMessages: 0 }),
      });
      expect(duringBackoff.skipped).toBe(true);
      expect(duringBackoff.reason).toBe("backoff_active");
    });
  });
});
