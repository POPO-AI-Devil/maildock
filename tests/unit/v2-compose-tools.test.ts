import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { simpleParser } from "mailparser";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getDbContext } from "@/db";
import { attachments, contacts, messages } from "@/db/schema";
import { createAccount, updateAccount } from "@/lib/mail/account-service";
import { buildNonSensitiveBackupExport } from "@/lib/mail/backup-export";
import { searchContacts, upsertContactsFromAddresses } from "@/lib/mail/contact-service";
import { validateCustomFolderName } from "@/lib/mail/custom-folder";
import { buildMessageEml } from "@/lib/mail/eml-export";
import {
  MAX_MAIL_RULES,
  applyRulesToExistingMessages,
  assertSafeRegexPattern,
  createRule,
  doesRuleMatchMessage,
} from "@/lib/mail/rule-service";
import {
  buildComposeBodyWithSignature,
  buildReplyRecipients,
  replaceAccountSignatureInBody,
} from "@/lib/mail/signature";
import { parseSafeListUnsubscribe } from "@/lib/mail/unsubscribe";
import {
  MAX_PENDING_SCHEDULED_SENDS,
  ScheduledQueueLimitError,
  STALE_SENDING_TIMEOUT_MS,
  createScheduledSend,
  processDueScheduledSends,
} from "@/lib/mail/scheduled-send-service";
import {
  getPreviewKind,
  isPreviewableAttachmentMime,
  resolveSafePreviewMime,
  validateBatchAttachments,
} from "@/lib/security/attachment-core";
import { getStoragePaths } from "@/lib/security/config-isolation";
import { createIsolatedTestEnv, type IsolatedTestEnv } from "../helpers/test-env";

