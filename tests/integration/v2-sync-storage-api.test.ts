import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as postAccountsRoute } from "@/app/api/accounts/route";
import { POST as syncAccountRoute } from "@/app/api/accounts/[id]/sync/route";
import { POST as loginRoute } from "@/app/api/auth/login/route";
import { GET as getCsrfRoute } from "@/app/api/csrf/route";
import { GET as downloadAttachmentRoute } from "@/app/api/messages/[id]/attachments/[attId]/route";
import { GET as getMessageBodyRoute } from "@/app/api/messages/[id]/body/route";
import { GET as getInlineImageRoute } from "@/app/api/messages/[id]/inline/[cid]/route";
import { GET as getMessageDetailRoute } from "@/app/api/messages/[id]/route";
import { GET as getMessagesRoute } from "@/app/api/messages/route";
import { GET as getSyncSettingsRoute, PATCH as patchSyncSettingsRoute } from "@/app/api/settings/sync/route";
import { POST as purgeStorageCacheRoute } from "@/app/api/storage/purge-cache/route";
import { GET as getStorageRoute } from "@/app/api/storage/route";
import { GET as getThreadRoute } from "@/app/api/threads/[threadId]/route";
import { getDbContext } from "@/db";
import { accounts, attachments, messages } from "@/db/schema";
import { createAccount } from "@/lib/mail/account-service";
import { syncAccount } from "@/lib/mail/imap-sync";
import { SESSION_COOKIE_NAME } from "@/lib/security/auth";
import { encryptSecret } from "@/lib/security/crypto";
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME, generateCsrfPair } from "@/lib/security/http-guard";
import { hashPasswordScrypt } from "@/lib/security/password";
import { createIsolatedTestEnv, type IsolatedTestEnv } from "../helpers/test-env";
import { MockImapServer } from "../mocks/mock-imap-server";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64"
);

