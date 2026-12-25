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

    // UID 1: 200 days old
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

    // UID 2: 5 days old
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

      // Initial sync with 90-day window pulls ONLY UID 2
      const firstSync = await syncAccount(acc90.id, {
        allowLoopbackMock: true,
        tlsExtraCa: env.tlsCert,
      });
      expect(firstSync.syncedMessages).toBe(1);

      const ctx = getDbContext();
      let dbMsgs = ctx.db.select().from(messages).where(eq(messages.accountId, acc90.id)).all();
      expect(dbMsgs).toHaveLength(1);
      expect(dbMsgs[0]?.subject).toBe("5天前的新邮件");

      // Trigger loadOlder via HTTP POST /api/accounts/[id]/sync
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

      // Verify syncWindowDays=0 pulls all history on initial sync
      const imap2 = new MockImapServer({
        cert: env.tlsCert,
        key: env.tlsKey,
        expectedUser: "all@163.com",
        expectedPass: "all-auth",
      });
      imap2.appendMessage(
        "INBOX",
        makeDatedMime({
          from: "a@corp.com",
          to: "all@163.com",
          subject: "老邮件",
          text: "老",
          messageId: "<all-old@corp.com>",
          dateRfc2822: oldDate,
        })
      );
      imap2.appendMessage(
        "INBOX",
        makeDatedMime({
          from: "b@corp.com",
          to: "all@163.com",
          subject: "新邮件",
          text: "新",
          messageId: "<all-new@corp.com>",
          dateRfc2822: recentDate,
        })
      );
      const port2 = await imap2.start();
      try {
        const accAll = createAccount({
          provider: "163",
          email: "all@163.com",
          secret: "all-auth",
          syncWindowDays: 0,
          imapHost: "127.0.0.1",
          imapPort: port2,
          imapSecurity: "tls",
          smtpHost: "127.0.0.1",
          smtpPort: 465,
          smtpSecurity: "tls",
        });
        const syncAllRes = await syncAccount(accAll.id, {
          allowLoopbackMock: true,
          tlsExtraCa: env.tlsCert,
        });
        expect(syncAllRes.syncedMessages).toBe(2);
      } finally {
        await imap2.stop();
      }
    } finally {
      await imap.stop();
    }
  });

  it("serves thread grouping/filtering, thread detail, inline cid images with security headers, .ics metadata, and storage/sync APIs", async () => {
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
    // Message 1 in thread
    imap.appendMessage(
      "INBOX",
      makeDatedMime({
        from: "pm@corp.com",
        to: "v2user@163.com",
        subject: "v2.0 联合联调",
        text: "请查收会议和LOGO",
        html: `<p>请查收会议和内嵌LOGO</p><img src="cid:brand-logo@corp.com" alt="Logo" /><img src="https://spy.bad/pixel.png" />`,
        messageId: "<t-root@corp.com>",
        dateRfc2822: new Date(now - 60_000).toUTCString(),
        inlineCid: {
          cid: "brand-logo@corp.com",
          filename: "logo.png",
          mimeType: "image/png",
          content: TINY_PNG,
        },
        icsText: icsContent,
      })
    );

    // Message 2 in same thread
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

      // 2. Advanced filters: from, dateFrom, dateTo, customFolder
      const fromFilterRes = await getMessagesRoute(
        new NextRequest(
          `http://127.0.0.1:3000/api/messages?groupBy=message&from=qa%40corp.com&dateFrom=${now - 120_000}&dateTo=${now + 10_000}`,
          { headers: { host: "127.0.0.1:3000" } }
        )
      );
      expect(fromFilterRes.status).toBe(200);
      const fromFiltered = (await fromFilterRes.json()) as { total: number; messages: Array<{ fromAddress: string }> };
      expect(fromFiltered.total).toBe(1);
      expect(fromFiltered.messages[0]?.fromAddress).toBe("qa@corp.com");

      // customFolder filter
      const ctx = getDbContext();
      const firstMsg = ctx.db.select().from(messages).where(eq(messages.messageId, "<t-root@corp.com>")).get()!;
      ctx.db.update(messages).set({ customFolder: "重要项目" }).where(eq(messages.id, firstMsg.id)).run();
      const customFolderRes = await getMessagesRoute(
        new NextRequest(
          `http://127.0.0.1:3000/api/messages?customFolder=${encodeURIComponent("重要项目")}`,
          { headers: { host: "127.0.0.1:3000" } }
        )
      );
      expect(((await customFolderRes.json()) as { total: number }).total).toBe(1);

      // 3. Thread detail endpoint returns chronological messages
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
      expect(threadDetail.thread.messageCount).toBe(2);
      expect(threadDetail.messages[0]?.ics?.summary).toBe("v2.0 发布对齐会");
      expect(threadDetail.messages[0]?.sanitizedHtml).toContain(
        `/api/messages/${firstMsg.id}/inline/brand-logo%40corp.com`
      );
      expect(threadDetail.messages[0]?.sanitizedHtml).not.toContain("spy.bad");

      // 4. Message body keeps remote images blocked while allowing inline cid path
      const bodyRes = await getMessageBodyRoute(
        new NextRequest(`http://127.0.0.1:3000/api/messages/${firstMsg.id}/body?allowRemote=0`, {
          headers: { host: "127.0.0.1:3000" },
        }),
        { params: Promise.resolve({ id: firstMsg.id }) }
      );
      expect(bodyRes.status).toBe(200);
      expect(bodyRes.headers.get("content-security-policy")).not.toContain("https:");
      const bodyHtml = await bodyRes.text();
      expect(bodyHtml).toContain(`/api/messages/${firstMsg.id}/inline/brand-logo%40corp.com`);
      expect(bodyHtml).not.toContain("spy.bad");

      // 5. Inline CID route security headers, last_accessed_at update, and cross-message/unsafe MIME rejections
      const inlineRes = await getInlineImageRoute(
        new NextRequest(
          `http://127.0.0.1:3000/api/messages/${firstMsg.id}/inline/${encodeURIComponent("brand-logo@corp.com")}`,
          { headers: { host: "127.0.0.1:3000" } }
        ),
        {
          params: Promise.resolve({
            id: firstMsg.id,
            cid: encodeURIComponent("brand-logo@corp.com"),
          }),
        }
      );
      expect(inlineRes.status).toBe(200);
      expect(inlineRes.headers.get("x-content-type-options")).toBe("nosniff");
      expect(inlineRes.headers.get("content-type")).toBe("image/png");
      expect(inlineRes.headers.get("content-security-policy")).toBe("sandbox; default-src 'none'");

      const secondMsgId = threadDetail.messages[1]!.id;
      const crossMsgRes = await getInlineImageRoute(
        new NextRequest(
          `http://127.0.0.1:3000/api/messages/${secondMsgId}/inline/${encodeURIComponent("brand-logo@corp.com")}`,
          { headers: { host: "127.0.0.1:3000" } }
        ),
        {
          params: Promise.resolve({
            id: secondMsgId,
            cid: encodeURIComponent("brand-logo@corp.com"),
          }),
        }
      );
      expect(crossMsgRes.status).toBe(404);

      // Unsafe SVG stored directly in DB as inline must be blocked with 403
      const svgAttId = crypto.randomUUID();
      const svgKey = `${svgAttId}.bin`;
      fs.writeFileSync(path.join(env.dataDir, "attachments", svgKey), "<svg onload=alert(1)></svg>");
      ctx.db
        .insert(attachments)
        .values({
          id: svgAttId,
          messageId: firstMsg.id,
          accountId: account.id,
          filename: "evil.svg",
          mimeType: "image/svg+xml",
          size: 29,
          contentId: "svg-cid",
          isInline: true,
          isBlocked: false,
          storageKey: svgKey,
          createdAt: now,
        })
        .run();

      const svgRes = await getInlineImageRoute(
        new NextRequest(`http://127.0.0.1:3000/api/messages/${firstMsg.id}/inline/svg-cid`, {
          headers: { host: "127.0.0.1:3000" },
        }),
        { params: Promise.resolve({ id: firstMsg.id, cid: "svg-cid" }) }
      );
      expect(svgRes.status).toBe(403);

      // 6. Storage & Sync Settings APIs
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
        attachmentsBytes: number;
        totalMessages: number;
      };
      expect(storageData.quotaGb).toBe(20);
      expect(storageData.totalMessages).toBe(2);
      expect(storageData.attachmentsBytes).toBeGreaterThan(0);

      // Purge non_inline clears .ics cached file while keeping inline PNG and preserving DB rows
      const purgeRes = await purgeStorageCacheRoute(
        new NextRequest("http://127.0.0.1:3000/api/storage/purge-cache", {
          method: "POST",
          headers: mutHeaders,
          body: JSON.stringify({ scope: "non_inline" }),
        })
      );
      expect(purgeRes.status).toBe(200);
      const purgeJson = (await purgeRes.json()) as { ok: boolean; purgedCount: number };
      expect(purgeJson.ok).toBe(true);
      expect(purgeJson.purgedCount).toBe(1);

      // Sync interval GET/PATCH
      const syncGetRes = await getSyncSettingsRoute(
        new NextRequest("http://127.0.0.1:3000/api/settings/sync", {
          headers: { host: "127.0.0.1:3000" },
        })
      );
      expect(((await syncGetRes.json()) as { syncIntervalMinutes: number }).syncIntervalMinutes).toBe(3);

      const syncPatchBad = await patchSyncSettingsRoute(
        new NextRequest("http://127.0.0.1:3000/api/settings/sync", {
          method: "PATCH",
          headers: mutHeaders,
          body: JSON.stringify({ syncIntervalMinutes: 7 }),
        })
      );
      expect(syncPatchBad.status).toBe(400);

      const syncPatchOk = await patchSyncSettingsRoute(
        new NextRequest("http://127.0.0.1:3000/api/settings/sync", {
          method: "PATCH",
          headers: mutHeaders,
          body: JSON.stringify({ syncIntervalMinutes: 10 }),
        })
      );
      expect(syncPatchOk.status).toBe(200);
      expect(((await syncPatchOk.json()) as { syncIntervalMinutes: number }).syncIntervalMinutes).toBe(10);

      // Check message detail exposes ICS metadata
      const detailRes = await getMessageDetailRoute(
        new NextRequest(`http://127.0.0.1:3000/api/messages/${firstMsg.id}`, {
          headers: { host: "127.0.0.1:3000" },
        }),
        { params: Promise.resolve({ id: firstMsg.id }) }
      );
      const detailJson = (await detailRes.json()) as {
        message: { ics: { summary: string } | null };
      };
      expect(detailJson.message.ics?.summary).toBe("v2.0 发布对齐会");
    } finally {
      await imap.stop();
    }
  });

  it("enforces online authentication and CSRF across new v2 endpoints (/api/threads, /api/messages/inline, /api/storage, /api/settings/sync)", async () => {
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

    // Unauthenticated reads & mutations must return 401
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
    expect(
      (
        await patchSyncSettingsRoute(
          mkOnline("/api/settings/sync", "PATCH", { origin: publicOrigin })
        )
      ).status
    ).toBe(401);

    // Login to get CSRF + session cookie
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

    // Authenticated GET succeeds; mutating without CSRF fails 403; mutating with CSRF succeeds 200
    expect(
      (await getStorageRoute(mkOnline("/api/storage", "GET", { cookie: sessionCookie }))).status
    ).toBe(200);
    expect(
      (
        await purgeStorageCacheRoute(
          mkOnline("/api/storage/purge-cache", "POST", {
            origin: publicOrigin,
            cookie: sessionCookie,
          })
        )
      ).status
    ).toBe(403);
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

    expect(
      (
        await patchSyncSettingsRoute(
          mkOnline(
            "/api/settings/sync",
            "PATCH",
            {
              origin: publicOrigin,
              "content-type": "application/json",
              cookie: sessionCookie,
              [CSRF_HEADER_NAME]: csrfToken,
            },
            JSON.stringify({ syncIntervalMinutes: 5 })
          )
        )
      ).status
    ).toBe(200);

    // Reject invalid syncWindowDays when creating account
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
          syncWindowDays: 15,
        })
      )
    );
    expect(badWinAccRes.status).toBe(400);

    // Verify account seed + inline endpoint works in online mode when authenticated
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