describe("Maildock v2.0 Compose, Preview, Rules & Efficiency Unit Tests", () => {
  let env: IsolatedTestEnv;

  beforeEach(() => {
    env = createIsolatedTestEnv("maildock-v2-unit-");
  });

  afterEach(() => {
    env.cleanup();
  });

  it("auto-backfills contacts from messages when empty, upserts hits, and ranks by hit_count & last_used_at", () => {
    const ctx = getDbContext();
    const acc = createAccount({
      provider: "163",
      email: "owner@163.com",
      displayName: "Owner",
      secret: "auth-code-123",
    });

    const now = Date.now();
    ctx.db
      .insert(messages)
      .values([
        {
          id: crypto.randomUUID(),
          accountId: acc.id,
          folderRole: "inbox",
          remoteFolder: "INBOX",
          imapUid: 1,
          subject: "Hello 1",
          fromName: "Alice",
          fromAddress: "alice@example.com",
          toJson: JSON.stringify([{ name: "Bob", address: "bob@example.com" }]),
          ccJson: "[]",
          textBody: "hi",
          dateMs: now - 5000,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: crypto.randomUUID(),
          accountId: acc.id,
          folderRole: "inbox",
          remoteFolder: "INBOX",
          imapUid: 2,
          subject: "Hello 2",
          fromName: "Alice",
          fromAddress: "alice@example.com",
          toJson: "[]",
          ccJson: JSON.stringify([{ name: "Carol", address: "carol@example.com" }]),
          textBody: "hi again",
          dateMs: now - 1000,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    // First query sees empty contacts table -> automatically backfills from messages
    expect(ctx.db.select().from(contacts).all()).toHaveLength(0);
    const ranked = searchContacts({ query: "example.com" });
    expect(ranked.length).toBe(3);
    expect(ranked[0]?.email).toBe("alice@example.com");
    expect(ranked[0]?.hitCount).toBe(2);

    // Upsert new & existing addresses increments hit count and keeps sorting accurate
    upsertContactsFromAddresses(["Bob <bob@example.com>", "bob@example.com", "david@example.com"], {
      accountId: acc.id,
      usedAt: now + 5000,
    });
    const afterUpsert = searchContacts({ query: "" });
    expect(afterUpsert[0]?.email).toBe("bob@example.com");
    expect(afterUpsert[0]?.hitCount).toBe(3);

    // SQL LIKE wildcard characters are escaped properly and >200 query is rejected
    expect(searchContacts({ query: "%_%" })).toHaveLength(0);
    expect(() => searchContacts({ query: "a".repeat(201) })).toThrow();
  });

  it("handles per-account signatures, sender switching, and Reply All recipient deduplication", () => {
    const acc1 = createAccount({
      provider: "163",
      email: "work@163.com",
      displayName: "Work",
      secret: "secret-1",
      signatureText: "Work Signature\nExt 100",
      signatureHtml: "<p>Work</p><script>alert(1)</script>",
    });
    expect(acc1.signatureText).toBe("Work Signature\nExt 100");
    expect(acc1.signatureHtml).toBe("<p>Work</p>");
    expect(acc1.signatureHtml).not.toContain("<script");

    const acc2 = updateAccount(acc1.id, {
      signatureText: "Updated Signature",
    });
    expect(acc2.signatureText).toBe("Updated Signature");

    const initialBody = buildComposeBodyWithSignature(
      "Hi team,",
      "Sig A",
      "\n\n---- 原始邮件 ----\nFrom: boss@corp.com\n\nOriginal"
    );
    const switchedToB = replaceAccountSignatureInBody(initialBody, "Sig A", "Sig B");
    expect(switchedToB).toContain("Hi team,");
    expect(switchedToB).toContain("-- \nSig B");
    expect(switchedToB).not.toContain("Sig A");
    expect(switchedToB).toContain("---- 原始邮件 ----");

    const switchedToEmpty = replaceAccountSignatureInBody(switchedToB, "Sig B", "");
    expect(switchedToEmpty).not.toContain("Sig B");
    expect(switchedToEmpty).toContain("Hi team,");

    // Reply All excludes current self email and deduplicates case-insensitively
    const replyAll = buildReplyRecipients({
      fromAddress: "sender@partner.com",
      to: [
        { address: "work@163.com" },
        { address: "teammate@163.com" },
        { address: "SENDER@PARTNER.COM" },
      ],
      cc: [{ address: "Teammate@163.com" }, { address: "cc@partner.com" }],
      selfEmail: "WORK@163.COM",
      replyAll: true,
    });
    expect(replyAll.to).toEqual(["sender@partner.com"]);
    expect(replyAll.cc).toEqual(["teammate@163.com", "cc@partner.com"]);
  });

  it("enforces attachment preview allowlist and magic-byte validation for pasted/stored files", () => {
    const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const validPdf = Buffer.from("%PDF-1.6\n%test");

    expect(resolveSafePreviewMime("image/png", "shot.png", validPng)).toBe("image/png");
    expect(resolveSafePreviewMime("application/pdf", "doc.pdf", validPdf)).toBe("application/pdf");
    expect(getPreviewKind("application/pdf", "doc.pdf")).toBe("pdf");
    expect(getPreviewKind("image/png", "shot.png")).toBe("image");
    expect(getPreviewKind("text/html", "tricky.html.pdf")).toBeNull();
    expect(isPreviewableAttachmentMime("text/html", "tricky.html.pdf")).toBe(false);

    // Reject HTML, SVG, JS, and spoofed files even if extension/header tries to trick
    expect(resolveSafePreviewMime("text/html", "evil.html", Buffer.from("<script>1</script>"))).toBeNull();
    expect(
      resolveSafePreviewMime(
        "image/svg+xml",
        "xss.svg",
        Buffer.from('<svg onload="alert(1)"></svg>')
      )
    ).toBeNull();
    expect(resolveSafePreviewMime("image/png", "fake.png", Buffer.from("<html>xss</html>"))).toBeNull();
    expect(resolveSafePreviewMime("application/zip", "archive.zip", Buffer.from("PK\x03\x04"))).toBeNull();

    // Pasted clipboard image validation
    expect(
      validateBatchAttachments([
        {
          filename: "screenshot.png",
          mimeType: "image/png",
          size: validPng.length,
          content: validPng,
        },
      ]).ok
    ).toBe(true);

    expect(
      validateBatchAttachments([
        {
          filename: "fake-paste.png",
          mimeType: "image/png",
          size: 16,
          content: Buffer.from("MZ\x90\x00not-a-png-file"),
        },
      ]).ok
    ).toBe(false);
  });

  it("limits variable-width bounded quantifiers to at most 2 without restricting fixed repetition counts", () => {
    expect(() => assertSafeRegexPattern("a{1,20}b{1,20}c{1,20}")).toThrow();
    expect(() => assertSafeRegexPattern("[a-z]{1,20}[a-z]{1,20}[a-z]{1,20}")).toThrow();
    expect(() =>
      assertSafeRegexPattern("^\\d{4}-\\d{2}-\\d{2}-[a-z]{1,10}-[a-z]{1,10}$")
    ).not.toThrow();
    expect(() => assertSafeRegexPattern("^\\d{4}-\\d{2}-\\d{2}-\\w{2,2}$")).not.toThrow();
  });

  it("blocks ReDoS regex patterns, enforces max rules cap, and evaluates/applies safe rules", () => {
    const dangerousPatterns = [
      "(a+)+$",
      "(a*)*",
      "(a|a)+$",
      "((a|aa))+c",
      "a*a*a*a*a*a*c",
      "[a-z]+[a-z]+",
      "a+b+c+",
      ".*a.*b",
      "a?".repeat(35) + "b",
      "a{0,20}".repeat(12) + "b",
      "a{1,2}".repeat(7) + "b",
      "a?b?c?d?",
      "([a-zA-Z]+)*",
      "(.*a){2,}",
      ".*.*foo",
      "(a+)\\1",
      "(?=a+)a+",
      "a".repeat(121),
    ];

    for (const pat of dangerousPatterns) {
      expect(() => assertSafeRegexPattern(pat)).toThrow();
    }

    expect(() => assertSafeRegexPattern("^invoice-\\d{4}-(paid|due)$")).not.toThrow();
    expect(() => assertSafeRegexPattern("(?:paid|due)-\\d{4}")).not.toThrow();
    expect(() => assertSafeRegexPattern("^foo.*bar$")).not.toThrow();
    expect(() => assertSafeRegexPattern("^order-\\d{1,10}-[a-z]+$")).not.toThrow();

    const ctx = getDbContext();
    const acc = createAccount({
      provider: "qq",
      email: "user@qq.com",
      secret: "qq-secret",
    });

    const msgId = crypto.randomUUID();
    const now = Date.now();
    ctx.db
      .insert(messages)
      .values({
        id: msgId,
        accountId: acc.id,
        folderRole: "inbox",
        remoteFolder: "INBOX",
        imapUid: 10,
        subject: "Invoice-2026 Monthly Receipt",
        fromName: "Billing",
        fromAddress: "billing@vendor.com",
        toJson: JSON.stringify([{ name: "", address: "user@qq.com" }]),
        ccJson: "[]",
        textBody: "Your invoice is ready",
        isRead: false,
        isStarred: false,
        dateMs: now,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const rule = createRule({
      name: "Auto archive & tag vendor invoices",
      accountId: acc.id,
      conditions: [
        { field: "from", operator: "contains", value: "vendor.com" },
        { field: "subject", operator: "matches_regex", value: "^invoice-\\d{4}" },
      ],
      actions: [
        { type: "mark_read" },
        { type: "star" },
        { type: "move_custom_folder", value: "财务票据" },
      ],
    });

    expect(
      doesRuleMatchMessage(rule, {
        accountId: acc.id,
        fromName: "Billing",
        fromAddress: "billing@vendor.com",
        toJson: "[]",
        ccJson: "[]",
        subject: "Invoice-2026 Monthly Receipt",
        textBody: "",
        hasAttachments: false,
      })
    ).toBe(true);

    const applied = applyRulesToExistingMessages();
    expect(applied.matched).toBe(1);
    expect(applied.updated).toBe(1);

    const updatedMsg = ctx.db.select().from(messages).where(eqId(msgId)).get()!;
    expect(updatedMsg.isRead).toBe(true);
    expect(updatedMsg.isStarred).toBe(true);
    expect(updatedMsg.customFolder).toBe("财务票据");

    // Enforce MAX_MAIL_RULES limit
    for (let i = 1; i < MAX_MAIL_RULES; i++) {
      createRule({
        name: `Rule ${i}`,
        conditions: [{ field: "subject", operator: "contains", value: `kw-${i}` }],
        actions: [{ type: "mark_read" }],
      });
    }
    expect(() =>
      createRule({
        name: "Overflow Rule",
        conditions: [{ field: "subject", operator: "contains", value: "overflow" }],
        actions: [{ type: "mark_read" }],
      })
    ).toThrow();
  });

  it("strictly validates List-Unsubscribe URLs against IPv6/CGNAT/loopback/CRLF bypasses and custom folder names", () => {
    const parsed = parseSafeListUnsubscribe(
      "<javascript:alert(1)>, <http://insecure.example.com/unsub>, <https://127.0.0.1/ssrf>, <https://mail.example.com/unsub?id=42>, <mailto:unsub@example.com?subject=Bye%0d%0aBcc:evil@attacker.com%0aX-Injected:1>"
    );
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({
      type: "https",
      url: "https://mail.example.com/unsub?id=42",
    });
    expect(parsed[1]).toMatchObject({
      type: "mailto",
      email: "unsub@example.com",
      subject: "Bye  Bcc:evil@attacker.com X-Injected:1",
    });
    expect(parsed[1]?.type === "mailto" && /[\r\n\0]/.test(parsed[1].subject)).toBe(false);

    const blockedUrls = [
      "javascript:alert(document.cookie)",
      "data:text/html,<script>alert(1)</script>",
      "https://localhost/admin",
      "https://localhost./admin",
      "https://[::ffff:127.0.0.1]/unsub",
      "https://[::ffff:169.254.169.254]/latest/meta-data",
      "https://[fc00::1]/unsub",
      "https://[fd12:3456::1]/unsub",
      "https://[fe80::1]/unsub",
      "https://[::]/unsub",
      "https://[::1]/unsub",
      "https://100.64.0.1/unsub",
      "https://100.127.255.254/unsub",
      "https://0.0.0.1/unsub",
      "https://0.0.0.0/unsub",
      "https://2130706433/unsub",
      "https://0x7f000001/unsub",
    ];
    for (const badUrl of blockedUrls) {
      expect(parseSafeListUnsubscribe(badUrl)).toEqual([]);
    }

    expect(validateCustomFolderName("项目归档")).toBe("项目归档");
    expect(validateCustomFolderName("Receipts-2026")).toBe("Receipts-2026");
    for (const bad of ["", "   ", "../secret", "a/b", "a\\b", "<script>", "inbox", "Trash", ".hidden"]) {
      expect(() => validateCustomFolderName(bad)).toThrow();
    }
  });

  it("enforces scheduled send queue limit (50) and recovers stale sending jobs after timeout", async () => {
    const ctx = getDbContext();
    const acc = createAccount({
      provider: "163",
      email: "sched@163.com",
      secret: "sched-secret",
    });

    const baseNow = Date.now();
    for (let i = 0; i < MAX_PENDING_SCHEDULED_SENDS; i++) {
      createScheduledSend(
        {
          accountId: acc.id,
          sendAt: baseNow + 60_000 + i * 1000,
          to: ["dest@example.com"],
          subject: `Queued ${i}`,
          textBody: "Body",
        },
        { nowMs: baseNow }
      );
    }

    expect(() =>
      createScheduledSend(
        {
          accountId: acc.id,
          sendAt: baseNow + 120_000,
          to: ["dest@example.com"],
          subject: "Overflow",
          textBody: "Body",
        },
        { nowMs: baseNow }
      )
    ).toThrow(ScheduledQueueLimitError);

    // Seed a stale "sending" task (>10 min old) with a sched-*.bin file and retryCount=2 -> should fail & clean up file
    const { attachmentsDir } = getStoragePaths();
    fs.mkdirSync(attachmentsDir, { recursive: true, mode: 0o700 });
    const staleFileKey = `sched-${crypto.randomUUID()}.bin`;
    const staleFilePath = path.join(attachmentsDir, staleFileKey);
    fs.writeFileSync(staleFilePath, Buffer.from("stale-attachment"), { mode: 0o600 });

    const staleId = crypto.randomUUID();
    const { scheduledSends } = await import("@/db/schema");
    ctx.db
      .insert(scheduledSends)
      .values({
        id: staleId,
        accountId: acc.id,
        payloadJson: JSON.stringify({
          accountId: acc.id,
          to: ["dest@example.com"],
          subject: "Stale Job",
          textBody: "Stuck",
          attachments: [
            {
              filename: "note.txt",
              mimeType: "text/plain",
              storageKey: staleFileKey,
              size: 16,
            },
          ],
        }),
        sendAt: baseNow - 700_000,
        status: "sending",
        retryCount: 2,
        createdAt: baseNow - 700_000,
        updatedAt: baseNow - STALE_SENDING_TIMEOUT_MS - 5000,
      })
      .run();

    await processDueScheduledSends({ nowMs: baseNow });
    const recovered = ctx.db
      .select()
      .from(scheduledSends)
      .where(eq(scheduledSends.id, staleId))
      .get()!;
    expect(recovered.status).toBe("failed");
    expect(recovered.retryCount).toBe(3);
    expect(fs.existsSync(staleFilePath)).toBe(false);
  });

  it("builds valid RFC 5322 .eml exports and non-sensitive backup JSON free of credentials", async () => {
    const ctx = getDbContext();
    const acc = createAccount({
      provider: "163",
      email: "export@163.com",
      displayName: "导出账号",
      secret: "SUPER-SECRET-AUTH-CODE-999",
      signatureText: "Export Sig",
    });

    const { attachmentsDir } = getStoragePaths();
    fs.mkdirSync(attachmentsDir, { recursive: true, mode: 0o700 });
    const safeKey = `${crypto.randomUUID()}.bin`;
    fs.writeFileSync(path.join(attachmentsDir, safeKey), Buffer.from("%PDF-1.4\nhello"), {
      mode: 0o600,
    });

    const msgId = crypto.randomUUID();
    const now = Date.now();
    ctx.db
      .insert(messages)
      .values({
        id: msgId,
        accountId: acc.id,
        folderRole: "inbox",
        remoteFolder: "INBOX",
        imapUid: 1,
        messageId: "<eml-test@163.com>",
        subject: "中文导出测试邮件",
        fromName: "发件人",
        fromAddress: "sender@example.com",
        toJson: JSON.stringify([{ name: "导出账号", address: "export@163.com" }]),
        ccJson: "[]",
        textBody: "这是导出的正文内容。",
        rawHtmlBody: "<p>这是导出的正文内容。</p>",
        hasAttachments: true,
        listUnsubscribeUrl: "<https://example.com/unsub>",
        dateMs: now,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.db
      .insert(attachments)
      .values([
        {
          id: crypto.randomUUID(),
          messageId: msgId,
          accountId: acc.id,
          filename: "发票.pdf",
          mimeType: "application/pdf",
          size: 14,
          isBlocked: false,
          storageKey: safeKey,
          createdAt: now,
        },
        {
          id: crypto.randomUUID(),
          messageId: msgId,
          accountId: acc.id,
          filename: "bad.exe",
          mimeType: "application/x-msdownload",
          size: 10,
          isBlocked: true,
          blockReason: "blocked",
          storageKey: null,
          createdAt: now,
        },
      ])
      .run();

    const eml = await buildMessageEml(msgId);
    expect(eml).not.toBeNull();
    expect(eml!.filename).toMatch(/\.eml$/);
    const parsedEml = await simpleParser(eml!.content);
    expect(parsedEml.subject).toBe("中文导出测试邮件");
    expect(parsedEml.text?.trim()).toBe("这是导出的正文内容。");
    expect(parsedEml.attachments).toHaveLength(1);
    expect(parsedEml.attachments[0]?.filename).toBe("发票.pdf");

    const backup = buildNonSensitiveBackupExport();
    const serialized = JSON.stringify(backup);
    expect(backup.version).toBe("2.0");
    expect(backup.accounts).toHaveLength(1);
    expect(backup.accounts[0]?.email).toBe("export@163.com");
    expect(backup.messagesMetadata).toHaveLength(1);
    expect(serialized).not.toContain("SUPER-SECRET-AUTH-CODE-999");
    expect(serialized).not.toContain("encryptedSecret");
    expect(serialized).not.toContain("encryptedOauthTokens");
    expect(serialized).not.toContain("storageKey");
  });
});

import { eq } from "drizzle-orm";
function eqId(id: string) {
  return eq(messages.id, id);
}
