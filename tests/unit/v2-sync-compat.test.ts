import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getDbContext } from "@/db";
import { accounts, attachments, messages } from "@/db/schema";
import { register as registerInstrumentation } from "@/instrumentation";
import { parseIcsCalendar, serializeIcsEvent } from "@/lib/mail/ics-parser";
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
  buildInlineImageUrl,
  buildSandboxedEmailDocument,
  sanitizeEmailHtml,
} from "@/lib/security/email-sanitizer";
import { createIsolatedTestEnv, type IsolatedTestEnv } from "../helpers/test-env";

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

  it("normalizes thread subjects and resolves threads via References root -> In-Reply-To -> Subject + legacy compatibility", () => {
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

    // 4. Deterministic stateless fallback works for legacy NULL thread_id rows
    const refThreadId = computeDeterministicThreadId({
      messageId: "<leaf@x.com>",
      inReplyTo: "<mid@x.com>",
      referencesHeader: "<root@x.com> <mid@x.com>",
      subject: "Re: Topic",
    });
    const rootThreadId = computeDeterministicThreadId({
      messageId: "<root@x.com>",
      subject: "Topic",
    });
    expect(refThreadId).not.toBe("");
    expect(rootThreadId).not.toBe("");
  });

  it("decodes GBK/GB18030/RFC2231 Chinese attachment filenames and preserves inline content_id + is_inline=1", async () => {
    // Test decodeMimeFilenameText directly across RFC 2231 & RFC 2047
    // "报销清单.pdf" in GB18030 = B1 A8 CF FA C7 E5 B5 A5
    const rfc2231Gb = "gb18030'zh-cn'%B1%A8%CF%FA%C7%E5%B5%A5.pdf";
    expect(decodeMimeFilenameText(rfc2231Gb)).toBe("报销清单.pdf");

    // "财务报表.xlsx" in GBK RFC 2047
    const gbkSubjB64 = Buffer.from([0xb2, 0xc6, 0xce, 0xf1, 0xb1, 0xa8, 0xb1, 0xed]).toString("base64");
    expect(decodeMimeFilenameText(`=?GBK?B?${gbkSubjB64}?=.xlsx`)).toBe("财务报表.xlsx");

    // Build real multipart/related + mixed MIME message with multi-segment RFC 2231 GB18030 attachment + inline CID PNG
    const boundary = "----MaildockV2MimeBoundary";
    const tinyPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64"
    );
    const pdfBytes = Buffer.from("%PDF-1.6\nChinese attachment body");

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
          Buffer.from(`<p>你好</p><img src="cid:logo-inline@163.com" /><img src="https://evil.tracker/px.png" />`, "utf8").toString("base64"),
          ``,
          `--${boundary}`,
          `Content-Type: image/png; name="logo.png"`,
          `Content-Disposition: inline; filename="logo.png"`,
          `Content-ID: <logo-inline@163.com>`,
          `Content-Transfer-Encoding: base64`,
          ``,
          tinyPng.toString("base64"),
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
    expect(parsed.attachments).toHaveLength(2);

    const inlineAtt = parsed.attachments.find((a) => a.isInline);
    expect(inlineAtt).toBeDefined();
    expect(inlineAtt?.contentId).toBe("logo-inline@163.com");
    expect(inlineAtt?.isInline).toBe(true);
    expect(inlineAtt?.isBlocked).toBe(false);

    const pdfAtt = parsed.attachments.find((a) => !a.isInline);
    expect(pdfAtt).toBeDefined();
    expect(pdfAtt?.filename).toBe("报销清单.pdf");
    expect(pdfAtt?.isBlocked).toBe(false);
  });

  it("rewrites cid: images safely to /api/messages/<id>/inline/<cid> without unlocking remote HTTP/HTTPS images", () => {
    const cidMap = new Map<string, string>([
      ["logo@corp.com", buildInlineImageUrl("msg-123", "logo@corp.com")],
    ]);

    const res = sanitizeEmailHtml(
      `<p>正文</p><img src="cid:logo@corp.com" alt="Logo" /><img src="https://tracker.evil/open.png" /><img src="http://127.0.0.1/ssrf.png" />`,
      {
        allowRemoteImages: false,
        inlineCidMap: cidMap,
        messageId: "msg-123",
      }
    );

    expect(res.html).toContain('src="/api/messages/msg-123/inline/logo%40corp.com"');
    expect(res.html).not.toContain("tracker.evil");
    expect(res.html).not.toContain("127.0.0.1");
    expect(res.blockedRemoteCount).toBe(2);

    // Malicious cid path traversal attempts must never resolve
    const badMap = new Map<string, string>([
      ["evil", "/api/messages/msg-123/inline/..%2F..%2Fsecret"],
    ]);
    const badCidRes = sanitizeEmailHtml(`<img src="cid:evil" />`, {
      allowRemoteImages: false,
      inlineCidMap: badMap,
    });
    expect(badCidRes.html).not.toContain("/api/messages/");

    const cspSafe = buildEmailBodyCsp({ allowRemoteImages: false, includeSandbox: true });
    expect(cspSafe).toContain("img-src data:");
    expect(cspSafe).not.toContain("https:");
    expect(cspSafe).not.toContain("http:");

    const doc = buildSandboxedEmailDocument(res.html, { allowRemoteImages: false });
    expect(doc).toContain('src="/api/messages/msg-123/inline/logo%40corp.com"');
  });

  it("parses .ics calendar invitations (folded lines, TZID, attendees, all-day, duration) and round-trips serialization", async () => {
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
      "ATTENDEE;CN=王五;PARTSTAT=TENTATIVE:mailto:wangwu@corp.com",
      "DTSTART;TZID=Asia/Shanghai:20261226T140000",
      "DURATION:PT1H30M",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");

    const parsed = parseIcsCalendar(icsRaw);
    expect(parsed).not.toBeNull();
    expect(parsed?.uid).toBe("meeting-2026-01@corp.com");
    expect(parsed?.method).toBe("REQUEST");
    expect(parsed?.status).toBe("CONFIRMED");
    expect(parsed?.summary).toBe("2026 Q4 架构评审");
    expect(parsed?.location).toBe("3号楼 502 会议室");
    expect(parsed?.organizerName).toBe("张经理");
    expect(parsed?.organizerEmail).toBe("manager@corp.com");
    expect(parsed?.attendees).toHaveLength(2);
    expect(parsed?.attendees[0]).toEqual({
      name: "李四",
      email: "lisi@corp.com",
      status: "ACCEPTED",
    });
    expect(parsed?.allDay).toBe(false);
    expect(parsed?.startAtMs).not.toBeNull();
    expect(parsed?.endAtMs).toBe((parsed!.startAtMs ?? 0) + 90 * 60_000);
    // 2026-12-26 14:00:00 Asia/Shanghai == 06:00:00Z
    expect(parsed?.startIso).toBe("2026-12-26T06:00:00.000Z");

    // Round-trip serialization
    const exported = serializeIcsEvent(parsed!);
    const reparsed = parseIcsCalendar(exported);
    expect(reparsed?.summary).toBe("2026 Q4 架构评审");
    expect(reparsed?.location).toBe("3号楼 502 会议室");
    expect(reparsed?.startAtMs).toBe(parsed?.startAtMs);
    expect(reparsed?.endAtMs).toBe(parsed?.endAtMs);

    // All-day event
    const allDayIcs = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "BEGIN:VEVENT",
      "UID:holiday-1",
      "SUMMARY:元旦放假",
      "DTSTART;VALUE=DATE:20270101",
      "DTEND;VALUE=DATE:20270102",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");
    const allDay = parseIcsCalendar(allDayIcs);
    expect(allDay?.allDay).toBe(true);
    expect(allDay?.summary).toBe("元旦放假");

    // parseRawEmail automatically extracts .ics attachment
    const boundary = "----IcsMimeBoundary";
    const mimeWithIcs = Buffer.from(
      [
        `From: boss@corp.com`,
        `To: dev@corp.com`,
        `Subject: 邀请: 架构评审`,
        `Message-ID: <ics-mail-1@corp.com>`,
        `Date: Thu, 25 Dec 2026 12:00:00 +0800`,
        `MIME-Version: 1.0`,
        `Content-Type: multipart/mixed; boundary="${boundary}"`,
        ``,
        `--${boundary}`,
        `Content-Type: text/plain; charset=utf-8`,
        ``,
        `请查收会议邀请。`,
        ``,
        `--${boundary}`,
        `Content-Type: text/calendar; charset=utf-8; method=REQUEST`,
        `Content-Disposition: attachment; filename="invite.ics"`,
        `Content-Transfer-Encoding: base64`,
        ``,
        Buffer.from(icsRaw, "utf8").toString("base64"),
        ``,
        `--${boundary}--`,
        ``,
      ].join("\r\n")
    );
    const parsedMail = await parseRawEmail(mimeWithIcs);
    expect(parsedMail.ics?.summary).toBe("2026 Q4 架构评审");
    expect(parsedMail.attachments[0]?.isBlocked).toBe(false);
    expect(parsedMail.attachments[0]?.filename).toBe("invite.ics");
  });

  it("enforces sync scheduler settings (0|1|3|5|10), single-flight lock, exponential backoff, and instrumentation test skip", async () => {
    // Default interval = 3 minutes
    expect(getSyncIntervalMinutes()).toBe(3);

    setSyncIntervalMinutes(5);
    expect(getSyncIntervalMinutes()).toBe(5);

    expect(() => setSyncIntervalMinutes(2 as 0)).toThrow();

    // Exponential backoff calculation
    expect(computeSyncBackoffDelayMs(0, 3)).toBe(0);
    expect(computeSyncBackoffDelayMs(3, 0)).toBe(180_000);
    expect(computeSyncBackoffDelayMs(3, 1)).toBe(360_000);
    expect(computeSyncBackoffDelayMs(3, 2)).toBe(720_000);
    expect(computeSyncBackoffDelayMs(10, 10)).toBe(3_600_000); // capped at 1h

    const accId = crypto.randomUUID();
    seedAccount(accId, "sched@163.com");

    // Single-flight lock: concurrent ticks execute syncFn only once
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
    expect(r1.consecutiveFailures).toBe(0);

    // Failure increments consecutiveFailures & backoffMs; subsequent success resets them
    const failTick1 = await runScheduledSyncTick({
      syncAccountFn: async () => {
        throw new Error("ETIMEDOUT");
      },
    });
    expect(failTick1.consecutiveFailures).toBe(1);
    expect(failTick1.backoffMs).toBe(5 * 60_000 * 2);

    const failTick2 = await runScheduledSyncTick({
      syncAccountFn: async () => {
        throw new Error("ETIMEDOUT");
      },
    });
    expect(failTick2.consecutiveFailures).toBe(2);
    expect(failTick2.backoffMs).toBe(5 * 60_000 * 4);

    const okTick = await runScheduledSyncTick({
      syncAccountFn: async () => ({ syncedMessages: 1 }),
    });
    expect(okTick.consecutiveFailures).toBe(0);
    expect(okTick.backoffMs).toBe(0);

    setSyncIntervalMinutes(0);
    const status = getSyncSchedulerStatus();
    expect(status.syncIntervalMinutes).toBe(0);
    expect(status.enabled).toBe(false);
    expect(status.running).toBe(false);

    // Instrumentation register() skips safely during Vitest/test phase
    await expect(registerInstrumentation()).resolves.toBeUndefined();
    expect(getSyncSchedulerStatus().running).toBe(false);
  });

  it("computes 20G storage stats + alert thresholds, purges cache without deleting DB records, and runs LRU eviction at >90%", () => {
    expect(getStorageAlertLevel(0.5)).toBe("normal");
    expect(getStorageAlertLevel(0.799)).toBe("normal");
    expect(getStorageAlertLevel(0.8)).toBe("warning");
    expect(getStorageAlertLevel(0.949)).toBe("warning");
    expect(getStorageAlertLevel(0.95)).toBe("critical");

    const accId = crypto.randomUUID();
    seedAccount(accId, "storage@163.com");
    const ctx = getDbContext();
    const now = Date.now();
    const msgId = crypto.randomUUID();

    ctx.db
      .insert(messages)
      .values({
        id: msgId,
        accountId: accId,
        folderRole: "inbox",
        remoteFolder: "INBOX",
        imapUid: 10,
        subject: "大附件测试",
        fromName: "Sender",
        fromAddress: "s@corp.com",
        textBody: "附件测试内容",
        hasAttachments: true,
        dateMs: now,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // Create 3 cached files in attachmentsDir (~300 KB each) + 1 inline image (~50 KB)
    const attDir = path.join(env.dataDir, "attachments");
    fs.mkdirSync(attDir, { recursive: true });

    const chunkSize = 300 * 1024; // 300 KiB
    const inlineSize = 50 * 1024; // 50 KiB

    const att1Id = crypto.randomUUID();
    const att2Id = crypto.randomUUID();
    const att3Id = crypto.randomUUID();
    const inlineId = crypto.randomUUID();

    const files = [
      { id: att1Id, key: `${att1Id}.bin`, size: chunkSize, isInline: false, lastAccessed: 1000, cid: null },
      { id: att2Id, key: `${att2Id}.bin`, size: chunkSize, isInline: false, lastAccessed: 2000, cid: null },
      { id: att3Id, key: `${att3Id}.bin`, size: chunkSize, isInline: false, lastAccessed: 3000, cid: null },
      { id: inlineId, key: `${inlineId}.bin`, size: inlineSize, isInline: true, lastAccessed: 4000, cid: "img@1" },
    ];

    for (const f of files) {
      fs.writeFileSync(path.join(attDir, f.key), Buffer.alloc(f.size, 0x41));
      ctx.db
        .insert(attachments)
        .values({
          id: f.id,
          messageId: msgId,
          accountId: accId,
          filename: f.isInline ? "logo.png" : `${f.id}.pdf`,
          mimeType: f.isInline ? "image/png" : "application/pdf",
          size: f.size,
          contentId: f.cid,
          isInline: f.isInline,
          isBlocked: false,
          storageKey: f.key,
          lastAccessedAt: f.lastAccessed,
          createdAt: f.lastAccessed,
        })
        .run();
    }

    // Default quota is 20 GB -> normal alert level
    const defaultStats = computeStorageStats();
    expect(defaultStats.quotaGb).toBe(20);
    expect(defaultStats.alertLevel).toBe("normal");
    expect(defaultStats.attachmentsBytes).toBe(3 * chunkSize + inlineSize);
    expect(defaultStats.accounts).toHaveLength(1);
    expect(defaultStats.accounts[0]?.attachmentBytes).toBe(3 * chunkSize + inlineSize);

    // Touch att1 so att1 becomes newest (5000), making att2 (2000) the oldest LRU candidate!
    touchAttachmentLastAccessed(att1Id, 5000);

    // Set tiny quota (0.001 GB ~= 1,073,741 bytes; 90% ~= 966,367 bytes)
    // Total used (~950KB attachments + ~100KB SQLite DB ~= 1.05MB) > 90% (~966KB)
    process.env.MAILDOCK_STORAGE_QUOTA_GB = "0.001";
    const beforeLru = computeStorageStats();
    expect(beforeLru.usedBytes).toBeGreaterThan(beforeLru.lruThresholdBytes);
    expect(beforeLru.alertLevel === "warning" || beforeLru.alertLevel === "critical").toBe(true);

    const lruRes = evictAttachmentsLruIfNeeded();
    expect(lruRes.evictedCount).toBeGreaterThanOrEqual(1);
    // att2 (lastAccessedAt = 2000) MUST be evicted before att3 (3000), inline (4000), and touched att1 (5000)!
    expect(lruRes.evictedIds[0]).toBe(att2Id);
    expect(fs.existsSync(path.join(attDir, `${att2Id}.bin`))).toBe(false);
    expect(fs.existsSync(path.join(attDir, `${att1Id}.bin`))).toBe(true);
    expect(lruRes.usedBytesAfter).toBeLessThanOrEqual(beforeLru.lruThresholdBytes);

    // DB rows MUST NOT be deleted; only storage_key is set to NULL
    const att2Db = ctx.db.select().from(attachments).where(eq(attachments.id, att2Id)).get();
    expect(att2Db).toBeDefined();
    expect(att2Db?.storageKey).toBeNull();

    // Purge non-inline cache keeps inline image intact and clears non-inline storage_key
    const purgeNonInline = purgeAttachmentCache({ scope: "non_inline" });
    expect(purgeNonInline.purgedCount).toBeGreaterThanOrEqual(1);
    expect(fs.existsSync(path.join(attDir, `${inlineId}.bin`))).toBe(true);
    expect(fs.existsSync(path.join(attDir, `${att1Id}.bin`))).toBe(false);
    expect(fs.existsSync(path.join(attDir, `${att3Id}.bin`))).toBe(false);

    // Purge all clears inline image too, while preserving all 4 DB rows & message row
    const purgeAll = purgeAttachmentCache({ scope: "all" });
    expect(purgeAll.purgedCount).toBe(1);
    expect(fs.existsSync(path.join(attDir, `${inlineId}.bin`))).toBe(false);
    expect(ctx.db.select().from(attachments).all()).toHaveLength(4);
    expect(ctx.db.select().from(messages).all()).toHaveLength(1);
    expect(purgeAll.stats.attachmentsBytes).toBe(0);
  });
});
