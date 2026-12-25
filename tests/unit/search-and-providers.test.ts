import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getDbContext } from "@/db";
import { accounts, messages } from "@/db/schema";
import {
  buildFtsMatchQuery,
  searchMessageIdsFts,
  tokenizeTextForFts,
  upsertMessageFts,
} from "@/db/search";
import { parseRawEmail } from "@/lib/mail/parser";
import {
  buildImapClientInfo,
  decodeImapModifiedUtf7,
  mapRemoteFolderToRole,
} from "@/lib/mail/providers";
import { encryptSecret } from "@/lib/security/crypto";
import { createIsolatedTestEnv, type IsolatedTestEnv } from "../helpers/test-env";

describe("Chinese FTS5 Search, Provider Mappings & Encoding", () => {
  let env: IsolatedTestEnv;

  beforeEach(() => {
    env = createIsolatedTestEnv("maildock-search-");
  });

  afterEach(() => {
    env.cleanup();
  });

  it("decodes modified UTF-7 and maps 163, QQ, and Gmail folders accurately", () => {
    expect(decodeImapModifiedUtf7("&XfJT0ZAB-")).toBe("已发送");
    expect(decodeImapModifiedUtf7("&XfJSIJZk-")).toBe("已删除");
    expect(decodeImapModifiedUtf7("&g0l6P3ux-")).toBe("草稿箱");
    expect(decodeImapModifiedUtf7("&V4NXPpCuTvY-")).toBe("垃圾邮件");
    expect(decodeImapModifiedUtf7("R&-D")).toBe("R&D");

    // NetEase 163
    expect(mapRemoteFolderToRole({ provider: "163", remotePath: "&XfJT0ZAB-" }).role).toBe("sent");
    expect(mapRemoteFolderToRole({ provider: "163", remotePath: "&XfJSIJZk-" }).role).toBe("trash");
    expect(mapRemoteFolderToRole({ provider: "163", remotePath: "&g0l6P3ux-" }).role).toBe("drafts");
    expect(mapRemoteFolderToRole({ provider: "163", remotePath: "&V4NXPpCuTvY-" }).role).toBe("junk");
    expect(buildImapClientInfo("163").name).toBe("Maildock");

    // QQ Mail
    expect(mapRemoteFolderToRole({ provider: "qq", remotePath: "Sent Messages" }).role).toBe("sent");
    expect(mapRemoteFolderToRole({ provider: "qq", remotePath: "Deleted Messages" }).role).toBe("trash");
    expect(mapRemoteFolderToRole({ provider: "qq", remotePath: "Drafts" }).role).toBe("drafts");
    expect(mapRemoteFolderToRole({ provider: "qq", remotePath: "Junk" }).role).toBe("junk");

    // Gmail
    expect(mapRemoteFolderToRole({ provider: "gmail", remotePath: "[Gmail]/Sent Mail" }).role).toBe("sent");
    expect(mapRemoteFolderToRole({ provider: "gmail", remotePath: "[Gmail]/Trash" }).role).toBe("trash");
    expect(mapRemoteFolderToRole({ provider: "gmail", remotePath: "[Gmail]/Drafts" }).role).toBe("drafts");
    expect(mapRemoteFolderToRole({ provider: "gmail", remotePath: "[Gmail]/Starred" }).role).toBe("starred");
    expect(mapRemoteFolderToRole({ provider: "gmail", remotePath: "[Gmail]/All Mail" }).role).toBe("all");
  });

  it("parses GBK and GB18030 Chinese MIME subjects, senders, and bodies cleanly", async () => {
    // "中文报销发票测试" in GB18030
    const gbkSubjBytes = Buffer.from([
      0xd6, 0xd0, 0xce, 0xc4, 0xb1, 0xa8, 0xcf, 0xfa, 0xb7, 0xa2, 0xc6, 0xb1, 0xb2, 0xe2, 0xca, 0xd4,
    ]);
    // "请查收季度财务报表" in GBK
    const gbkBodyBytes = Buffer.from([
      0xc7, 0xeb, 0xb2, 0xe9, 0xca, 0xd5, 0xbc, 0xbe, 0xb6, 0xc8, 0xb2, 0xc6, 0xce, 0xf1, 0xb1, 0xa8,
      0xb1, 0xed,
    ]);

    const raw = Buffer.from(
      [
        `From: =?GB18030?B?${gbkSubjBytes.toString("base64")}?= <finance@163.com>`,
        `To: <user@qq.com>`,
        `Subject: =?GBK?B?${gbkSubjBytes.toString("base64")}?=`,
        `Date: Thu, 25 Dec 2026 09:00:00 +0800`,
        `Message-ID: <gbk-1@163.com>`,
        `Content-Type: text/plain; charset=gb18030`,
        `Content-Transfer-Encoding: base64`,
        ``,
        gbkBodyBytes.toString("base64"),
      ].join("\r\n")
    );

    const parsed = await parseRawEmail(raw);
    expect(parsed.subject).toBe("中文报销发票测试");
    expect(parsed.fromName).toBe("中文报销发票测试");
    expect(parsed.fromAddress).toBe("finance@163.com");
    expect(parsed.textBody.trim()).toBe("请查收季度财务报表");
  });

  it("executes accurate Chinese cross-account FTS5 search without false positives or syntax errors", () => {
    const ctx = getDbContext();
    const now = Date.now();

    const acc1 = {
      id: crypto.randomUUID(),
      email: "user@163.com",
      displayName: "网易工作",
      provider: "163",
      imapHost: "imap.163.com",
      imapPort: 993,
      imapSecurity: "tls",
      smtpHost: "smtp.163.com",
      smtpPort: 465,
      smtpSecurity: "tls",
      username: "user@163.com",
      encryptedSecret: encryptSecret("s1", "account:1:secret"),
      enabled: true,
      syncStatus: "idle",
      lastSyncedAt: null,
      lastError: null,
      createdAt: now,
      updatedAt: now,
    };

    const acc2 = {
      ...acc1,
      id: crypto.randomUUID(),
      email: "user@qq.com",
      displayName: "QQ个人",
      provider: "qq",
      imapHost: "imap.qq.com",
      smtpHost: "smtp.qq.com",
      username: "user@qq.com",
      encryptedSecret: encryptSecret("s2", "account:2:secret"),
    };

    ctx.db.insert(accounts).values([acc1, acc2]).run();

    const msg1Id = crypto.randomUUID();
    const msg2Id = crypto.randomUUID();
    const msg3Id = crypto.randomUUID();
    const msgTrashId = crypto.randomUUID();

    ctx.db
      .insert(messages)
      .values([
        {
          id: msg1Id,
          accountId: acc1.id,
          folderRole: "inbox",
          remoteFolder: "INBOX",
          imapUid: 1,
          subject: "2026年Q4报销发票通知",
          fromName: "财务部",
          fromAddress: "finance@corp.com",
          textBody: "请于周五前提交电子发票PDF用于报销结算。",
          snippet: "请于周五前提交电子发票PDF",
          dateMs: now - 1000,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: msg2Id,
          accountId: acc2.id,
          folderRole: "inbox",
          remoteFolder: "INBOX",
          imapUid: 1,
          subject: "报销审批已通过",
          fromName: "张三",
          fromAddress: "zhangsan@qq.com",
          textBody: "你的差旅费报销单已经打款，请查收。",
          snippet: "你的差旅费报销单已经打款",
          dateMs: now - 500,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: msg3Id,
          accountId: acc2.id,
          folderRole: "inbox",
          remoteFolder: "INBOX",
          imapUid: 2,
          subject: "周末发现一张火车票",
          fromName: "李四",
          fromAddress: "lisi@qq.com",
          textBody: "这张票不是发票，只是车票。",
          snippet: "这张票不是发票",
          dateMs: now - 300,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: msgTrashId,
          accountId: acc1.id,
          folderRole: "trash",
          remoteFolder: "已删除",
          imapUid: 9,
          subject: "已删除的发票草稿",
          fromName: "财务部",
          fromAddress: "finance@corp.com",
          textBody: "报销发票测试",
          snippet: "报销发票测试",
          dateMs: now - 100,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    upsertMessageFts(ctx, {
      messageId: msg1Id,
      accountId: acc1.id,
      folderRole: "inbox",
      subject: "2026年Q4报销发票通知",
      sender: "财务部 finance@corp.com",
      recipients: "user@163.com",
      bodyText: "请于周五前提交电子发票PDF用于报销结算。",
      attachmentNames: "Q4发票清单.pdf",
    });
    upsertMessageFts(ctx, {
      messageId: msg2Id,
      accountId: acc2.id,
      folderRole: "inbox",
      subject: "报销审批已通过",
      sender: "张三 zhangsan@qq.com",
      recipients: "user@qq.com",
      bodyText: "你的差旅费报销单已经打款，请查收。",
      attachmentNames: "",
    });
    upsertMessageFts(ctx, {
      messageId: msg3Id,
      accountId: acc2.id,
      folderRole: "inbox",
      subject: "周末发现一张火车票",
      sender: "李四 lisi@qq.com",
      recipients: "user@qq.com",
      bodyText: "这张车票需要改签。",
      attachmentNames: "",
    });
    upsertMessageFts(ctx, {
      messageId: msgTrashId,
      accountId: acc1.id,
      folderRole: "trash",
      subject: "已删除的发票草稿",
      sender: "财务部 finance@corp.com",
      recipients: "user@163.com",
      bodyText: "报销发票测试",
      attachmentNames: "",
    });

    // Cross-account 2-char Chinese search ("报销") finds acc1 & acc2, excludes trash
    const crossRes = searchMessageIdsFts(ctx, { query: "报销" });
    expect(crossRes.total).toBe(2);
    expect(crossRes.hits.map((h) => h.id)).toContain(msg1Id);
    expect(crossRes.hits.map((h) => h.id)).toContain(msg2Id);

    // Exact Chinese phrase ("发票") matches msg1 only (not msg3 which has "发" and "票" separately)
    const fapiaoRes = searchMessageIdsFts(ctx, { query: "发票" });
    expect(fapiaoRes.total).toBe(1);
    expect(fapiaoRes.hits[0]?.id).toBe(msg1Id);

    // Mixed Chinese + English query + attachment name
    const mixedRes = searchMessageIdsFts(ctx, { query: "Q4 清单" });
    expect(mixedRes.total).toBe(1);
    expect(mixedRes.hits[0]?.id).toBe(msg1Id);

    // Single Chinese character query
    const singleCharRes = searchMessageIdsFts(ctx, { query: "票" });
    expect(singleCharRes.total).toBe(2); // msg1 ("发票") and msg3 ("火车票")

    // Single-account filter
    const acc2Only = searchMessageIdsFts(ctx, { query: "报销", accountId: acc2.id });
    expect(acc2Only.total).toBe(1);
    expect(acc2Only.hits[0]?.id).toBe(msg2Id);

    // Special FTS5 operators in user input must not throw syntax error
    expect(tokenizeTextForFts("报销").tokens).toBe("报销");
    expect(buildFtsMatchQuery('NEAR("报销") OR NOT : *')).not.toBeNull();
    expect(() => searchMessageIdsFts(ctx, { query: 'NEAR("报销") OR NOT : *' })).not.toThrow();
  });
});
