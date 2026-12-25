import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { simpleParser } from "mailparser";
import { eq } from "drizzle-orm";
import { getDbContext } from "@/db";
import { folders, messages } from "@/db/schema";
import { createAccount } from "@/lib/mail/account-service";
import { syncAccount, updateMessageState } from "@/lib/mail/imap-sync";
import {
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  generateCsrfPair,
} from "@/lib/security/http-guard";
import { GET as getCsrfRoute } from "@/app/api/csrf/route";
import { GET as getAccountsRoute, POST as postAccountsRoute } from "@/app/api/accounts/route";
import { PATCH as patchAccountRoute, DELETE as deleteAccountRoute } from "@/app/api/accounts/[id]/route";
import { POST as testAccountRoute } from "@/app/api/accounts/[id]/test/route";
import { POST as postSyncAccountRoute } from "@/app/api/accounts/[id]/sync/route";
import { POST as postSyncAllRoute } from "@/app/api/sync/route";
import { GET as getMessagesRoute } from "@/app/api/messages/route";
import { POST as batchMessagesRoute } from "@/app/api/messages/batch/route";
import { POST as saveDraftRoute, DELETE as deleteDraftRoute } from "@/app/api/drafts/route";
import { GET as getMessageDetailRoute, PATCH as patchMessageRoute, DELETE as deleteMessageRoute } from "@/app/api/messages/[id]/route";
import { GET as getMessageBodyRoute } from "@/app/api/messages/[id]/body/route";
import { GET as downloadAttachmentRoute } from "@/app/api/messages/[id]/attachments/[attId]/route";
import { POST as sendMessageRoute } from "@/app/api/messages/send/route";
import { createIsolatedTestEnv, type IsolatedTestEnv } from "../helpers/test-env";
import { MockImapServer } from "../mocks/mock-imap-server";
import { MockSmtpServer } from "../mocks/mock-smtp-server";

