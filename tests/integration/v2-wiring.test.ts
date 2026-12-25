import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as testAccountRoute } from "@/app/api/accounts/[id]/test/route";
import { getDbContext } from "@/db";
import { accounts, contacts, messages, scheduledSends } from "@/db/schema";
import { parseOAuthCallbackSearch } from "@/lib/client/api";
import { createAccount } from "@/lib/mail/account-service";
import * as contactService from "@/lib/mail/contact-service";
import {
  buildImapAuthConfig,
  formatSafeImapError,
  syncAccount,
  testImapConnection,
} from "@/lib/mail/imap-sync";
import * as ruleService from "@/lib/mail/rule-service";
import { createScheduledSend } from "@/lib/mail/scheduled-send-service";
import {
  buildSmtpAuthConfig,
  sendMailViaAccount,
  testSmtpConnection,
} from "@/lib/mail/smtp-send";
import {
  getSyncSchedulerStatus,
  runScheduledSendTick,
  runScheduledSyncTick,
  setSyncIntervalMinutes,
  startSyncScheduler,
  stopSyncScheduler,
} from "@/lib/mail/sync-scheduler";
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME, generateCsrfPair } from "@/lib/security/http-guard";
import {
  decryptAccountOAuthTokens,
  saveOAuthAccountConnection,
} from "@/lib/security/oauth";
import { createIsolatedTestEnv, type IsolatedTestEnv } from "../helpers/test-env";
import { MockImapServer } from "../mocks/mock-imap-server";
import { MockSmtpServer } from "../mocks/mock-smtp-server";

function makeRawEmail(opts: {
  from: string;
  to: string;
  cc?: string;
  subject: string;
  text: string;
  messageId: string;
}): Buffer {
  return Buffer.from(
    [
      `From: ${opts.from}`,
      `To: ${opts.to}`,
      ...(opts.cc ? [`Cc: ${opts.cc}`] : []),
      `Subject: =?UTF-8?B?${Buffer.from(opts.subject, "utf8").toString("base64")}?=`,
      `Message-ID: ${opts.messageId}`,
      `Date: Thu, 25 Dec 2026 11:00:00 +0800`,
      `MIME-Version: 1.0`,
      `Content-Type: text/plain; charset=utf-8`,
      `Content-Transfer-Encoding: base64`,
      ``,
      Buffer.from(opts.text, "utf8").toString("base64"),
      ``,
    ].join("\r\n")
  );
}

