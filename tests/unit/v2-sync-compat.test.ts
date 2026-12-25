import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getDbContext } from "@/db";
import { accounts, attachments, messages } from "@/db/schema";
import { register as registerInstrumentation } from "@/instrumentation";
import { parseIcsCalendar, serializeIcsEvent } from "@/lib/mail/ics-parser";
import { getMessageDetail, listMessages } from "@/lib/mail/message-service";
import { decodeMimeFilenameText, parseRawEmail } from "@/lib/mail/parser";
import {
  computeStorageStats,
  evictAttachmentsLruIfNeeded,
  getStorageAlertLevel,
  purgeAttachmentCache,
  touchAttachmentLastAccessed,
} from "@/lib/mail/storage-service";
import {
  computeSyncBackoffDelayMs,
  getSyncIntervalMinutes,
  getSyncSchedulerStatus,
  runScheduledSyncTick,
  setSyncIntervalMinutes,
} from "@/lib/mail/sync-scheduler";
import {
  computeDeterministicThreadId,
  normalizeThreadSubject,
  resolveThreadIdForInsert,
} from "@/lib/mail/threading";
import { encryptSecret } from "@/lib/security/crypto";
import {
  buildEmailBodyCsp,
  buildSandboxedEmailDocument,
  sanitizeEmailHtml,
} from "@/lib/security/email-sanitizer";
import { createIsolatedTestEnv, type IsolatedTestEnv } from "../helpers/test-env";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64"
);
const TINY_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]);