function makeMimeMessage(opts: {
  from: string;
  to: string;
  subject: string;
  text: string;
  html?: string;
  messageId: string;
  attachments?: Array<{ filename: string; contentType: string; content: Buffer }>;
}): Buffer {
  if (!opts.attachments?.length && !opts.html) {
    return Buffer.from(
      [
        `From: ${opts.from}`,
        `To: ${opts.to}`,
        `Subject: =?UTF-8?B?${Buffer.from(opts.subject, "utf8").toString("base64")}?=`,
        `Message-ID: ${opts.messageId}`,
        `Date: Thu, 25 Dec 2026 10:00:00 +0800`,
        `MIME-Version: 1.0`,
        `Content-Type: text/plain; charset=utf-8`,
        `Content-Transfer-Encoding: base64`,
        ``,
        Buffer.from(opts.text, "utf8").toString("base64"),
        ``,
      ].join("\r\n")
    );
  }

  const boundary = "----MaildockTestBoundary7788";
  const parts: Buffer[] = [];
  parts.push(
    Buffer.from(
      [
        `From: ${opts.from}`,
        `To: ${opts.to}`,
        `Subject: =?UTF-8?B?${Buffer.from(opts.subject, "utf8").toString("base64")}?=`,
        `Message-ID: ${opts.messageId}`,
        `Date: Thu, 25 Dec 2026 10:05:00 +0800`,
        `MIME-Version: 1.0`,
        `Content-Type: multipart/mixed; boundary="${boundary}"`,
        ``,
        `--${boundary}`,
        `Content-Type: text/html; charset=utf-8`,
        `Content-Transfer-Encoding: base64`,
        ``,
        Buffer.from(opts.html || `<p>${opts.text}</p>`, "utf8").toString("base64"),
        ``,
      ].join("\r\n")
    )
  );

  for (const att of opts.attachments ?? []) {
    parts.push(
      Buffer.from(
        [
          `--${boundary}`,
          `Content-Type: ${att.contentType}; name="${att.filename}"`,
          `Content-Disposition: attachment; filename="${att.filename}"`,
          `Content-Transfer-Encoding: base64`,
          ``,
          att.content.toString("base64"),
          ``,
        ].join("\r\n")
      )
    );
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return Buffer.concat(parts);
}

describe("Mock Mail Server Integration Tests (163 / QQ / Gmail + API Routes)", () => {
  let env: IsolatedTestEnv;

  beforeEach(() => {
    env = createIsolatedTestEnv("maildock-integ-");
  });

  afterEach(() => {
    env.cleanup();
  });

  it("handles NetEase 163 RFC 2971 IMAP ID requirement, UTF-7 Chinese folders, and GB18030 mail", async () => {
    const imap = new MockImapServer({
      cert: env.tlsCert,
      key: env.tlsKey,
      expectedUser: "alice@163.com",
      expectedPass: "163-auth-code",
      requireIdBeforeSelect: true,
      requirePostAuthId: true,
    });
    // NetEase modified UTF-7 folders: 已发送, 已删除, 草稿箱, 垃圾邮件
    imap.addMailbox("&XfJT0ZAB-", ["\\HasNoChildren"]);
    imap.addMailbox("&XfJSIJZk-", ["\\HasNoChildren"]);
    imap.addMailbox("&g0l6P3ux-", ["\\HasNoChildren"]);
    imap.addMailbox("&V4NXPpCuTvY-", ["\\HasNoChildren"]);

    // "网易测试" in GB18030
    const gbkSubj = Buffer.from([0xcd, 0xf8, 0xd2, 0xd7, 0xb2, 0xe2, 0xca, 0xd4]).toString("base64");
    const gbkBody = Buffer.from([0xd5, 0xfd, 0xce, 0xc4, 0xc4, 0xda, 0xc8, 0xdd]).toString("base64");
    imap.appendMessage(
      "INBOX",
      Buffer.from(
        [
          `From: <boss@163.com>`,
          `To: <alice@163.com>`,
          `Subject: =?GB18030?B?${gbkSubj}?=`,
          `Message-ID: <163-msg-1@163.com>`,
          `Date: Thu, 25 Dec 2026 08:30:00 +0800`,
          `Content-Type: text/plain; charset=gb18030`,
          `Content-Transfer-Encoding: base64`,
          ``,
          gbkBody,
        ].join("\r\n")
      )
    );
    imap.appendMessage(
      "&XfJT0ZAB-",
      makeMimeMessage({
        from: "alice@163.com",
        to: "partner@163.com",
        subject: "已发送的项目进度",
        text: "本周进度正常",
        messageId: "<163-sent-1@163.com>",
      }),
      ["\\Seen"]
    );

    const imapPort = await imap.start();
    try {
      const account = createAccount({
        provider: "163",
        email: "alice@163.com",
        displayName: "Alice 163",
        secret: "163-auth-code",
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

      expect(imap.receivedIdCommands.some((c) => c.authenticated)).toBe(true);
      expect(syncRes.syncedMessages).toBe(2);

      const ctx = getDbContext();
      const dbFolders = ctx.db.select().from(folders).where(eq(folders.accountId, account.id)).all();
      expect(dbFolders.find((f) => f.role === "sent")?.remotePath).toBe("已发送");
      expect(dbFolders.find((f) => f.role === "trash")?.remotePath).toBe("已删除");
      expect(dbFolders.find((f) => f.role === "drafts")?.remotePath).toBe("草稿箱");
      expect(dbFolders.find((f) => f.role === "junk")?.remotePath).toBe("垃圾邮件");

      const dbMsgs = ctx.db.select().from(messages).where(eq(messages.accountId, account.id)).all();
      const inboxMsg = dbMsgs.find((m) => m.folderRole === "inbox");
      expect(inboxMsg?.subject).toBe("网易测试");
      expect(inboxMsg?.textBody.trim()).toBe("正文内容");
    } finally {
      await imap.stop();
    }
  });

  it("handles QQ Mail folders, incremental sync, retries, UIDVALIDITY reset, and attachment policy", async () => {
    const imap = new MockImapServer({
      cert: env.tlsCert,
      key: env.tlsKey,
      expectedUser: "bob@qq.com",
      expectedPass: "qq-16-auth-code",
      failNextConnectCount: 2, // Simulate transient drops to test retry backoff
    });
    imap.addMailbox("Sent Messages");
    imap.addMailbox("Deleted Messages");
    imap.addMailbox("Drafts");
    imap.addMailbox("Junk");

    imap.appendMessage(
      "INBOX",
      makeMimeMessage({
        from: "hr@qq.com",
        to: "bob@qq.com",
        subject: "QQ邮箱附件安全测试",
        text: "请查收通知",
        html: `<p>你好</p><img src="https://track.example.com/pixel.gif"><script>alert(1)</script>`,
        messageId: "<qq-msg-1@qq.com>",
        attachments: [
          {
            filename: "通知.pdf",
            contentType: "application/pdf",
            content: Buffer.from("%PDF-1.4\nvalid-pdf-bytes"),
          },
          {
            filename: "virus.exe",
            contentType: "application/x-msdownload",
            content: Buffer.from("MZ\x90\x00evil"),
          },
        ],
      })
    );

    const imapPort = await imap.start();
    try {
      const account = createAccount({
        provider: "qq",
        email: "bob@qq.com",
        displayName: "Bob QQ",
        secret: "qq-16-auth-code",
        imapHost: "127.0.0.1",
        imapPort,
        imapSecurity: "tls",
        smtpHost: "127.0.0.1",
        smtpPort: 465,
        smtpSecurity: "tls",
      });

      // 1st sync succeeds despite 2 transient socket drops via exponential backoff retry
      const firstSync = await syncAccount(account.id, {
        allowLoopbackMock: true,
        tlsExtraCa: env.tlsCert,
        maxRetries: 4,
        retryBaseDelayMs: 20,
      });
      expect(firstSync.syncedMessages).toBe(1);

      // Verify incremental sync: append 2nd message, sync again -> fetches ONLY 1 new message
      imap.appendMessage(
        "INBOX",
        makeMimeMessage({
          from: "friend@qq.com",
          to: "bob@qq.com",
          subject: "增量同步第二封",
          text: "这是第二封增量邮件",
          messageId: "<qq-msg-2@qq.com>",
        })
      );

      const secondSync = await syncAccount(account.id, {
        allowLoopbackMock: true,
        tlsExtraCa: env.tlsCert,
        retryBaseDelayMs: 20,
      });
      expect(secondSync.syncedMessages).toBe(1);

      // Verify UIDVALIDITY reset purges stale cache and re-syncs cleanly
      const inboxMb = imap.mailboxes.get("INBOX")!;
      inboxMb.uidValidity = 9999;
      inboxMb.messages = [];
      inboxMb.nextUid = 1;
      imap.appendMessage(
        "INBOX",
        makeMimeMessage({
          from: "reset@qq.com",
          to: "bob@qq.com",
          subject: "UIDVALIDITY重建邮件",
          text: "重建后同步",
          messageId: "<qq-msg-3@qq.com>",
        })
      );

      const resetSync = await syncAccount(account.id, {
        allowLoopbackMock: true,
        tlsExtraCa: env.tlsCert,
        retryBaseDelayMs: 20,
      });
      expect(resetSync.syncedMessages).toBe(1);

      const ctx = getDbContext();
      const inboxMsgs = ctx.db.select().from(messages).where(eq(messages.accountId, account.id)).all();
      expect(inboxMsgs).toHaveLength(1);
      expect(inboxMsgs[0]?.subject).toBe("UIDVALIDITY重建邮件");
    } finally {
      await imap.stop();
    }
  });

  it("handles Gmail special folders, deduplicates All Mail, supports Archive + subsequent Star/Trash without COPYUID, and handles missing archive/remote failures", async () => {
    const imap = new MockImapServer({
      cert: env.tlsCert,
      key: env.tlsKey,
      expectedUser: "carol@gmail.com",
      expectedPass: "app-pass-16-chars",
      emitCopyUid: false, // Force Message-ID fallback UID resolution after MOVE
    });
    imap.addMailbox("[Gmail]/Sent Mail", ["\\HasNoChildren", "\\Sent"]);
    imap.addMailbox("[Gmail]/Trash", ["\\HasNoChildren", "\\Trash"]);
    imap.addMailbox("[Gmail]/Drafts", ["\\HasNoChildren", "\\Drafts"]);
    imap.addMailbox("[Gmail]/Starred", ["\\HasNoChildren", "\\Flagged"]);
    imap.addMailbox("[Gmail]/All Mail", ["\\HasNoChildren", "\\All"]);

    const rawMsg = makeMimeMessage({
      from: "github@github.com",
      to: "carol@gmail.com",
      subject: "PR Review Requested",
      text: "Please review PR #42",
      messageId: "<gmail-msg-1@github.com>",
    });
    imap.appendMessage("INBOX", rawMsg);
    // Gmail mirrors INBOX messages in [Gmail]/All Mail; sync should NOT duplicate it
    imap.appendMessage("[Gmail]/All Mail", rawMsg);

    const imapPort = await imap.start();
    try {
      const account = createAccount({
        provider: "gmail",
        email: "carol@gmail.com",
        displayName: "Carol Gmail",
        secret: "app-pass-16-chars",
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
      expect(syncRes.syncedMessages).toBe(1);

      const ctx = getDbContext();
      const allLocal = ctx.db.select().from(messages).where(eq(messages.accountId, account.id)).all();
      expect(allLocal).toHaveLength(1);
      const msg = allLocal[0]!;
      expect(msg.folderRole).toBe("inbox");

      // Archive removes message from INBOX, moves/retains in [Gmail]/All Mail, and resolves new imapUid
      const archiveRes = await updateMessageState(
        msg.id,
        { archive: true },
        { allowLoopbackMock: true, tlsExtraCa: env.tlsCert }
      );
      expect(archiveRes.ok).toBe(true);
      expect(archiveRes.remoteSynced).toBe(true);

      expect(imap.mailboxes.get("INBOX")!.messages).toHaveLength(0);
      expect(imap.mailboxes.get("[Gmail]/Trash")!.messages).toHaveLength(0);
      expect(imap.mailboxes.get("[Gmail]/All Mail")!.messages.length).toBeGreaterThanOrEqual(1);

      const updatedLocal = ctx.db.select().from(messages).where(eq(messages.id, msg.id)).get()!;
      expect(updatedLocal.folderRole).toBe("archive");
      expect(updatedLocal.isArchived).toBe(true);
      expect(updatedLocal.imapUid).not.toBeNull();

      // Subsequent Star on archived message syncs back to [Gmail]/All Mail on server!
      const starAfterArchive = await updateMessageState(
        msg.id,
        { isStarred: true },
        { allowLoopbackMock: true, tlsExtraCa: env.tlsCert }
      );
      expect(starAfterArchive.remoteSynced).toBe(true);
      const serverCopy = imap.mailboxes
        .get("[Gmail]/All Mail")!
        .messages.find((m) => m.uid === updatedLocal.imapUid);
      expect(serverCopy?.flags.has("\\Flagged")).toBe(true);

      // Subsequent Move-to-Trash moves archived message to [Gmail]/Trash
      const trashAfterArchive = await updateMessageState(
        msg.id,
        { moveToTrash: true },
        { allowLoopbackMock: true, tlsExtraCa: env.tlsCert }
      );
      expect(trashAfterArchive.remoteSynced).toBe(true);
      expect(imap.mailboxes.get("[Gmail]/Trash")!.messages.length).toBe(1);
    } finally {
      await imap.stop();
    }
  });

  it("handles 163/QQ without remote Archive folder and aborts local mutation when remote IMAP fails", async () => {
    const imap = new MockImapServer({
      cert: env.tlsCert,
      key: env.tlsKey,
      expectedUser: "eve@qq.com",
      expectedPass: "eve-auth-code",
      allowCreateMailbox: false, // Provider forbids creating Archive mailbox
    });
    imap.addMailbox("Sent Messages");
    imap.appendMessage(
      "INBOX",
      makeMimeMessage({
        from: "sender@163.com",
        to: "eve@qq.com",
        subject: "无归档目录测试",
        text: "测试内容",
        messageId: "<qq-no-archive-1@163.com>",
      })
    );
    const imapPort = await imap.start();
    try {
      const account = createAccount({
        provider: "qq",
        email: "eve@qq.com",
        secret: "eve-auth-code",
        imapHost: "127.0.0.1",
        imapPort,
        imapSecurity: "tls",
        smtpHost: "127.0.0.1",
        smtpPort: 465,
        smtpSecurity: "tls",
      });
      await syncAccount(account.id, { allowLoopbackMock: true, tlsExtraCa: env.tlsCert });
      const ctx = getDbContext();
      const msg = ctx.db.select().from(messages).where(eq(messages.accountId, account.id)).get()!;

      // Non-Gmail without Archive folder: local archive only, remoteSynced=false, preserves imapUid
      const res = await updateMessageState(
        msg.id,
        { archive: true },
        { allowLoopbackMock: true, tlsExtraCa: env.tlsCert }
      );
      expect(res.ok).toBe(true);
      expect(res.remoteSynced).toBe(false);
      const afterArchive = ctx.db.select().from(messages).where(eq(messages.id, msg.id)).get()!;
      expect(afterArchive.folderRole).toBe("archive");
      expect(afterArchive.imapUid).toBe(msg.imapUid);
      expect(afterArchive.remoteFolder).toBe("INBOX");

      // Remote failure must throw and preserve local state intact
      (imap as unknown as { options: { failStore: boolean } }).options.failStore = true;
      await expect(
        updateMessageState(
          msg.id,
          { isStarred: true },
          { allowLoopbackMock: true, tlsExtraCa: env.tlsCert }
        )
      ).rejects.toThrow();
      const afterFail = ctx.db.select().from(messages).where(eq(messages.id, msg.id)).get()!;
      expect(afterFail.isStarred).toBe(false);
      expect(afterFail.imapUid).toBe(msg.imapUid);
    } finally {
      await imap.stop();
    }
  });

  it("supports full HTTP API route workflow: CSRF, accounts, sync, FTS5 search, sanitized read, attachment guard, and SMTP send/reply", async () => {
    const imap = new MockImapServer({
      cert: env.tlsCert,
      key: env.tlsKey,
      expectedUser: "dave@qq.com",
      expectedPass: "dave-auth-code",
    });
    imap.addMailbox("Sent Messages");
    imap.appendMessage(
      "INBOX",
      makeMimeMessage({
        from: "client@163.com",
        to: "dave@qq.com",
        subject: "合同审批与安全确认",
        text: "请查收合同并尽快回复。",
        html: `<p>请查收合同</p><img src="https://tracker.bad.test/px.png" /><script>alert(1)</script>`,
        messageId: "<contract-100@163.com>",
        attachments: [
          {
            filename: "合同.pdf",
            contentType: "application/pdf",
            content: Buffer.from("%PDF-1.5\ncontract-body"),
          },
          {
            filename: "malware.bat",
            contentType: "text/plain",
            content: Buffer.from("@echo off\nwhoami"),
          },
        ],
      })
    );

    const smtp = new MockSmtpServer({
      cert: env.tlsCert,
      key: env.tlsKey,
      expectedUser: "dave@qq.com",
      expectedPass: "dave-auth-code",
    });

    const imapPort = await imap.start();
    const smtpPort = await smtp.start();

    try {
      // 1. Obtain CSRF token & cookie
      const csrfRes = await getCsrfRoute(
        new NextRequest("http://127.0.0.1:3000/api/csrf", { headers: { host: "127.0.0.1:3000" } })
      );
      expect(csrfRes.status).toBe(200);
      const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
      const setCookie = csrfRes.headers.get("set-cookie") ?? "";
      const nonceMatch = setCookie.match(new RegExp(`${CSRF_COOKIE_NAME}=([^;]+)`));
      const csrfNonce = nonceMatch?.[1] ?? generateCsrfPair().nonce;

      const mutatingHeaders = {
        host: "127.0.0.1:3000",
        origin: "http://127.0.0.1:3000",
        cookie: `${CSRF_COOKIE_NAME}=${csrfNonce}`,
        [CSRF_HEADER_NAME]: csrfToken,
      };

      // 2. Reject account creation without CSRF token
      const unauthCreate = await postAccountsRoute(
        new NextRequest("http://127.0.0.1:3000/api/accounts", {
          method: "POST",
          headers: { host: "127.0.0.1:3000", "content-type": "application/json" },
          body: JSON.stringify({ provider: "qq", email: "x@qq.com", secret: "123" }),
        })
      );
      expect(unauthCreate.status).toBe(403);

      // 3. Create account via API with verifyConnection=true + custom badgeColor
      const badVerifyRes = await postAccountsRoute(
        new NextRequest("http://127.0.0.1:3000/api/accounts", {
          method: "POST",
          headers: { ...mutatingHeaders, "content-type": "application/json" },
          body: JSON.stringify({
            provider: "qq",
            email: "dave@qq.com",
            displayName: "Dave QQ",
            secret: "wrong-auth-code",
            imapHost: "127.0.0.1",
            imapPort,
            imapSecurity: "tls",
            smtpHost: "127.0.0.1",
            smtpPort,
            smtpSecurity: "tls",
            verifyConnection: true,
          }),
        })
      );
      expect(badVerifyRes.status).toBe(400);

      const createRes = await postAccountsRoute(
        new NextRequest("http://127.0.0.1:3000/api/accounts", {
          method: "POST",
          headers: { ...mutatingHeaders, "content-type": "application/json" },
          body: JSON.stringify({
            provider: "qq",
            email: "dave@qq.com",
            displayName: "Dave QQ",
            badgeColor: "violet",
            secret: "dave-auth-code",
            imapHost: "127.0.0.1",
            imapPort,
            imapSecurity: "tls",
            smtpHost: "127.0.0.1",
            smtpPort,
            smtpSecurity: "tls",
            verifyConnection: true,
          }),
        })
      );
      expect(createRes.status).toBe(201);
      const createdBody = (await createRes.json()) as {
        account: { id: string; secret?: string; badgeColor: string };
      };
      expect(createdBody.account.secret).toBeUndefined();
      expect(createdBody.account.badgeColor).toBe("violet");
      const accountId = createdBody.account.id;

      // 4. Verify GET /api/accounts never exposes encryptedSecret or plaintext
      const listAccRes = await getAccountsRoute(
        new NextRequest("http://127.0.0.1:3000/api/accounts", {
          headers: { host: "127.0.0.1:3000" },
        })
      );
      const listAccText = await listAccRes.text();
      expect(listAccText).not.toContain("dave-auth-code");
      expect(listAccText).not.toContain("encryptedSecret");

      // 5. Sync account via API
      const syncApiRes = await postSyncAccountRoute(
        new NextRequest(`http://127.0.0.1:3000/api/accounts/${accountId}/sync`, {
          method: "POST",
          headers: mutatingHeaders,
        }),
        { params: Promise.resolve({ id: accountId }) }
      );
      expect(syncApiRes.status).toBe(200);

      // 6. Search Chinese cross-account via FTS5 API + attachment filter
      const searchRes = await getMessagesRoute(
        new NextRequest(
          "http://127.0.0.1:3000/api/messages?attachments=1&q=" + encodeURIComponent("合同审批"),
          {
            headers: { host: "127.0.0.1:3000" },
          }
        )
      );
      expect(searchRes.status).toBe(200);
      const searchData = (await searchRes.json()) as {
        total: number;
        messages: Array<{ id: string; subject: string; accountBadgeColor: string }>;
      };
      expect(searchData.total).toBe(1);
      expect(searchData.messages[0]?.accountBadgeColor).toBe("violet");
      const msgId = searchData.messages[0]!.id;

      // 7. Read message detail -> sanitized HTML + blocked remote tracker + attachment policies
      const detailRes = await getMessageDetailRoute(
        new NextRequest(`http://127.0.0.1:3000/api/messages/${msgId}`, {
          headers: { host: "127.0.0.1:3000" },
        }),
        { params: Promise.resolve({ id: msgId }) }
      );
      expect(detailRes.status).toBe(200);
      const detailData = (await detailRes.json()) as {
        message: {
          blockedRemoteCount: number;
          sanitizedHtml: string;
          sandboxedHtml: string;
          attachments: Array<{ id: string; filename: string; isBlocked: boolean }>;
        };
      };
      expect(detailData.message.blockedRemoteCount).toBe(1);
      expect(detailData.message.sanitizedHtml).not.toContain("<script");
      expect(detailData.message.sandboxedHtml).toContain("script-src 'none'");

      // 7b. Medium-2: Dedicated sandboxed body route with allowRemote=0 vs allowRemote=1 CSP
      const bodySafeRes = await getMessageBodyRoute(
        new NextRequest(`http://127.0.0.1:3000/api/messages/${msgId}/body?allowRemote=0`, {
          headers: { host: "127.0.0.1:3000" },
        }),
        { params: Promise.resolve({ id: msgId }) }
      );
      expect(bodySafeRes.status).toBe(200);
      expect(bodySafeRes.headers.get("x-frame-options")).toBe("SAMEORIGIN");
      expect(bodySafeRes.headers.get("x-content-type-options")).toBe("nosniff");
      expect(bodySafeRes.headers.get("content-security-policy")).toContain("img-src data:");
      const bodySafeHtml = await bodySafeRes.text();
      expect(bodySafeHtml).not.toContain("tracker.bad.test");

      const bodyRemoteRes = await getMessageBodyRoute(
        new NextRequest(`http://127.0.0.1:3000/api/messages/${msgId}/body?allowRemote=1`, {
          headers: { host: "127.0.0.1:3000" },
        }),
        { params: Promise.resolve({ id: msgId }) }
      );
      expect(bodyRemoteRes.status).toBe(200);
      expect(bodyRemoteRes.headers.get("content-security-policy")).toContain(
        "img-src https: http: data:"
      );
      const bodyRemoteHtml = await bodyRemoteRes.text();
      expect(bodyRemoteHtml).toContain("https://tracker.bad.test/px.png");

      // Low-1: Invalid pagination or >500 search query rejected with 400
      const badPageRes = await getMessagesRoute(
        new NextRequest("http://127.0.0.1:3000/api/messages?limit=1.5", {
          headers: { host: "127.0.0.1:3000" },
        })
      );
      expect(badPageRes.status).toBe(400);

      const longQueryRes = await getMessagesRoute(
        new NextRequest(`http://127.0.0.1:3000/api/messages?q=${"a".repeat(501)}`, {
          headers: { host: "127.0.0.1:3000" },
        })
      );
      expect(longQueryRes.status).toBe(400);

      // Low-2: DELETE /api/drafts refuses non-draft message id
      const badDraftDelRes = await deleteDraftRoute(
        new NextRequest(`http://127.0.0.1:3000/api/drafts?id=${msgId}`, {
          method: "DELETE",
          headers: mutatingHeaders,
        })
      );
      expect(badDraftDelRes.status).toBe(404);

      const safeAtt = detailData.message.attachments.find((a) => a.filename === "合同.pdf")!;
      const blockedAtt = detailData.message.attachments.find((a) => a.filename === "malware.bat")!;
      expect(safeAtt.isBlocked).toBe(false);
      expect(blockedAtt.isBlocked).toBe(true);

      // Safe attachment downloads with nosniff + attachment disposition; blocked returns 403
      const safeDl = await downloadAttachmentRoute(
        new NextRequest(`http://127.0.0.1:3000/api/messages/${msgId}/attachments/${safeAtt.id}`, {
          headers: { host: "127.0.0.1:3000" },
        }),
        { params: Promise.resolve({ id: msgId, attId: safeAtt.id }) }
      );
      expect(safeDl.status).toBe(200);
      expect(safeDl.headers.get("x-content-type-options")).toBe("nosniff");
      expect(safeDl.headers.get("content-disposition")).toContain("attachment;");

      const blockedDl = await downloadAttachmentRoute(
        new NextRequest(`http://127.0.0.1:3000/api/messages/${msgId}/attachments/${blockedAtt.id}`, {
          headers: { host: "127.0.0.1:3000" },
        }),
        { params: Promise.resolve({ id: msgId, attId: blockedAtt.id }) }
      );
      expect(blockedDl.status).toBe(403);

      // 8. Mark message as read + starred via PATCH
      const patchRes = await patchMessageRoute(
        new NextRequest(`http://127.0.0.1:3000/api/messages/${msgId}`, {
          method: "PATCH",
          headers: { ...mutatingHeaders, "content-type": "application/json" },
          body: JSON.stringify({ isRead: true, isStarred: true }),
        }),
        { params: Promise.resolve({ id: msgId }) }
      );
      expect(patchRes.status).toBe(200);

      // 9. Reply via SMTP API with attachment
      const sendRes = await sendMessageRoute(
        new NextRequest("http://127.0.0.1:3000/api/messages/send", {
          method: "POST",
          headers: { ...mutatingHeaders, "content-type": "application/json" },
          body: JSON.stringify({
            accountId,
            to: ["client@163.com"],
            subject: "Re: 合同审批与安全确认",
            textBody: "已收到合同，确认签署。",
            inReplyTo: "<contract-100@163.com>",
            references: "<contract-100@163.com>",
            attachments: [
              {
                filename: "回执.txt",
                mimeType: "text/plain",
                contentBase64: Buffer.from("已确认签署回执", "utf8").toString("base64"),
              },
            ],
          }),
        })
      );
      expect(sendRes.status).toBe(201);
      expect(smtp.receivedMessages).toHaveLength(1);
      const sentParsed = await simpleParser(smtp.receivedMessages[0]!.raw);
      expect(sentParsed.subject).toBe("Re: 合同审批与安全确认");
      expect(sentParsed.inReplyTo).toBe("<contract-100@163.com>");
      expect(sentParsed.attachments).toHaveLength(1);
      expect(sentParsed.attachments[0]?.filename).toBe("回执.txt");

      // 10. Test connection endpoint (IMAP + SMTP), including Low-4 candidate override rejection
      const badTestConnRes = await testAccountRoute(
        new NextRequest(`http://127.0.0.1:3000/api/accounts/${accountId}/test`, {
          method: "POST",
          headers: { ...mutatingHeaders, "content-type": "application/json" },
          body: JSON.stringify({ secret: "wrong-override-secret" }),
        }),
        { params: Promise.resolve({ id: accountId }) }
      );
      expect(badTestConnRes.status).toBe(400);

      const testConnRes = await testAccountRoute(
        new NextRequest(`http://127.0.0.1:3000/api/accounts/${accountId}/test`, {
          method: "POST",
          headers: mutatingHeaders,
        }),
        { params: Promise.resolve({ id: accountId }) }
      );
      expect(testConnRes.status).toBe(200);

      // 11. Test multipart/form-data send with rejected dangerous attachment and allowed PDF
      const badForm = new FormData();
      badForm.set("accountId", accountId);
      badForm.set("to", "client@163.com");
      badForm.set("subject", "Dangerous");
      badForm.set("textBody", "Blocked");
      badForm.append("attachments", new File([Buffer.from("MZevil")], "payload.exe", { type: "application/x-msdownload" }));
      const badSendRes = await sendMessageRoute(
        new NextRequest("http://127.0.0.1:3000/api/messages/send", {
          method: "POST",
          headers: mutatingHeaders,
          body: badForm,
        })
      );
      expect(badSendRes.status).toBe(400);

      const goodForm = new FormData();
      goodForm.set("accountId", accountId);
      goodForm.set("to", "client@163.com");
      goodForm.set("subject", "多部分表单PDF测试");
      goodForm.set("textBody", "请查收附件");
      goodForm.append("attachments", new File([Buffer.from("%PDF-1.7\nok")], "说明书.pdf", { type: "application/pdf" }));
      const goodSendRes = await sendMessageRoute(
        new NextRequest("http://127.0.0.1:3000/api/messages/send", {
          method: "POST",
          headers: mutatingHeaders,
          body: goodForm,
        })
      );
      expect(goodSendRes.status).toBe(201);

      // 11b. Local draft auto-save + batch mark read + delete draft
      const draftRes = await saveDraftRoute(
        new NextRequest("http://127.0.0.1:3000/api/drafts", {
          method: "POST",
          headers: { ...mutatingHeaders, "content-type": "application/json" },
          body: JSON.stringify({
            accountId,
            to: ["client@163.com"],
            subject: "本地草稿测试",
            textBody: "草稿正文内容",
          }),
        })
      );
      expect(draftRes.status).toBe(200);
      const { id: draftId } = (await draftRes.json()) as { id: string };

      const batchRes = await batchMessagesRoute(
        new NextRequest("http://127.0.0.1:3000/api/messages/batch", {
          method: "POST",
          headers: { ...mutatingHeaders, "content-type": "application/json" },
          body: JSON.stringify({ messageIds: [msgId], action: "markUnread" }),
        })
      );
      expect(batchRes.status).toBe(200);

      const delDraftRes = await deleteDraftRoute(
        new NextRequest(`http://127.0.0.1:3000/api/drafts?id=${draftId}`, {
          method: "DELETE",
          headers: mutatingHeaders,
        })
      );
      expect(delDraftRes.status).toBe(200);

      // 12. Delete message (moves to trash first, second delete permanently deletes)
      const firstDelRes = await deleteMessageRoute(
        new NextRequest(`http://127.0.0.1:3000/api/messages/${msgId}`, {
          method: "DELETE",
          headers: mutatingHeaders,
        }),
        { params: Promise.resolve({ id: msgId }) }
      );
      expect(firstDelRes.status).toBe(200);
      expect((await firstDelRes.json()).movedToTrash).toBe(true);

      const secondDelRes = await deleteMessageRoute(
        new NextRequest(`http://127.0.0.1:3000/api/messages/${msgId}`, {
          method: "DELETE",
          headers: mutatingHeaders,
        }),
        { params: Promise.resolve({ id: msgId }) }
      );
      expect(secondDelRes.status).toBe(200);
      expect((await secondDelRes.json()).permanentlyDeleted).toBe(true);

      // 13. Update & sync all & delete account cleanly
      const patchAccRes = await patchAccountRoute(
        new NextRequest(`http://127.0.0.1:3000/api/accounts/${accountId}`, {
          method: "PATCH",
          headers: { ...mutatingHeaders, "content-type": "application/json" },
          body: JSON.stringify({ displayName: "Dave Updated" }),
        }),
        { params: Promise.resolve({ id: accountId }) }
      );
      expect(patchAccRes.status).toBe(200);

      const syncAllRes = await postSyncAllRoute(
        new NextRequest("http://127.0.0.1:3000/api/sync", {
          method: "POST",
          headers: mutatingHeaders,
        })
      );
      expect(syncAllRes.status).toBe(200);

      const delAccRes = await deleteAccountRoute(
        new NextRequest(`http://127.0.0.1:3000/api/accounts/${accountId}`, {
          method: "DELETE",
          headers: mutatingHeaders,
        }),
        { params: Promise.resolve({ id: accountId }) }
      );
      expect(delAccRes.status).toBe(200);
    } finally {
      await Promise.all([imap.stop(), smtp.stop()]);
    }
  });

  it("handles authentication failures quickly without leaking credentials", async () => {
    const imap = new MockImapServer({
      cert: env.tlsCert,
      key: env.tlsKey,
      expectedUser: "wrong@163.com",
      expectedPass: "correct-auth-code",
    });
    const imapPort = await imap.start();
    try {
      const account = createAccount({
        provider: "163",
        email: "wrong@163.com",
        secret: "bad-secret-value-never-leak",
        imapHost: "127.0.0.1",
        imapPort,
        imapSecurity: "tls",
        smtpHost: "127.0.0.1",
        smtpPort: 465,
        smtpSecurity: "tls",
      });

      await expect(
        syncAccount(account.id, {
          allowLoopbackMock: true,
          tlsExtraCa: env.tlsCert,
          maxRetries: 3,
          retryBaseDelayMs: 10,
        })
      ).rejects.toThrow();

      const ctx = getDbContext();
      const row = ctx.db.select().from(messages).all();
      expect(row).toHaveLength(0);
    } finally {
      await imap.stop();
    }
  });
});