function makeDatedMime(opts: {
  from: string;
  to: string;
  subject: string;
  text: string;
  html?: string;
  messageId: string;
  inReplyTo?: string;
  references?: string;
  dateRfc2822: string;
  inlineCid?: { cid: string; filename: string; mimeType: string; content: Buffer };
  icsText?: string;
}): Buffer {
  const boundary = `----MaildockV2_${crypto.randomUUID().slice(0, 8)}`;
  const headers = [
    `From: ${opts.from}`,
    `To: ${opts.to}`,
    `Subject: =?UTF-8?B?${Buffer.from(opts.subject, "utf8").toString("base64")}?=`,
    `Message-ID: ${opts.messageId}`,
    ...(opts.inReplyTo ? [`In-Reply-To: ${opts.inReplyTo}`] : []),
    ...(opts.references ? [`References: ${opts.references}`] : []),
    `Date: ${opts.dateRfc2822}`,
    `MIME-Version: 1.0`,
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    ``,
    `--${boundary}`,
    `Content-Type: text/html; charset=utf-8`,
    `Content-Transfer-Encoding: base64`,
    ``,
    Buffer.from(opts.html || `<p>${opts.text}</p>`, "utf8").toString("base64"),
    ``,
  ];

  const parts: Buffer[] = [Buffer.from(headers.join("\r\n"))];
  if (opts.inlineCid) {
    parts.push(
      Buffer.from(
        [
          `--${boundary}`,
          `Content-Type: ${opts.inlineCid.mimeType}; name="${opts.inlineCid.filename}"`,
          `Content-Disposition: inline; filename="${opts.inlineCid.filename}"`,
          `Content-ID: <${opts.inlineCid.cid}>`,
          `Content-Transfer-Encoding: base64`,
          ``,
          opts.inlineCid.content.toString("base64"),
          ``,
        ].join("\r\n")
      )
    );
  }
  if (opts.icsText) {
    parts.push(
      Buffer.from(
        [
          `--${boundary}`,
          `Content-Type: text/calendar; charset=utf-8; method=REQUEST`,
          `Content-Disposition: attachment; filename="meeting.ics"`,
          `Content-Transfer-Encoding: base64`,
          ``,
          Buffer.from(opts.icsText, "utf8").toString("base64"),
          ``,
        ].join("\r\n")
      )
    );
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return Buffer.concat(parts);
}

describe("Maildock v2.0 Integration Tests: Sync Window, Thread API, Inline CID, Storage & Online Auth", () => {
  let env: IsolatedTestEnv;

  beforeEach(() => {
    env = createIsolatedTestEnv("maildock-v2-integ-");
  });

  afterEach(() => {
    delete process.env.MAILDOCK_STORAGE_QUOTA_GB;
    env.cleanup();
  });

  it("enforces initial syncWindowDays via IMAP SINCE and supports on-demand loadOlder backfill without duplicating or losing messages", async () => {
    const imap = new MockImapServer({
      cert: env.tlsCert,
      key: env.tlsKey,
      expectedUser: "window@163.com",
      expectedPass: "window-auth",
    });

    const now = Date.now();
    const oldDate = new Date(now - 200 * 86_400_000).toUTCString();
    const recentDate = new Date(now - 5 * 86_400_000).toUTCString();

    imap.appendMessage(
      "INBOX",
      makeDatedMime({
        from: "archive@corp.com",
        to: "window@163.com",
        subject: "200天前的历史邮件",
        text: "这是很久以前的邮件。",
        messageId: "<old-200d@corp.com>",
        dateRfc2822: oldDate,
      })
    );

    imap.appendMessage(
      "INBOX",
      makeDatedMime({
        from: "colleague@corp.com",
        to: "window@163.com",
        subject: "5天前的新邮件",
        text: "这是最近的邮件。",
        messageId: "<recent-5d@corp.com>",
        dateRfc2822: recentDate,
      })
    );

    const imapPort = await imap.start();
    try {
      const acc90 = createAccount({
        provider: "163",
        email: "window@163.com",
        secret: "window-auth",
        syncWindowDays: 90,
        imapHost: "127.0.0.1",
        imapPort,
        imapSecurity: "tls",
        smtpHost: "127.0.0.1",
        smtpPort: 465,
        smtpSecurity: "tls",
      });
      expect(acc90.syncWindowDays).toBe(90);

      const firstSync = await syncAccount(acc90.id, {
        allowLoopbackMock: true,
        tlsExtraCa: env.tlsCert,
      });
      expect(firstSync.syncedMessages).toBe(1);

      const ctx = getDbContext();
      let dbMsgs = ctx.db.select().from(messages).where(eq(messages.accountId, acc90.id)).all();
      expect(dbMsgs).toHaveLength(1);
      expect(dbMsgs[0]?.subject).toBe("5天前的新邮件");

      const { nonce, token } = generateCsrfPair();
      const olderRes = await syncAccountRoute(
        new NextRequest(`http://127.0.0.1:3000/api/accounts/${acc90.id}/sync`, {
          method: "POST",
          headers: {
            host: "127.0.0.1:3000",
            origin: "http://127.0.0.1:3000",
            cookie: `${CSRF_COOKIE_NAME}=${nonce}`,
            [CSRF_HEADER_NAME]: token,
            "content-type": "application/json",
          },
          body: JSON.stringify({ loadOlder: true, olderBatchSize: 20 }),
        }),
        { params: Promise.resolve({ id: acc90.id }) }
      );
      expect(olderRes.status).toBe(200);
      const olderJson = (await olderRes.json()) as { result: { syncedMessages: number } };
      expect(olderJson.result.syncedMessages).toBe(1);

      dbMsgs = ctx.db.select().from(messages).where(eq(messages.accountId, acc90.id)).all();
      expect(dbMsgs).toHaveLength(2);
      expect(dbMsgs.map((m) => m.subject)).toContain("200天前的历史邮件");

      // M5: Reject strict number coercion failures (boolean/string)
      const badSyncBody = await syncAccountRoute(
        new NextRequest(`http://127.0.0.1:3000/api/accounts/${acc90.id}/sync`, {
          method: "POST",
          headers: {
            host: "127.0.0.1:3000",
            origin: "http://127.0.0.1:3000",
            cookie: `${CSRF_COOKIE_NAME}=${nonce}`,
            [CSRF_HEADER_NAME]: token,
            "content-type": "application/json",
          },
          body: JSON.stringify({ syncWindowDays: false, olderBatchSize: true }),
        }),
        { params: Promise.resolve({ id: acc90.id }) }
      );
      expect(badSyncBody.status).toBe(400);
    } finally {
      await imap.stop();
    }
  });

  it("serves SQL thread grouping, H1 server-inlined data: cid images, M2 %-encoded params, M5 strict date/int validation, M6 symlink rejection, and storage/sync APIs", async () => {
    const imap = new MockImapServer({
      cert: env.tlsCert,
      key: env.tlsKey,
      expectedUser: "v2user@163.com",
      expectedPass: "v2-auth",
    });

    const icsContent = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "METHOD:REQUEST",
      "BEGIN:VEVENT",
      "UID:v2-sync-kickoff@corp.com",
      "SUMMARY:v2.0 发布对齐会",
      "LOCATION:线上腾讯会议",
      "ORGANIZER;CN=PM:mailto:pm@corp.com",
      "DTSTART:20261228T090000Z",
      "DTEND:20261228T100000Z",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");

    const now = Date.now();
    imap.appendMessage(
      "INBOX",
      makeDatedMime({
        from: "pm@corp.com",
        to: "v2user@163.com",
        subject: "v2.0 联合联调",
        text: "请查收会议和LOGO",
        html: `<p>请查收会议和内嵌LOGO</p><img src="cid:brand%logo@corp.com" alt="Logo" /><img src="https://spy.bad/pixel.png" />`,
        messageId: "<t-root@corp.com>",
        dateRfc2822: new Date(now - 60_000).toUTCString(),
        inlineCid: {
          cid: "brand%logo@corp.com",
          filename: "logo.png",
          mimeType: "image/png",
          content: TINY_PNG,
        },
        icsText: icsContent,
      })
    );

    imap.appendMessage(
      "INBOX",
      makeDatedMime({
        from: "qa@corp.com",
        to: "v2user@163.com",
        subject: "Re: v2.0 联合联调",
        text: "测试已完成准备。",
        messageId: "<t-reply@corp.com>",
        inReplyTo: "<t-root@corp.com>",
        references: "<t-root@corp.com>",
        dateRfc2822: new Date(now - 10_000).toUTCString(),
      })
    );

    const imapPort = await imap.start();
    try {
      const account = createAccount({
        provider: "163",
        email: "v2user@163.com",
        secret: "v2-auth",
        imapHost: "127.0.0.1",
        imapPort,
        imapSecurity: "tls",
        smtpHost: "127.0.0.1",
        smtpPort: 465,
        smtpSecurity: "tls",
      });

      const syncRes = await syncAccount(account.id, {
        allowLoopbackMock: true,
        tlsExtraCa: env.tlsCert,
      });
      expect(syncRes.syncedMessages).toBe(2);

      // 1. Thread mode groups the 2 messages into 1 thread
      const threadListRes = await getMessagesRoute(
        new NextRequest("http://127.0.0.1:3000/api/messages?groupBy=thread", {
          headers: { host: "127.0.0.1:3000" },
        })
      );
      expect(threadListRes.status).toBe(200);
      const threadList = (await threadListRes.json()) as {
        total: number;
        groupBy: string;
        messages: Array<{ id: string; threadId: string; threadCount: number; subject: string }>;
        threads: Array<{ threadId: string; messageCount: number; participants: unknown[] }>;
      };
      expect(threadList.groupBy).toBe("thread");
      expect(threadList.total).toBe(1);
      expect(threadList.threads[0]?.messageCount).toBe(2);
      expect(threadList.messages[0]?.threadCount).toBe(2);

      const threadId = threadList.threads[0]!.threadId;

      // M5: Strict date & query parameter validation
      for (const badQuery of [
        "dateFrom=yesterday",
        "dateFrom=2026-02-31",
        "dateTo=May+1+2026",
        "dateFrom=-5",
        `accountId=${"a".repeat(129)}`,
        `folder=${"f".repeat(65)}`,
      ]) {
        const badRes = await getMessagesRoute(
          new NextRequest(`http://127.0.0.1:3000/api/messages?${badQuery}`, {
            headers: { host: "127.0.0.1:3000" },
          })
        );
        expect(badRes.status).toBe(400);
      }

      // 2. Thread detail endpoint returns chronological messages with H1 inline data: URI
      const threadDetailRes = await getThreadRoute(
        new NextRequest(`http://127.0.0.1:3000/api/threads/${threadId}`, {
          headers: { host: "127.0.0.1:3000" },
        }),
        { params: Promise.resolve({ threadId }) }
      );
      expect(threadDetailRes.status).toBe(200);
      const threadDetail = (await threadDetailRes.json()) as {
        thread: { messageCount: number };
        messages: Array<{ id: string; ics: { summary: string } | null; sanitizedHtml: string }>;
      };
      const ctx = getDbContext();
      const firstMsg = ctx.db.select().from(messages).where(eq(messages.messageId, "<t-root@corp.com>")).get()!;

      expect(threadDetail.thread.messageCount).toBe(2);
      expect(threadDetail.messages[0]?.ics?.summary).toBe("v2.0 发布对齐会");
      expect(threadDetail.messages[0]?.sanitizedHtml).toContain(
        `data:image/png;base64,${TINY_PNG.toString("base64")}`
      );
      expect(threadDetail.messages[0]?.sanitizedHtml).not.toContain("/api/messages/");
      expect(threadDetail.messages[0]?.sanitizedHtml).not.toContain("spy.bad");

      // 3. Message body enforces strict img-src data: CSP without 'self' and preserves inline data: URI
      const bodyRes = await getMessageBodyRoute(
        new NextRequest(`http://127.0.0.1:3000/api/messages/${firstMsg.id}/body?allowRemote=0&theme=tokyo-night`, {
          headers: { host: "127.0.0.1:3000" },
        }),
        { params: Promise.resolve({ id: firstMsg.id }) }
      );
      expect(bodyRes.status).toBe(200);
      const bodyCsp = bodyRes.headers.get("content-security-policy") ?? "";
      expect(bodyCsp).toContain("img-src data:;");
      expect(bodyCsp).not.toContain("img-src data: 'self'");
      expect(bodyCsp).not.toContain("https:");
      const bodyHtml = await bodyRes.text();
      expect(bodyHtml).toContain(`data:image/png;base64,${TINY_PNG.toString("base64")}`);
      expect(bodyHtml).toContain('data-theme="tokyo-night"');
      expect(bodyHtml).not.toContain("spy.bad");

      // Low: GET /api/messages/[id]?theme=tokyo-night forwards theme cleanly
      const themedDetailRes = await getMessageDetailRoute(
        new NextRequest(`http://127.0.0.1:3000/api/messages/${firstMsg.id}?theme=tokyo-night`, {
          headers: { host: "127.0.0.1:3000" },
        }),
        { params: Promise.resolve({ id: firstMsg.id }) }
      );
      const themedDetailJson = (await themedDetailRes.json()) as {
        message: { sandboxedHtml: string; ics: { summary: string } | null };
      };
      expect(themedDetailJson.message.sandboxedHtml).toContain('data-theme="tokyo-night"');
      expect(themedDetailJson.message.ics?.summary).toBe("v2.0 发布对齐会");

      // 4. M2: Inline CID & Thread ID containing literal '%' work without double decodeURIComponent failure
      const inlinePctRes = await getInlineImageRoute(
        new NextRequest(
          `http://127.0.0.1:3000/api/messages/${firstMsg.id}/inline/brand%25logo%40corp.com`,
          { headers: { host: "127.0.0.1:3000" } }
        ),
        {
          params: Promise.resolve({
            id: firstMsg.id,
            // Next.js already decoded URL once before passing params to handler
            cid: "brand%logo@corp.com",
          }),
        }
      );
      expect(inlinePctRes.status).toBe(200);
      expect(inlinePctRes.headers.get("x-content-type-options")).toBe("nosniff");
      expect(inlinePctRes.headers.get("content-type")).toBe("image/png");

      const pctThreadMsgId = crypto.randomUUID();
      ctx.db
        .insert(messages)
        .values({
          id: pctThreadMsgId,
          accountId: account.id,
          folderRole: "inbox",
          remoteFolder: "INBOX",
          threadId: "thr_50%off_promo",
          subject: "50% Off",
          dateMs: now,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      const pctThreadRes = await getThreadRoute(
        new NextRequest("http://127.0.0.1:3000/api/threads/thr_50%25off_promo", {
          headers: { host: "127.0.0.1:3000" },
        }),
        { params: Promise.resolve({ threadId: "thr_50%off_promo" }) }
      );
      expect(pctThreadRes.status).toBe(200);

      // 5. M6: Symlink in attachmentsDir is rejected with 403 on download & inline endpoints
      const outsideSecret = path.join(env.rootDir, "secret-outside.png");
      fs.writeFileSync(outsideSecret, TINY_PNG);
      const symlinkKey = "bad-symlink.bin";
      fs.symlinkSync(outsideSecret, path.join(env.dataDir, "attachments", symlinkKey));
      const symlinkAttId = crypto.randomUUID();
      ctx.db
        .insert(attachments)
        .values({
          id: symlinkAttId,
          messageId: firstMsg.id,
          accountId: account.id,
          filename: "symlink.png",
          mimeType: "image/png",
          size: TINY_PNG.length,
          contentId: "symlink-cid",
          isInline: true,
          isBlocked: false,
          storageKey: symlinkKey,
          createdAt: now,
        })
        .run();

      const symlinkDl = await downloadAttachmentRoute(
        new NextRequest(`http://127.0.0.1:3000/api/messages/${firstMsg.id}/attachments/${symlinkAttId}`, {
          headers: { host: "127.0.0.1:3000" },
        }),
        { params: Promise.resolve({ id: firstMsg.id, attId: symlinkAttId }) }
      );
      expect(symlinkDl.status).toBe(403);

      const symlinkInline = await getInlineImageRoute(
        new NextRequest(`http://127.0.0.1:3000/api/messages/${firstMsg.id}/inline/symlink-cid`, {
          headers: { host: "127.0.0.1:3000" },
        }),
        { params: Promise.resolve({ id: firstMsg.id, cid: "symlink-cid" }) }
      );
      expect(symlinkInline.status).toBe(403);

      // 6. Storage & Sync Settings APIs (including M5 strict int check)
      const { nonce, token } = generateCsrfPair();
      const mutHeaders = {
        host: "127.0.0.1:3000",
        origin: "http://127.0.0.1:3000",
        cookie: `${CSRF_COOKIE_NAME}=${nonce}`,
        [CSRF_HEADER_NAME]: token,
        "content-type": "application/json",
      };

      const storageRes = await getStorageRoute(
        new NextRequest("http://127.0.0.1:3000/api/storage", {
          headers: { host: "127.0.0.1:3000" },
        })
      );
      expect(storageRes.status).toBe(200);
      const storageData = (await storageRes.json()) as {
        quotaGb: number;
        purgeableCacheBytes: number;
        localRetainedBytes: number;
      };
      expect(storageData.quotaGb).toBe(20);
      expect(storageData.purgeableCacheBytes).toBeGreaterThan(0);

      const purgeRes = await purgeStorageCacheRoute(
        new NextRequest("http://127.0.0.1:3000/api/storage/purge-cache", {
          method: "POST",
          headers: mutHeaders,
          body: JSON.stringify({ scope: "non_inline" }),
        })
      );
      expect(purgeRes.status).toBe(200);
      expect(((await purgeRes.json()) as { purgedCount: number }).purgedCount).toBe(1);

      const syncGetRes = await getSyncSettingsRoute(
        new NextRequest("http://127.0.0.1:3000/api/settings/sync", {
          headers: { host: "127.0.0.1:3000" },
        })
      );
      expect(((await syncGetRes.json()) as { syncIntervalMinutes: number }).syncIntervalMinutes).toBe(3);

      // M5: Reject boolean / string / empty string / null coercion on PATCH /api/settings/sync
      for (const badVal of [7, "", null, false, true, "3"]) {
        const badSyncPatch = await patchSyncSettingsRoute(
          new NextRequest("http://127.0.0.1:3000/api/settings/sync", {
            method: "PATCH",
            headers: mutHeaders,
            body: JSON.stringify({ syncIntervalMinutes: badVal }),
          })
        );
        expect(badSyncPatch.status).toBe(400);
      }

      const syncPatchOk = await patchSyncSettingsRoute(
        new NextRequest("http://127.0.0.1:3000/api/settings/sync", {
          method: "PATCH",
          headers: mutHeaders,
          body: JSON.stringify({ syncIntervalMinutes: 10 }),
        })
      );
      expect(syncPatchOk.status).toBe(200);
    } finally {
      await imap.stop();
    }
  });

  it("enforces online authentication, CSRF, and strict syncWindowDays validation across v2 endpoints", async () => {
    const publicOrigin = "https://mail.example.com";
    process.env.MAILDOCK_MODE = "online";
    process.env.MAILDOCK_TRUST_PROXY = "true";
    process.env.MAILDOCK_PUBLIC_ORIGIN = publicOrigin;
    process.env.MAILDOCK_AUTH_USERNAME = "admin";
    process.env.MAILDOCK_AUTH_PASSWORD_HASH = hashPasswordScrypt("OnlineV2StrongPass#2026");

    const mkOnline = (p: string, method = "GET", headers: Record<string, string> = {}, body?: string) =>
      new NextRequest(`${publicOrigin}${p}`, {
        method,
        headers: {
          host: "mail.example.com",
          "x-forwarded-proto": "https",
          "x-forwarded-for": "203.0.113.10",
          ...headers,
        },
        body,
      });

    expect(
      (
        await getThreadRoute(mkOnline("/api/threads/thr_missing"), {
          params: Promise.resolve({ threadId: "thr_missing" }),
        })
      ).status
    ).toBe(401);
    expect(
      (
        await getInlineImageRoute(mkOnline("/api/messages/m1/inline/cid1"), {
          params: Promise.resolve({ id: "m1", cid: "cid1" }),
        })
      ).status
    ).toBe(401);
    expect((await getStorageRoute(mkOnline("/api/storage"))).status).toBe(401);
    expect(
      (
        await purgeStorageCacheRoute(
          mkOnline("/api/storage/purge-cache", "POST", { origin: publicOrigin })
        )
      ).status
    ).toBe(401);
    expect((await getSyncSettingsRoute(mkOnline("/api/settings/sync"))).status).toBe(401);

    const csrfRes = await getCsrfRoute(mkOnline("/api/csrf"));
    const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
    const csrfNonce =
      (csrfRes.headers.get("set-cookie") ?? "").match(new RegExp(`${CSRF_COOKIE_NAME}=([^;]+)`))?.[1] ?? "";

    const loginRes = await loginRoute(
      mkOnline(
        "/api/auth/login",
        "POST",
        {
          origin: publicOrigin,
          "content-type": "application/json",
          cookie: `${CSRF_COOKIE_NAME}=${csrfNonce}`,
          [CSRF_HEADER_NAME]: csrfToken,
        },
        JSON.stringify({ username: "admin", password: "OnlineV2StrongPass#2026" })
      )
    );
    expect(loginRes.status).toBe(200);
    const sessionToken =
      (loginRes.headers.get("set-cookie") ?? "").match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`))?.[1] ?? "";
    const sessionCookie = `${CSRF_COOKIE_NAME}=${csrfNonce}; ${SESSION_COOKIE_NAME}=${sessionToken}`;

    // M5: Reject boolean/string coercion for syncWindowDays when creating account
    for (const badWin of [15, false, true, "90"]) {
      const badWinAccRes = await postAccountsRoute(
        mkOnline(
          "/api/accounts",
          "POST",
          {
            origin: publicOrigin,
            "content-type": "application/json",
            cookie: sessionCookie,
            [CSRF_HEADER_NAME]: csrfToken,
          },
          JSON.stringify({
            provider: "163",
            email: "badwin@163.com",
            secret: "auth-secret-123",
            syncWindowDays: badWin,
          })
        )
      );
      expect(badWinAccRes.status).toBe(400);
    }

    expect(
      (
        await purgeStorageCacheRoute(
          mkOnline("/api/storage/purge-cache", "POST", {
            origin: publicOrigin,
            cookie: sessionCookie,
            [CSRF_HEADER_NAME]: csrfToken,
          })
        )
      ).status
    ).toBe(200);

    const ctx = getDbContext();
    const accId = crypto.randomUUID();
    const msgId = crypto.randomUUID();
    const attId = crypto.randomUUID();
    const key = `${attId}.bin`;
    const now = Date.now();
    fs.mkdirSync(path.join(env.dataDir, "attachments"), { recursive: true });
    fs.writeFileSync(path.join(env.dataDir, "attachments", key), TINY_PNG);

    ctx.db
      .insert(accounts)
      .values({
        id: accId,
        email: "inline@163.com",
        displayName: "Inline",
        provider: "163",
        imapHost: "imap.163.com",
        imapPort: 993,
        imapSecurity: "tls",
        smtpHost: "smtp.163.com",
        smtpPort: 465,
        smtpSecurity: "tls",
        username: "inline@163.com",
        encryptedSecret: encryptSecret("s", `account:${accId}:secret`),
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.db
      .insert(messages)
      .values({
        id: msgId,
        accountId: accId,
        folderRole: "inbox",
        remoteFolder: "INBOX",
        subject: "Online Inline",
        dateMs: now,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.db
      .insert(attachments)
      .values({
        id: attId,
        messageId: msgId,
        accountId: accId,
        filename: "pic.png",
        mimeType: "image/png",
        size: TINY_PNG.length,
        contentId: "pic-1",
        isInline: true,
        isBlocked: false,
        storageKey: key,
        createdAt: now,
      })
      .run();

    const okInline = await getInlineImageRoute(
      mkOnline(`/api/messages/${msgId}/inline/pic-1`, "GET", { cookie: sessionCookie }),
      { params: Promise.resolve({ id: msgId, cid: "pic-1" }) }
    );
    expect(okInline.status).toBe(200);
    expect(okInline.headers.get("x-content-type-options")).toBe("nosniff");
  });
});