function seedAccount(accId: string, email: string) {
  const ctx = getDbContext();
  const now = Date.now();
  ctx.db
    .insert(accounts)
    .values({
      id: accId,
      email,
      displayName: email.split("@")[0]!,
      provider: "163",
      imapHost: "imap.163.com",
      imapPort: 993,
      imapSecurity: "tls",
      smtpHost: "smtp.163.com",
      smtpPort: 465,
      smtpSecurity: "tls",
      username: email,
      encryptedSecret: encryptSecret("auth-code", `account:${accId}:secret`),
      syncWindowDays: 90,
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

describe("Maildock v2.0 Unit Tests: Threading, MIME/ICS, Cid Sanitizer, Scheduler & 20G Storage", () => {
  let env: IsolatedTestEnv;

  beforeEach(() => {
    env = createIsolatedTestEnv("maildock-v2-unit-");
  });

  afterEach(() => {
    delete process.env.MAILDOCK_STORAGE_QUOTA_GB;
    env.cleanup();
  });

  it("normalizes thread subjects, escapes LIKE wildcards, and resolves threads via References -> In-Reply-To -> Subject + SQL pagination", () => {
    expect(normalizeThreadSubject("Re: 转发：Re[2]: 2026年Q4预算评审  ")).toBe("2026年Q4预算评审");
    expect(normalizeThreadSubject("回复：Fwd: Aw: 项目上线通知")).toBe("项目上线通知");

    const accId = crypto.randomUUID();
    seedAccount(accId, "thread@163.com");
    const ctx = getDbContext();
    const now = Date.now();

    // Seed a legacy v1.0 message with thread_id = NULL
    const legacyId = crypto.randomUUID();
    ctx.db
      .insert(messages)
      .values({
        id: legacyId,
        accountId: accId,
        folderRole: "inbox",
        remoteFolder: "INBOX",
        imapUid: 1,
        messageId: "<root-1@corp.com>",
        subject: "年度财务审计方案",
        fromName: "财务总监",
        fromAddress: "cfo@corp.com",
        textBody: "请查阅审计方案。",
        snippet: "请查阅审计方案。",
        threadId: null,
        dateMs: now - 10_000,
        createdAt: now - 10_000,
        updatedAt: now - 10_000,
      })
      .run();

    // 1. Reply citing References root links to legacy row AND backfills its thread_id
    const tidReply1 = resolveThreadIdForInsert(ctx, {
      accountId: accId,
      messageId: "<reply-1@corp.com>",
      inReplyTo: "<root-1@corp.com>",
      referencesHeader: "<root-1@corp.com>",
      subject: "Re: 年度财务审计方案",
    });
    const backfilledLegacy = ctx.db.select().from(messages).where(eq(messages.id, legacyId)).get()!;
    expect(backfilledLegacy.threadId).toBe(tidReply1);

    ctx.db
      .insert(messages)
      .values({
        id: crypto.randomUUID(),
        accountId: accId,
        folderRole: "sent",
        remoteFolder: "Sent",
        messageId: "<reply-1@corp.com>",
        inReplyTo: "<root-1@corp.com>",
        referencesHeader: "<root-1@corp.com>",
        threadId: tidReply1,
        subject: "Re: 年度财务审计方案",
        fromName: "Me",
        fromAddress: "thread@163.com",
        textBody: "收到，明早评审。",
        dateMs: now - 5_000,
        createdAt: now - 5_000,
        updatedAt: now - 5_000,
      })
      .run();

    // 2. Reply citing only In-Reply-To=<reply-1@corp.com> inherits the exact same threadId
    const tidReply2 = resolveThreadIdForInsert(ctx, {
      accountId: accId,
      messageId: "<reply-2@corp.com>",
      inReplyTo: "<reply-1@corp.com>",
      referencesHeader: null,
      subject: "Re: Re: 年度财务审计方案 (补充材料)",
    });
    expect(tidReply2).toBe(tidReply1);

    // 3. Reply without headers merges via normalized Chinese/English subject
    const tidSubjectOnly = resolveThreadIdForInsert(ctx, {
      accountId: accId,
      messageId: "<reply-3@corp.com>",
      inReplyTo: null,
      referencesHeader: null,
      subject: "回复：转发：年度财务审计方案",
    });
    expect(tidSubjectOnly).toBe(tidReply1);

    // 4. SQL LIKE escaping prevents '_' / '%' in Message-IDs from false-matching unrelated siblings
    const tidWildcardA = resolveThreadIdForInsert(ctx, {
      accountId: accId,
      messageId: "<child-a@corp.com>",
      referencesHeader: "<id_x@corp.com>",
      subject: "Topic A",
    });
    ctx.db
      .insert(messages)
      .values({
        id: crypto.randomUUID(),
        accountId: accId,
        folderRole: "inbox",
        remoteFolder: "INBOX",
        imapUid: 2,
        messageId: "<child-a@corp.com>",
        referencesHeader: "<id_x@corp.com>",
        threadId: tidWildcardA,
        subject: "Topic A",
        dateMs: now - 4_000,
        createdAt: now - 4_000,
        updatedAt: now - 4_000,
      })
      .run();
    const tidWildcardB = resolveThreadIdForInsert(ctx, {
      accountId: accId,
      messageId: "<child-b@corp.com>",
      referencesHeader: "<idZx@corp.com>",
      subject: "Topic B",
    });
    expect(tidWildcardB).not.toBe(tidWildcardA);

    // 5. H2: SQL-level thread pagination (limit/offset)
    for (let i = 0; i < 3; i++) {
      ctx.db
        .insert(messages)
        .values({
          id: crypto.randomUUID(),
          accountId: accId,
          folderRole: "inbox",
          remoteFolder: "INBOX",
          imapUid: 10 + i,
          threadId: `thr_page_${i}`,
          subject: `分页主题 ${i}`,
          dateMs: now - 1000 + i * 100,
          createdAt: now - 1000 + i * 100,
          updatedAt: now - 1000 + i * 100,
        })
        .run();
    }
    const page1 = listMessages({ folder: "inbox", groupBy: "thread", limit: 2, offset: 0 });
    const page2 = listMessages({ folder: "inbox", groupBy: "thread", limit: 2, offset: 2 });
    expect(page1.total).toBe(5); // legacy + Topic A + 3 paged threads
    expect(page1.messages).toHaveLength(2);
    expect(page2.messages).toHaveLength(2);
    expect(page1.messages[0]?.subject).toBe("分页主题 2");
    expect(page1.messages[1]?.subject).toBe("分页主题 1");
    expect(page2.messages[0]?.subject).toBe("分页主题 0");

    // 6. Deterministic stateless fallback works
    const refThreadId = computeDeterministicThreadId({
      messageId: "<leaf@x.com>",
      inReplyTo: "<mid@x.com>",
      referencesHeader: "<root@x.com> <mid@x.com>",
      subject: "Re: Topic",
    });
    expect(refThreadId).toMatch(/^thr_[0-9a-f]{24}$/);
  });

  it("decodes GBK/GB18030/RFC2231 Chinese filenames, supports filename-less inline raster images (M1), and blocks spoofed magic bytes", async () => {
    const rfc2231Gb = "gb18030'zh-cn'%B1%A8%CF%FA%C7%E5%B5%A5.pdf";
    expect(decodeMimeFilenameText(rfc2231Gb)).toBe("报销清单.pdf");

    const gbkSubjB64 = Buffer.from([0xb2, 0xc6, 0xce, 0xf1, 0xb1, 0xa8, 0xb1, 0xed]).toString("base64");
    expect(decodeMimeFilenameText(`=?GBK?B?${gbkSubjB64}?=.xlsx`)).toBe("财务报表.xlsx");

    const boundary = "----MaildockV2MimeBoundary";
    const pdfBytes = Buffer.from("%PDF-1.6\nChinese attachment body");

    // Includes: named inline PNG, filename-less inline image/jpg (M1), spoofed filename-less image/png, and RFC 2231 PDF
    const rawMime = Buffer.concat([
      Buffer.from(
        [
          `From: "发件人" <sender@163.com>`,
          `To: <recv@qq.com>`,
          `Subject: 内联图片与中文附件名测试`,
          `Message-ID: <mime-cid-1@163.com>`,
          `Date: Thu, 25 Dec 2026 11:00:00 +0800`,
          `MIME-Version: 1.0`,
          `Content-Type: multipart/mixed; boundary="${boundary}"`,
          ``,
          `--${boundary}`,
          `Content-Type: text/html; charset=utf-8`,
          `Content-Transfer-Encoding: base64`,
          ``,
          Buffer.from(`<p>你好</p><img src="cid:logo-inline@163.com" /><img src="cid:nameless-jpg@163.com" />`, "utf8").toString("base64"),
          ``,
          `--${boundary}`,
          `Content-Type: image/png; name="logo.png"`,
          `Content-Disposition: inline; filename="logo.png"`,
          `Content-ID: <logo-inline@163.com>`,
          `Content-Transfer-Encoding: base64`,
          ``,
          TINY_PNG.toString("base64"),
          ``,
          `--${boundary}`,
          `Content-Type: image/jpg`,
          `Content-Disposition: inline`,
          `Content-ID: <nameless-jpg@163.com>`,
          `Content-Transfer-Encoding: base64`,
          ``,
          TINY_JPEG.toString("base64"),
          ``,
          `--${boundary}`,
          `Content-Type: image/png`,
          `Content-Disposition: inline`,
          `Content-ID: <spoofed-inline@163.com>`,
          `Content-Transfer-Encoding: base64`,
          ``,
          Buffer.from("MZ\x90\x00not-a-png").toString("base64"),
          ``,
          `--${boundary}`,
          `Content-Type: application/pdf`,
          `Content-Disposition: attachment; filename*0*=gb18030'zh-cn'%B1%A8%CF%FA; filename*1*=%C7%E5%B5%A5.pdf`,
          `Content-Transfer-Encoding: base64`,
          ``,
          pdfBytes.toString("base64"),
          ``,
          `--${boundary}--`,
          ``,
        ].join("\r\n")
      ),
    ]);

    const parsed = await parseRawEmail(rawMime);
    expect(parsed.attachments).toHaveLength(4);

    const inlineAtt = parsed.attachments.find((a) => a.contentId === "logo-inline@163.com");
    expect(inlineAtt?.isInline).toBe(true);
    expect(inlineAtt?.isBlocked).toBe(false);

    // M1: filename-less inline image/jpg normalized to image/jpeg & allowed
    const namelessJpg = parsed.attachments.find((a) => a.contentId === "nameless-jpg@163.com");
    expect(namelessJpg).toBeDefined();
    expect(namelessJpg?.mimeType).toBe("image/jpeg");
    expect(namelessJpg?.filename.endsWith(".jpg")).toBe(true);
    expect(namelessJpg?.isBlocked).toBe(false);

    // Spoofed filename-less inline PNG still blocked by magic-byte check
    const spoofed = parsed.attachments.find((a) => a.contentId === "spoofed-inline@163.com");
    expect(spoofed?.isBlocked).toBe(true);

    const pdfAtt = parsed.attachments.find((a) => !a.isInline);
    expect(pdfAtt?.filename).toBe("报销清单.pdf");
    expect(pdfAtt?.isBlocked).toBe(false);
  });

  it("H1: inlines verified cid: images strictly as data:image/...;base64,... with size caps, magic checks, and strict img-src data: CSP", () => {
    // 1. email-sanitizer never fabricates /api/messages/<id>/inline/... when inlineCidMap is empty
    const unmappedRes = sanitizeEmailHtml(
      `<p>正文</p><img src="cid:missing@corp.com" alt="Missing" /><img src="https://tracker.evil/open.png" />`,
      { allowRemoteImages: false }
    );
    expect(unmappedRes.html).not.toContain("/api/messages/");
    expect(unmappedRes.html).toContain('alt="Missing"');
    expect(unmappedRes.html).not.toContain("tracker.evil");
    expect(unmappedRes.blockedRemoteCount).toBe(1);

    // Non-data URL in inlineCidMap is rejected
    const badCidRes = sanitizeEmailHtml(`<img src="cid:evil" />`, {
      allowRemoteImages: false,
      inlineCidMap: new Map([["evil", "/api/messages/msg-1/inline/evil"]]),
    });
    expect(badCidRes.html).not.toContain("/api/messages/");
    expect(badCidRes.html).toContain("[内嵌图片不可用]");

    // Strict CSP removes 'self' from img-src and keeps img-src data: when allowRemoteImages=false
    const cspSafe = buildEmailBodyCsp({ allowRemoteImages: false, includeSandbox: true });
    expect(cspSafe).toContain("img-src data:;");
    expect(cspSafe).not.toContain("img-src data: 'self'");
    expect(cspSafe).not.toContain("https:");
    expect(cspSafe).not.toContain("http:");

    // 2. Server-side getMessageDetail inlines valid raster cid, blocks oversized (>1.5MiB) & spoofed magic bytes
    const accId = crypto.randomUUID();
    seedAccount(accId, "h1@163.com");
    const ctx = getDbContext();
    const now = Date.now();
    const msgId = crypto.randomUUID();
    const attDir = path.join(env.dataDir, "attachments");
    fs.mkdirSync(attDir, { recursive: true });

    ctx.db
      .insert(messages)
      .values({
        id: msgId,
        accountId: accId,
        folderRole: "inbox",
        remoteFolder: "INBOX",
        imapUid: 1,
        subject: "H1 Inline Test",
        rawHtmlBody: `<img src="cid:good-cid" /><img src="cid:big-cid" /><img src="cid:fake-cid" />`,
        dateMs: now,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const goodKey = `${crypto.randomUUID()}.bin`;
    fs.writeFileSync(path.join(attDir, goodKey), TINY_PNG);

    const bigKey = `${crypto.randomUUID()}.bin`;
    const bigPng = Buffer.concat([TINY_PNG, Buffer.alloc(1.6 * 1024 * 1024, 0x00)]);
    fs.writeFileSync(path.join(attDir, bigKey), bigPng);

    const fakeKey = `${crypto.randomUUID()}.bin`;
    fs.writeFileSync(path.join(attDir, fakeKey), Buffer.from("NOT_A_PNG_FILE_PAYLOAD"));

    ctx.db
      .insert(attachments)
      .values([
        {
          id: crypto.randomUUID(),
          messageId: msgId,
          accountId: accId,
          filename: "good.png",
          mimeType: "image/png",
          size: TINY_PNG.length,
          contentId: "good-cid",
          isInline: true,
          isBlocked: false,
          storageKey: goodKey,
          createdAt: now,
        },
        {
          id: crypto.randomUUID(),
          messageId: msgId,
          accountId: accId,
          filename: "big.png",
          mimeType: "image/png",
          size: bigPng.length,
          contentId: "big-cid",
          isInline: true,
          isBlocked: false,
          storageKey: bigKey,
          createdAt: now,
        },
        {
          id: crypto.randomUUID(),
          messageId: msgId,
          accountId: accId,
          filename: "fake.png",
          mimeType: "image/png",
          size: 22,
          contentId: "fake-cid",
          isInline: true,
          isBlocked: false,
          storageKey: fakeKey,
          createdAt: now,
        },
      ])
      .run();

    const detail = getMessageDetail(msgId, { allowRemoteImages: false })!;
    expect(detail.sanitizedHtml).toContain(`data:image/png;base64,${TINY_PNG.toString("base64")}`);
    expect(detail.sanitizedHtml).not.toContain("/api/messages/");
    expect(detail.sanitizedHtml).toContain("[内嵌图片不可用]");

    const doc = buildSandboxedEmailDocument(detail.sanitizedHtml, { allowRemoteImages: false });
    expect(doc).toContain("img-src data:;");
    expect(doc).not.toContain("img-src data: 'self'");
  });

  it("parses .ics invitations and hardens serializeIcsEvent against bare CR, parameter/CN quote injection, and invalid METHOD/STATUS (M3)", () => {
    const icsRaw = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "METHOD:REQUEST",
      "BEGIN:VEVENT",
      "UID:meeting-2026-01@corp.com",
      "SUMMARY:2026 Q4 架构评审",
      "DESCRIPTION:讨论同步引擎与存储控制方案\\,",
      " 请提前准备材料\\n附议程链接",
      "LOCATION:3号楼 502 会议室",
      "STATUS:CONFIRMED",
      'ORGANIZER;CN="张经理":mailto:manager@corp.com',
      "ATTENDEE;CN=李四;PARTSTAT=ACCEPTED:mailto:lisi@corp.com",
      "DTSTART;TZID=Asia/Shanghai:20261226T140000",
      "DURATION:PT1H30M",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");

    const parsed = parseIcsCalendar(icsRaw);
    expect(parsed?.summary).toBe("2026 Q4 架构评审");
    expect(parsed?.startIso).toBe("2026-12-26T06:00:00.000Z");
    expect(parsed?.endAtMs).toBe((parsed!.startAtMs ?? 0) + 90 * 60_000);

    // M3: Serialization injection defense
    const injectedExport = serializeIcsEvent({
      uid: "u1\r\nBEGIN:VALARM\rACTION:DISPLAY",
      summary: "Title\rWithBareCR\nAndLF",
      description: "Desc\rline\0null",
      location: "Room\r101",
      organizerName: 'Boss"\r\n;X-INJECT=1',
      organizerEmail: "boss@corp.com\r\nBCC:evil@bad",
      attendees: [
        {
          name: 'Alice"Evil\r\n',
          email: "alice@corp.com\r",
          status: "ACCEPTED\r\nATTENDEE:mailto:evil@x",
        },
      ],
      startAtMs: parsed!.startAtMs,
      endAtMs: parsed!.endAtMs,
      startIso: parsed!.startIso,
      endIso: parsed!.endIso,
      allDay: false,
      method: "REQUEST\r\nX-EVIL:1",
      status: "CONFIRMED\r\nX-EVIL:2",
    });

    // No bare \r outside CRLF line endings and no injected iCalendar lines
    const withoutCrlf = injectedExport.replace(/\r\n/g, "");
    expect(withoutCrlf).not.toContain("\r");
    expect(withoutCrlf).not.toContain("\n");
    expect(withoutCrlf).not.toContain("\0");
    expect(injectedExport).not.toMatch(/^BEGIN:VALARM$/m);
    expect(injectedExport).not.toMatch(/^X-EVIL:/m);
    expect(injectedExport).not.toMatch(/^ATTENDEE:mailto:evil/m);
    expect(injectedExport).toContain("METHOD:PUBLISH");
    expect(injectedExport).toContain(';CN="Boss;X-INJECT=1":mailto:boss@corp.comBCCevil@bad');
    expect(injectedExport).toContain(';CN="AliceEvil":mailto:alice@corp.com');
  });

  it("enforces sync scheduler settings (0|1|3|5|10), M4 activation from 0->5, single-flight lock, backoff, and instrumentation test skip", async () => {
    expect(getSyncIntervalMinutes()).toBe(3);

    setSyncIntervalMinutes(0);
    expect(getSyncSchedulerStatus().running).toBe(false);

    // M4: Turning auto-sync from 0 -> 5 starts scheduler immediately
    const activated = setSyncIntervalMinutes(5, { forceStartInTest: true });
    expect(activated.syncIntervalMinutes).toBe(5);
    expect(activated.running).toBe(true);
    expect(activated.nextRunAt).not.toBeNull();

    expect(() => setSyncIntervalMinutes(2 as 0)).toThrow();
    expect(computeSyncBackoffDelayMs(3, 1)).toBe(360_000);
    expect(computeSyncBackoffDelayMs(10, 10)).toBe(3_600_000);

    const accId = crypto.randomUUID();
    seedAccount(accId, "sched@163.com");

    let calls = 0;
    let releaseSync!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseSync = resolve;
    });

    const tick1 = runScheduledSyncTick({
      syncAccountFn: async () => {
        calls += 1;
        await gate;
        return { syncedMessages: 0 };
      },
    });
    const tick2 = runScheduledSyncTick({
      syncAccountFn: async () => {
        calls += 1;
        return { syncedMessages: 0 };
      },
    });

    releaseSync();
    const [r1, r2] = await Promise.all([tick1, tick2]);
    expect(calls).toBe(1);
    expect(r1).toEqual(r2);

    const failTick = await runScheduledSyncTick({
      syncAccountFn: async () => {
        throw new Error("ETIMEDOUT");
      },
    });
    expect(failTick.consecutiveFailures).toBe(1);
    expect(failTick.backoffMs).toBe(5 * 60_000 * 2);

    const okTick = await runScheduledSyncTick({
      syncAccountFn: async () => ({ syncedMessages: 1 }),
    });
    expect(okTick.consecutiveFailures).toBe(0);
    expect(okTick.backoffMs).toBe(0);

    setSyncIntervalMinutes(0);
    await expect(registerInstrumentation()).resolves.toBeUndefined();
    expect(getSyncSchedulerStatus().running).toBe(false);
  });

  it("C1 + M6: preserves local-only sent (imapUid: null) and draft attachments during purge & 90% LRU eviction, and rejects symlinks", () => {
    expect(getStorageAlertLevel(0.799)).toBe("normal");
    expect(getStorageAlertLevel(0.8)).toBe("warning");
    expect(getStorageAlertLevel(0.95)).toBe("critical");

    const accId = crypto.randomUUID();
    seedAccount(accId, "c1@163.com");
    const ctx = getDbContext();
    const now = Date.now();

    const inboxMsgId = crypto.randomUUID();
    const sentMsgId = crypto.randomUUID();
    const draftMsgId = crypto.randomUUID();

    ctx.db
      .insert(messages)
      .values([
        {
          id: inboxMsgId,
          accountId: accId,
          folderRole: "inbox",
          remoteFolder: "INBOX",
          imapUid: 10,
          subject: "IMAP 可重拉邮件",
          hasAttachments: true,
          dateMs: now,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: sentMsgId,
          accountId: accId,
          folderRole: "sent",
          remoteFolder: "Sent",
          imapUid: null,
          subject: "本地已发送邮件",
          hasAttachments: true,
          dateMs: now,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: draftMsgId,
          accountId: accId,
          folderRole: "drafts",
          remoteFolder: "LocalDrafts",
          imapUid: null,
          subject: "本地草稿",
          hasAttachments: true,
          dateMs: now,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    const attDir = path.join(env.dataDir, "attachments");
    fs.mkdirSync(attDir, { recursive: true });
    const chunkSize = 300 * 1024;

    const imapOldId = crypto.randomUUID();
    const imapNewId = crypto.randomUUID();
    const sentAttId = crypto.randomUUID();
    const draftAttId = crypto.randomUUID();
    const symlinkAttId = crypto.randomUUID();

    const entries = [
      { id: imapOldId, msgId: inboxMsgId, key: `${imapOldId}.bin`, ts: 1000 },
      { id: imapNewId, msgId: inboxMsgId, key: `${imapNewId}.bin`, ts: 5000 },
      { id: sentAttId, msgId: sentMsgId, key: `${sentAttId}.bin`, ts: 500 }, // oldest ts, MUST NEVER be evicted!
      { id: draftAttId, msgId: draftMsgId, key: `${draftAttId}.bin`, ts: 600 }, // MUST NEVER be evicted!
    ];

    for (const e of entries) {
      fs.writeFileSync(path.join(attDir, e.key), Buffer.alloc(chunkSize, 0x42));
      ctx.db
        .insert(attachments)
        .values({
          id: e.id,
          messageId: e.msgId,
          accountId: accId,
          filename: `${e.id}.pdf`,
          mimeType: "application/pdf",
          size: chunkSize,
          isInline: false,
          isBlocked: false,
          storageKey: e.key,
          lastAccessedAt: e.ts,
          createdAt: e.ts,
        })
        .run();
    }

    // M6: Create a symlink pointing outside attachmentsDir
    const outsideTarget = path.join(env.rootDir, "outside-secret.txt");
    fs.writeFileSync(outsideTarget, "TOP_SECRET_DATA");
    const symlinkKey = "symlink-escape.bin";
    fs.symlinkSync(outsideTarget, path.join(attDir, symlinkKey));
    ctx.db
      .insert(attachments)
      .values({
        id: symlinkAttId,
        messageId: inboxMsgId,
        accountId: accId,
        filename: "escape.pdf",
        mimeType: "application/pdf",
        size: 15,
        isInline: false,
        isBlocked: false,
        storageKey: symlinkKey,
        lastAccessedAt: 100,
        createdAt: 100,
      })
      .run();

    // Verify stats accurately distinguish purgeable cache vs local retained attachments
    const statsBefore = computeStorageStats();
    expect(statsBefore.purgeableCacheCount).toBe(2); // symlink ignored by lstatSync!
    expect(statsBefore.purgeableCacheBytes).toBe(2 * chunkSize);
    expect(statsBefore.localRetainedCount).toBe(2);
    expect(statsBefore.localRetainedBytes).toBe(2 * chunkSize);

    // Touch imapOldId so ts order is: sentAttId(500) < draftAttId(600) < imapOldId(2000) < imapNewId(5000)
    touchAttachmentLastAccessed(imapOldId, 2000);

    // Compute quota deterministically so usedBytes > 90% threshold, and evicting 1 file (imapOldId) drops <= 90%
    const targetThresholdBytes = statsBefore.usedBytes - Math.floor(chunkSize / 2);
    const deterministicQuotaGb = (targetThresholdBytes / 0.9) / (1024 * 1024 * 1024);
    process.env.MAILDOCK_STORAGE_QUOTA_GB = deterministicQuotaGb.toFixed(9);

    const lruRes = evictAttachmentsLruIfNeeded();
    expect(lruRes.evictedIds).toEqual([imapOldId]);
    // Symlink target outside attachmentsDir must NEVER be unlinked!
    expect(fs.existsSync(outsideTarget)).toBe(true);
    // Local sent & draft attachments MUST NEVER be evicted even though their ts (500, 600) < imapOldId (2000)!
    expect(lruRes.evictedIds).not.toContain(sentAttId);
    expect(lruRes.evictedIds).not.toContain(draftAttId);
    expect(fs.existsSync(path.join(attDir, `${sentAttId}.bin`))).toBe(true);
    expect(fs.existsSync(path.join(attDir, `${draftAttId}.bin`))).toBe(true);
    expect(fs.existsSync(path.join(attDir, `${imapNewId}.bin`))).toBe(true);

    // Purge ALL cache -> ONLY remaining IMAP cache (imapNewId) is cleared; sent & draft remain 100% intact!
    const purgeAll = purgeAttachmentCache({ scope: "all" });
    expect(purgeAll.purgedCount).toBe(1);
    expect(fs.existsSync(path.join(attDir, `${imapNewId}.bin`))).toBe(false);
    expect(fs.existsSync(path.join(attDir, `${sentAttId}.bin`))).toBe(true);
    expect(fs.existsSync(path.join(attDir, `${draftAttId}.bin`))).toBe(true);
    expect(fs.existsSync(outsideTarget)).toBe(true);

    const sentDb = ctx.db.select().from(attachments).where(eq(attachments.id, sentAttId)).get()!;
    const draftDb = ctx.db.select().from(attachments).where(eq(attachments.id, draftAttId)).get()!;
    expect(sentDb.storageKey).toBe(`${sentAttId}.bin`);
    expect(draftDb.storageKey).toBe(`${draftAttId}.bin`);
  });
});