describe("Maildock v2.0 Cross-Module Integration Wiring", () => {
  let env: IsolatedTestEnv;

  beforeEach(() => {
    env = createIsolatedTestEnv("maildock-v2-wiring-");
    delete process.env.MAILDOCK_GOOGLE_CLIENT_ID;
    delete process.env.MAILDOCK_GOOGLE_CLIENT_SECRET;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.MAILDOCK_GOOGLE_CLIENT_ID;
    delete process.env.MAILDOCK_GOOGLE_CLIENT_SECRET;
    env.cleanup();
  });

  it("builds XOAUTH2 vs password auth configs accurately and parses OAuth callback URL query params", () => {
    expect(
      buildImapAuthConfig({
        authType: "oauth2",
        email: "alice@gmail.com",
        username: "ignored-user",
        accessToken: "ya29.token-1",
      })
    ).toEqual({
      user: "alice@gmail.com",
      accessToken: "ya29.token-1",
    });

    expect(
      buildImapAuthConfig({
        authType: "password",
        email: "bob@163.com",
        username: "bob@163.com",
        secret: "auth-code-123",
      })
    ).toEqual({
      user: "bob@163.com",
      pass: "auth-code-123",
    });

    expect(() =>
      buildImapAuthConfig({
        authType: "oauth2",
        email: "alice@gmail.com",
        username: "alice@gmail.com",
      })
    ).toThrow();

    expect(
      buildSmtpAuthConfig({
        authType: "oauth2",
        email: "alice@gmail.com",
        username: "ignored-user",
        accessToken: "ya29.token-2",
      })
    ).toEqual({
      type: "OAuth2",
      user: "alice@gmail.com",
      accessToken: "ya29.token-2",
    });

    expect(
      buildSmtpAuthConfig({
        authType: "password",
        email: "bob@163.com",
        username: "bob@163.com",
        secret: "smtp-secret",
      })
    ).toEqual({
      user: "bob@163.com",
      pass: "smtp-secret",
    });

    expect(parseOAuthCallbackSearch("?oauth=connected&provider=gmail")).toEqual({
      hasParams: true,
      status: "connected",
      error: null,
      provider: "gmail",
    });
    expect(parseOAuthCallbackSearch("?oauthError=Access%20denied&provider=outlook")).toEqual({
      hasParams: true,
      status: null,
      error: "Access denied",
      provider: "outlook",
    });
    expect(parseOAuthCallbackSearch("?tab=inbox")).toEqual({
      hasParams: false,
      status: null,
      error: null,
      provider: null,
    });
  });

  it("refreshes expiring OAuth2 token and authenticates IMAP sync, SMTP send, and /api/accounts/[id]/test via XOAUTH2", async () => {
    process.env.MAILDOCK_GOOGLE_CLIENT_ID = "google-client-xoauth2";
    process.env.MAILDOCK_GOOGLE_CLIENT_SECRET = "google-secret-xoauth2";

    const refreshedAccessToken = "ya29.fresh-xoauth2-access-token";
    const imap = new MockImapServer({
      cert: env.tlsCert,
      key: env.tlsKey,
      expectedUser: "oauth.alice@gmail.com",
      expectedPass: "should-never-use-password",
      expectedAccessToken: refreshedAccessToken,
    });
    imap.appendMessage(
      "INBOX",
      makeRawEmail({
        from: "Google Team <team@google.com>",
        to: "oauth.alice@gmail.com",
        subject: "XOAUTH2 同步测试邮件",
        text: "XOAUTH2 IMAP authentication works.",
        messageId: "<xoauth2-inbox-1@gmail.com>",
      })
    );

    const smtp = new MockSmtpServer({
      cert: env.tlsCert,
      key: env.tlsKey,
      expectedUser: "oauth.alice@gmail.com",
      expectedPass: "should-never-use-password",
      expectedAccessToken: refreshedAccessToken,
    });

    const imapPort = await imap.start();
    const smtpPort = await smtp.start();

    try {
      const now = Date.now();
      const saved = saveOAuthAccountConnection({
        provider: "gmail",
        email: "oauth.alice@gmail.com",
        displayName: "OAuth Alice",
        tokens: {
          provider: "gmail",
          accessToken: "ya29.stale-expired-token",
          refreshToken: "1//valid-refresh-token",
          tokenType: "Bearer",
          scope: "openid email profile https://mail.google.com/",
          expiresAt: now + 5_000, // Within 60s refresh buffer -> triggers auto refresh!
          idTokenPresent: true,
          updatedAt: now,
        },
        nowMs: now,
      });

      const ctx = getDbContext();
      ctx.db
        .update(accounts)
        .set({
          imapHost: "127.0.0.1",
          imapPort,
          imapSecurity: "tls",
          smtpHost: "127.0.0.1",
          smtpPort,
          smtpSecurity: "tls",
        })
        .where(eq(accounts.id, saved.accountId))
        .run();

      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            access_token: refreshedAccessToken,
            token_type: "Bearer",
            expires_in: 3600,
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
      );

      // 1. /api/accounts/[id]/test triggers token refresh + XOAUTH2 verification for both IMAP and SMTP
      const { nonce, token } = generateCsrfPair();
      const testRes = await testAccountRoute(
        new NextRequest(`http://127.0.0.1:3000/api/accounts/${saved.accountId}/test`, {
          method: "POST",
          headers: {
            host: "127.0.0.1:3000",
            origin: "http://127.0.0.1:3000",
            cookie: `${CSRF_COOKIE_NAME}=${nonce}`,
            [CSRF_HEADER_NAME]: token,
          },
        }),
        { params: Promise.resolve({ id: saved.accountId }) }
      );
      expect(testRes.status).toBe(200);
      expect(await testRes.json()).toMatchObject({ ok: true, imap: { ok: true }, smtp: { ok: true } });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(imap.receivedAuthMethods).toContain("XOAUTH2");
      expect(smtp.receivedAuthMethods).toContain("XOAUTH2");

      // Verify refreshed token was re-encrypted and persisted in SQLite
      const updatedAcc = ctx.db
        .select()
        .from(accounts)
        .where(eq(accounts.id, saved.accountId))
        .get()!;
      const bundle = decryptAccountOAuthTokens(updatedAcc.id, updatedAcc.encryptedOauthTokens!);
      expect(bundle.accessToken).toBe(refreshedAccessToken);
      expect(bundle.refreshToken).toBe("1//valid-refresh-token");

      // 2. Subsequent syncAccount + sendMailViaAccount reuse the refreshed encrypted XOAUTH2 token
      const syncRes = await syncAccount(saved.accountId, {
        allowLoopbackMock: true,
        tlsExtraCa: env.tlsCert,
      });
      expect(syncRes.syncedMessages).toBe(1);
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      const sendRes = await sendMailViaAccount(
        {
          accountId: saved.accountId,
          to: ["recipient@partner.com"],
          subject: "Sent over XOAUTH2",
          textBody: "Hello via XOAUTH2 SMTP!",
        },
        { allowLoopbackMock: true, tlsExtraCa: env.tlsCert }
      );
      expect(sendRes.messageId).toBeTruthy();
      expect(smtp.receivedMessages).toHaveLength(1);
      expect(smtp.receivedMessages[0]?.rcptTo).toEqual(["recipient@partner.com"]);

      // Direct test helpers also support XOAUTH2 cleanly
      expect((await testImapConnection(updatedAcc, { allowLoopbackMock: true, tlsExtraCa: env.tlsCert })).ok).toBe(true);
      expect((await testSmtpConnection(saved.accountId, { allowLoopbackMock: true, tlsExtraCa: env.tlsCert })).ok).toBe(true);

      // Missing refresh token on expired OAuth2 account fails safely without leaking secrets
      const broken = saveOAuthAccountConnection({
        provider: "gmail",
        email: "expired.oauth@gmail.com",
        displayName: "Expired OAuth",
        tokens: {
          provider: "gmail",
          accessToken: "ya29.expired",
          refreshToken: null,
          tokenType: "Bearer",
          scope: null,
          expiresAt: now - 10_000,
          idTokenPresent: false,
          updatedAt: now,
        },
      });
      ctx.db
        .update(accounts)
        .set({ imapHost: "127.0.0.1", imapPort, smtpHost: "127.0.0.1", smtpPort })
        .where(eq(accounts.id, broken.accountId))
        .run();

      const brokenRes = await testAccountRoute(
        new NextRequest(`http://127.0.0.1:3000/api/accounts/${broken.accountId}/test`, {
          method: "POST",
          headers: {
            host: "127.0.0.1:3000",
            origin: "http://127.0.0.1:3000",
            cookie: `${CSRF_COOKIE_NAME}=${nonce}`,
            [CSRF_HEADER_NAME]: token,
          },
        }),
        { params: Promise.resolve({ id: broken.accountId }) }
      );
      expect(brokenRes.status).toBe(400);
      const brokenJson = (await brokenRes.json()) as { ok: boolean; error: string };
      expect(brokenJson.ok).toBe(false);
      expect(brokenJson.error).toContain("OAuth2");
      expect(formatSafeImapError(new Error("generic")).length).toBeGreaterThan(0);
    } finally {
      await imap.stop();
      await smtp.stop();
    }
  });

  it("auto-applies enabled rules & aggregates contacts on new synced mail, processes due scheduled sends on scheduler ticks, and isolates errors", async () => {
    const imap = new MockImapServer({
      cert: env.tlsCert,
      key: env.tlsKey,
      expectedUser: "alice@163.com",
      expectedPass: "163-secret-code",
    });
    imap.appendMessage(
      "INBOX",
      makeRawEmail({
        from: "VIP Partner <vip@partner.com>",
        to: "alice@163.com, Teammate <teammate@partner.com>",
        cc: "Manager <manager@partner.com>",
        subject: "VIP 季度结算通知",
        text: "请优先处理。",
        messageId: "<vip-msg-1@partner.com>",
      })
    );

    const smtp = new MockSmtpServer({
      cert: env.tlsCert,
      key: env.tlsKey,
      expectedUser: "alice@163.com",
      expectedPass: "163-secret-code",
    });

    const imapPort = await imap.start();
    const smtpPort = await smtp.start();

    try {
      const acc = createAccount({
        provider: "163",
        email: "alice@163.com",
        displayName: "Alice",
        secret: "163-secret-code",
        imapHost: "127.0.0.1",
        imapPort,
        imapSecurity: "tls",
        smtpHost: "127.0.0.1",
        smtpPort,
        smtpSecurity: "tls",
      });

      // Enabled rule should automatically match newly synced message
      ruleService.createRule({
        name: "Auto-triage VIP partner",
        accountId: acc.id,
        conditions: [{ field: "from", operator: "contains", value: "vip@partner.com" }],
        actions: [
          { type: "mark_read" },
          { type: "star" },
          { type: "move_custom_folder", value: "VIP客户" },
        ],
      });

      // Disabled rule must NOT apply
      ruleService.createRule({
        name: "Disabled Trash Rule",
        enabled: false,
        accountId: acc.id,
        conditions: [{ field: "from", operator: "contains", value: "vip@partner.com" }],
        actions: [{ type: "delete" }],
      });

      const baseNow = Date.now();
      const sched = createScheduledSend(
        {
          accountId: acc.id,
          sendAt: baseNow + 60_000,
          to: ["scheduled.dest@partner.com"],
          subject: "定时发送集成测试",
          textBody: "Scheduled email body.",
        },
        { nowMs: baseNow }
      );
      // Force due by setting sendAt into the past
      const ctx = getDbContext();
      ctx.db
        .update(scheduledSends)
        .set({ sendAt: baseNow - 5_000 })
        .where(eq(scheduledSends.id, sched.id))
        .run();

      // Run full scheduler tick: syncs IMAP + applies rules + aggregates contacts + processes due scheduled send
      const tickReport = await runScheduledSyncTick({
        syncOptions: { allowLoopbackMock: true, tlsExtraCa: env.tlsCert },
        sendOptions: { allowLoopbackMock: true, tlsExtraCa: env.tlsCert },
      });
      expect(tickReport.results).toEqual([{ accountId: acc.id, email: "alice@163.com", ok: true }]);
      expect(tickReport.scheduledSends).toEqual({ processed: 1, sent: 1, failed: 0 });

      // 1. Newly synced message automatically hit enabled rule and was NOT reverted by flag refresh
      const syncedMsgs = ctx.db
        .select()
        .from(messages)
        .where(eq(messages.accountId, acc.id))
        .all();
      const inbound = syncedMsgs.find((m) => m.messageId === "<vip-msg-1@partner.com>");
      expect(inbound).toBeDefined();
      expect(inbound?.isRead).toBe(true);
      expect(inbound?.isStarred).toBe(true);
      expect(inbound?.customFolder).toBe("VIP客户");
      expect(inbound?.folderRole).toBe("inbox");

      // 2. Contacts aggregated from synced inbound (From/To/Cc) AND scheduled outbound send
      const contactRows = ctx.db.select().from(contacts).all();
      const byEmail = new Map(contactRows.map((c) => [c.email, c]));
      expect(byEmail.get("vip@partner.com")?.displayName).toBe("VIP Partner");
      expect(byEmail.get("vip@partner.com")?.hitCount).toBe(1);
      expect(byEmail.get("teammate@partner.com")?.hitCount).toBe(1);
      expect(byEmail.get("manager@partner.com")?.hitCount).toBe(1);
      expect(byEmail.get("scheduled.dest@partner.com")?.hitCount).toBe(1);

      // 3. Scheduled send marked sent & delivered via MockSmtpServer
      const updatedSched = ctx.db
        .select()
        .from(scheduledSends)
        .where(eq(scheduledSends.id, sched.id))
        .get()!;
      expect(updatedSched.status).toBe("sent");
      expect(smtp.receivedMessages).toHaveLength(1);
      expect(smtp.receivedMessages[0]?.rcptTo).toEqual(["scheduled.dest@partner.com"]);

      // 4. Re-syncing without new messages must NOT double-count contact hitCount
      await syncAccount(acc.id, { allowLoopbackMock: true, tlsExtraCa: env.tlsCert });
      const vipAfterSecondSync = ctx.db
        .select()
        .from(contacts)
        .where(eq(contacts.email, "vip@partner.com"))
        .get()!;
      expect(vipAfterSecondSync.hitCount).toBe(1);

      // 5. Post-sync exception in rule/contact hooks must NEVER fail syncAccount
      imap.appendMessage(
        "INBOX",
        makeRawEmail({
          from: "resilient@partner.com",
          to: "alice@163.com",
          subject: "容错测试邮件",
          text: "Even if rules or contacts throw, sync succeeds.",
          messageId: "<resilient-msg-2@partner.com>",
        })
      );
      vi.spyOn(ruleService, "applyRulesToMessage").mockImplementationOnce(() => {
        throw new Error("Simulated rule failure");
      });
      vi.spyOn(contactService, "upsertContactsFromAddresses").mockImplementationOnce(() => {
        throw new Error("Simulated contact failure");
      });
      const resilientSync = await syncAccount(acc.id, {
        allowLoopbackMock: true,
        tlsExtraCa: env.tlsCert,
      });
      expect(resilientSync.syncedMessages).toBe(1);

      // 6. Scheduler test-env guard, single-flight lock for scheduled sends, and error isolation
      setSyncIntervalMinutes(0);
      expect(startSyncScheduler().running).toBe(false);
      stopSyncScheduler();

      let schedCalls = 0;
      let releaseSched!: () => void;
      const gate = new Promise<void>((resolve) => {
        releaseSched = resolve;
      });
      const s1 = runScheduledSendTick({
        processFn: async () => {
          schedCalls += 1;
          await gate;
          return { processed: 1, sent: 1, failed: 0, results: [] };
        },
      });
      const s2 = runScheduledSendTick({
        processFn: async () => {
          schedCalls += 1;
          return { processed: 0, sent: 0, failed: 0, results: [] };
        },
      });
      releaseSched();
      const [sr1, sr2] = await Promise.all([s1, s2]);
      expect(schedCalls).toBe(1);
      expect(sr1).toEqual(sr2);

      const errSched = await runScheduledSendTick({
        processFn: async () => {
          throw new Error("Simulated scheduled send exception");
        },
      });
      expect(errSched).toEqual({ processed: 0, sent: 0, failed: 0 });
      expect(getSyncSchedulerStatus().running).toBe(false);
    } finally {
      await imap.stop();
      await smtp.stop();
    }
  });
});
