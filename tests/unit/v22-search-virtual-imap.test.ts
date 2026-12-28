import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ImapFlow } from "imapflow";
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getMessagesRoute } from "@/app/api/messages/route";
import {
  MAILDOCK_DRAG_MIME,
  MAX_DRAGGED_MESSAGE_IDS,
  parseDraggedMessageIds,
  resolveDraggedMessageIds,
  serializeDraggedMessageIds,
} from "@/components/MessageListPane";
import { getDbContext } from "@/db";
import { accounts, attachments, folders, messages } from "@/db/schema";
import { searchMessageIdsFts, upsertMessageFts } from "@/db/search";
import {
  extractSearchChips,
  parseStructuredSearchQuery,
  removeSearchChip,
} from "@/lib/client/search-query";
import { createAccount, validateNewAccountInput } from "@/lib/mail/account-service";
import {
  extractRemoteCustomFolders,
  reconcileExpungedFolderMessages,
  syncAccount,
} from "@/lib/mail/imap-sync";
import {
  saveLocalDraft,
  syncDraftToRemoteImap,
} from "@/lib/mail/message-service";
import {
  ACCOUNT_BADGE_THEMES,
  getPresetById,
  MAIL_PROVIDER_LIST,
  MAIL_PROVIDER_PRESETS,
} from "@/lib/presets";
import { getStoragePaths } from "@/lib/security/config-isolation";
import { encryptSecret } from "@/lib/security/crypto";
import type { RemoteFolderMeta } from "@/lib/v22-types";
import { createIsolatedTestEnv, type IsolatedTestEnv } from "../helpers/test-env";
import { MockImapServer } from "../mocks/mock-imap-server";

function makeRawEmail(opts: {
  from: string;
  to: string;
  subject: string;
  text: string;
  messageId: string;
  date?: string;
}): Buffer {
  return Buffer.from(
    [
      `From: ${opts.from}`,
      `To: ${opts.to}`,
      `Subject: =?UTF-8?B?${Buffer.from(opts.subject, "utf8").toString("base64")}?=`,
      `Message-ID: ${opts.messageId}`,
      `Date: ${opts.date ?? "Thu, 25 Dec 2026 10:00:00 +0800"}`,
      `MIME-Version: 1.0`,
      `Content-Type: text/plain; charset=utf-8`,
      `Content-Transfer-Encoding: base64`,
      ``,
      Buffer.from(opts.text, "utf8").toString("base64"),
      ``,
    ].join("\r\n")
  );
}

describe("1. Structured Search Query Parser & Chips (Zero-ReDoS)", () => {
  it("parses all operators, quoted phrases, case-insensitivity, and free text accurately", () => {
    const raw =
      'FROM:"GitHub Security" to:"Alice Smith" has:attachment is:unread is:starred after:2026-01-15 before:2026-02-28 in:"Work Projects" "quarterly report" 发票';
    const parsed = parseStructuredSearchQuery(raw);

    expect(parsed.from).toBe("GitHub Security");
    expect(parsed.to).toBe("Alice Smith");
    expect(parsed.hasAttachment).toBe(true);
    expect(parsed.isUnread).toBe(true);
    expect(parsed.isStarred).toBe(true);
    expect(parsed.after).toBe(Date.UTC(2026, 0, 15, 0, 0, 0, 0));
    expect(parsed.before).toBe(Date.UTC(2026, 1, 28, 0, 0, 0, 0) + 86_400_000 - 1);
    expect(parsed.inFolder).toBe("Work Projects");
    expect(parsed.text).toBe("quarterly report 发票");

    const chips = extractSearchChips(raw);
    expect(chips.map((c) => c.label)).toEqual([
      "from:GitHub Security",
      "to:Alice Smith",
      "has:attachment",
      "is:unread",
      "is:starred",
      "after:2026-01-15",
      "before:2026-02-28",
      "in:Work Projects",
    ]);

    // Removing a single chip preserves all other tokens cleanly
    const withoutFrom = removeSearchChip(raw, chips[0]!);
    expect(withoutFrom).not.toContain('FROM:"GitHub Security"');
    expect(parseStructuredSearchQuery(withoutFrom).from).toBeUndefined();
    expect(parseStructuredSearchQuery(withoutFrom).to).toBe("Alice Smith");
    expect(parseStructuredSearchQuery(withoutFrom).text).toBe("quarterly report 发票");
  });

  it("handles invalid dates safely without throwing and preserves non-operator colon tokens", () => {
    const parsedInvalid = parseStructuredSearchQuery(
      "after:2026-02-30 before:2026-13-01 after:not-a-date before:2026-1-5 https://github.com/org Re: 10:30 meeting"
    );
    expect(parsedInvalid.after).toBeUndefined();
    expect(parsedInvalid.before).toBeUndefined();
    expect(parsedInvalid.text).toBe("https://github.com/org Re: 10:30 meeting");
    expect(extractSearchChips("after:2026-02-30 before:bad-date")).toEqual([]);

    // Leap year date is accepted while non-leap Feb 29 is rejected
    expect(parseStructuredSearchQuery("after:2024-02-29").after).toBe(Date.UTC(2024, 1, 29));
    expect(parseStructuredSearchQuery("after:2026-02-29").after).toBeUndefined();

    // Unclosed quote & escaped quotes degrade gracefully
    const unclosed = parseStructuredSearchQuery('from:"GitHub \\"Alert\\" Security');
    expect(unclosed.from).toBe('GitHub "Alert" Security');
    expect(unclosed.text).toBe("");
  });

  it("executes strictly in linear time (< 10ms) on 10KB+ adversarial ReDoS-style input", () => {
    const adversarialInputs = [
      `from:${'"'.repeat(5000)}:${'a:'.repeat(3000)}`,
      `after:${"9".repeat(10_500)} before:${"2026-01-01:".repeat(1200)}`,
      `${'from:"a\\"b" '.repeat(900)}`,
      `${" ".repeat(5000)}${"in:foo ".repeat(1500)}`,
    ];

    for (const payload of adversarialInputs) {
      expect(payload.length).toBeGreaterThanOrEqual(10_000);
      const start = performance.now();
      const parsed = parseStructuredSearchQuery(payload);
      const chips = extractSearchChips(payload);
      const elapsedMs = performance.now() - start;

      expect(elapsedMs).toBeLessThan(10);
      expect(typeof parsed.text).toBe("string");
      expect(Array.isArray(chips)).toBe(true);
    }
  });
});

describe("2. GET /api/messages Structured Syntax, Explicit Params & SQL Injection Safety", () => {
  let env: IsolatedTestEnv;

  beforeEach(() => {
    env = createIsolatedTestEnv("maildock-v22-api-search-");
  });

  afterEach(() => {
    env.cleanup();
  });

  it("filters via structured q syntax, explicit to/from/date params, and resists SQL injection", async () => {
    const ctx = getDbContext();
    const now = Date.now();
    const accId = crypto.randomUUID();
    ctx.db
      .insert(accounts)
      .values({
        id: accId,
        email: "owner@example.com",
        displayName: "Owner",
        provider: "custom",
        imapHost: "imap.example.com",
        imapPort: 993,
        imapSecurity: "tls",
        smtpHost: "smtp.example.com",
        smtpPort: 465,
        smtpSecurity: "tls",
        username: "owner@example.com",
        encryptedSecret: encryptSecret("sec", `account:${accId}:secret`),
        enabled: true,
        syncStatus: "idle",
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const m1 = crypto.randomUUID();
    const m2 = crypto.randomUUID();
    const m3 = crypto.randomUUID();

    ctx.db
      .insert(messages)
      .values([
        {
          id: m1,
          accountId: accId,
          folderRole: "inbox",
          remoteFolder: "INBOX",
          imapUid: 1,
          subject: "Security alert invoice",
          fromName: "GitHub Security",
          fromAddress: "security@github.com",
          toJson: JSON.stringify([{ name: "Alice Dev", address: "alice@corp.com" }]),
          ccJson: "[]",
          snippet: "Please review attached invoice",
          textBody: "Please review attached invoice details",
          isRead: false,
          isStarred: true,
          isArchived: false,
          hasAttachments: true,
          dateMs: Date.UTC(2026, 2, 10, 12, 0, 0),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: m2,
          accountId: accId,
          folderRole: "sent",
          remoteFolder: "Sent",
          imapUid: 2,
          subject: "Project status update",
          fromName: "Owner",
          fromAddress: "owner@example.com",
          toJson: JSON.stringify([{ name: "Bob Ops", address: "bob@partner.io" }]),
          ccJson: "[]",
          snippet: "Quarterly status update",
          textBody: "Quarterly status update for Bob",
          isRead: true,
          isStarred: false,
          isArchived: false,
          hasAttachments: false,
          dateMs: Date.UTC(2026, 4, 15, 8, 0, 0),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: m3,
          accountId: accId,
          folderRole: "inbox",
          remoteFolder: "INBOX",
          imapUid: 3,
          subject: "Custom folder note",
          fromName: "Carol",
          fromAddress: "carol@example.com",
          toJson: JSON.stringify([{ name: "Owner", address: "owner@example.com" }]),
          ccJson: "[]",
          snippet: "VIP customer note",
          textBody: "VIP customer note body",
          customFolder: "VIP Clients",
          isRead: true,
          isStarred: false,
          isArchived: false,
          hasAttachments: false,
          dateMs: Date.UTC(2026, 6, 1, 9, 0, 0),
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    upsertMessageFts(ctx, {
      messageId: m1,
      accountId: accId,
      folderRole: "inbox",
      subject: "Security alert invoice",
      sender: "GitHub Security security@github.com",
      recipients: "Alice Dev alice@corp.com",
      bodyText: "Please review attached invoice details",
      attachmentNames: "invoice.pdf",
    });
    upsertMessageFts(ctx, {
      messageId: m2,
      accountId: accId,
      folderRole: "sent",
      subject: "Project status update",
      sender: "Owner owner@example.com",
      recipients: "Bob Ops bob@partner.io",
      bodyText: "Quarterly status update for Bob",
      attachmentNames: "",
    });
    upsertMessageFts(ctx, {
      messageId: m3,
      accountId: accId,
      folderRole: "inbox",
      subject: "Custom folder note",
      sender: "Carol carol@example.com",
      recipients: "Owner owner@example.com",
      bodyText: "VIP customer note body",
      attachmentNames: "",
    });

    const reqHeaders = { headers: { host: "127.0.0.1:3000" } };

    // 1. Structured query combining quoted from, to, has:attachment, is:unread, is:starred, dates + free text
    const q1 = encodeURIComponent(
      'from:"GitHub Security" to:alice@corp.com has:attachment is:unread is:starred after:2026-03-01 before:2026-03-31 invoice'
    );
    const res1 = await getMessagesRoute(
      new NextRequest(`http://127.0.0.1:3000/api/messages?q=${q1}`, reqHeaders)
    );
    expect(res1.status).toBe(200);
    const body1 = (await res1.json()) as { total: number; messages: Array<{ id: string }> };
    expect(body1.total).toBe(1);
    expect(body1.messages[0]?.id).toBe(m1);

    // 2. Structured in:sent operator overrides active folder=inbox
    const q2 = encodeURIComponent("in:sent to:bob@partner.io");
    const res2 = await getMessagesRoute(
      new NextRequest(`http://127.0.0.1:3000/api/messages?folder=inbox&q=${q2}`, reqHeaders)
    );
    expect(res2.status).toBe(200);
    const body2 = (await res2.json()) as { total: number; messages: Array<{ id: string }> };
    expect(body2.total).toBe(1);
    expect(body2.messages[0]?.id).toBe(m2);

    // 3. Structured in:"VIP Clients" maps to customFolder
    const q3 = encodeURIComponent('in:"VIP Clients"');
    const res3 = await getMessagesRoute(
      new NextRequest(`http://127.0.0.1:3000/api/messages?folder=inbox&q=${q3}`, reqHeaders)
    );
    expect(res3.status).toBe(200);
    const body3 = (await res3.json()) as { total: number; messages: Array<{ id: string }> };
    expect(body3.total).toBe(1);
    expect(body3.messages[0]?.id).toBe(m3);

    // 4. Explicit `to` param works in both flat and thread mode without false positives on JSON keys
    const res4 = await getMessagesRoute(
      new NextRequest(
        "http://127.0.0.1:3000/api/messages?folder=all&to=bob@partner.io&groupBy=thread",
        reqHeaders
      )
    );
    expect(res4.status).toBe(200);
    const body4 = (await res4.json()) as { total: number; messages: Array<{ id: string }> };
    expect(body4.total).toBe(1);
    expect(body4.messages[0]?.id).toBe(m2);

    // Searching for JSON structural key "address" must NOT falsely match m1/m2/m3
    const resKeyCheck = await getMessagesRoute(
      new NextRequest("http://127.0.0.1:3000/api/messages?folder=all&to=address", reqHeaders)
    );
    expect(resKeyCheck.status).toBe(200);
    const bodyKeyCheck = (await resKeyCheck.json()) as { total: number };
    expect(bodyKeyCheck.total).toBe(0);

    // 5. SQL injection attempt via structured `q` and explicit `to`/`from` stays strictly parameterized
    const sqli = encodeURIComponent("from:' OR 1=1 -- to:' UNION SELECT * FROM accounts --");
    const resSqli = await getMessagesRoute(
      new NextRequest(`http://127.0.0.1:3000/api/messages?q=${sqli}`, reqHeaders)
    );
    expect(resSqli.status).toBe(200);
    const bodySqli = (await resSqli.json()) as { total: number };
    expect(bodySqli.total).toBe(0);

    // Ensure messages table is intact
    expect(ctx.db.select().from(messages).all()).toHaveLength(3);
  });
});

describe("3. IMAP Expunge Reconciliation, Remote Custom Folders & Best-Effort Draft Sync", () => {
  let env: IsolatedTestEnv;
  const savedDemo = process.env.MAILDOCK_DEMO;

  beforeEach(() => {
    delete process.env.MAILDOCK_DEMO;
    env = createIsolatedTestEnv("maildock-v22-imap-");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (savedDemo === undefined) {
      delete process.env.MAILDOCK_DEMO;
    } else {
      process.env.MAILDOCK_DEMO = savedDemo;
    }
    env.cleanup();
  });

  it("reconcileExpungedFolderMessages deletes only expunged remote UIDs + FTS5 + re-fetchable cache while 100% protecting imapUid IS NULL and local sent attachments", () => {
    const ctx = getDbContext();
    const { attachmentsDir } = getStoragePaths();
    fs.mkdirSync(attachmentsDir, { recursive: true, mode: 0o700 });

    const now = Date.now();
    const accId = crypto.randomUUID();
    ctx.db
      .insert(accounts)
      .values({
        id: accId,
        email: "reconcile@example.com",
        displayName: "Reconcile User",
        provider: "custom",
        imapHost: "imap.example.com",
        imapPort: 993,
        imapSecurity: "tls",
        smtpHost: "smtp.example.com",
        smtpPort: 465,
        smtpSecurity: "tls",
        username: "reconcile@example.com",
        encryptedSecret: encryptSecret("sec", `account:${accId}:secret`),
        enabled: true,
        syncStatus: "idle",
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // Cached files on disk
    const zombieAttKey = "zombie-cache.bin";
    const localDraftAttKey = "local-draft.bin";
    const localPendingSentAttKey = "local-sent-pending.bin";
    const remoteSentAttKey = "remote-sent-protected.bin";
    const survivingAttKey = "surviving-inbox.bin";

    for (const key of [
      zombieAttKey,
      localDraftAttKey,
      localPendingSentAttKey,
      remoteSentAttKey,
      survivingAttKey,
    ]) {
      fs.writeFileSync(path.join(attachmentsDir, key), Buffer.from(`data:${key}`));
    }

    const idSurviving = "msg-surviving-uid-10";
    const idZombieInbox = "msg-zombie-uid-11";
    const idOutsideRange = "msg-outside-uid-5";
    const idLocalNullInInbox = "msg-local-null-demo";
    const idLocalPendingSent = "msg-local-pending-sent";
    const idExpungedRemoteSent = "msg-remote-sent-uid-20";

    ctx.db
      .insert(messages)
      .values([
        {
          id: idSurviving,
          accountId: accId,
          folderRole: "inbox",
          remoteFolder: "INBOX",
          imapUid: 10,
          subject: "Surviving Alpha",
          fromAddress: "a@example.com",
          textBody: "Surviving keyword alpha",
          dateMs: now - 5000,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: idZombieInbox,
          accountId: accId,
          folderRole: "inbox",
          remoteFolder: "INBOX",
          imapUid: 11,
          subject: "Expunged Zombie Beta",
          fromAddress: "b@example.com",
          textBody: "Zombie keyword beta",
          hasAttachments: true,
          dateMs: now - 4000,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: idOutsideRange,
          accountId: accId,
          folderRole: "inbox",
          remoteFolder: "INBOX",
          imapUid: 5,
          subject: "Older Outside Range",
          fromAddress: "old@example.com",
          textBody: "Outside range preserved",
          dateMs: now - 9000,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: idLocalNullInInbox,
          accountId: accId,
          folderRole: "inbox",
          remoteFolder: "INBOX",
          imapUid: null,
          subject: "Local Demo Record Null UID",
          fromAddress: "demo@example.com",
          textBody: "Local null uid preserved",
          hasAttachments: true,
          dateMs: now - 3000,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: idLocalPendingSent,
          accountId: accId,
          folderRole: "sent",
          remoteFolder: "Sent",
          imapUid: null,
          subject: "Local Pending Sent",
          fromAddress: "reconcile@example.com",
          textBody: "Pending sent body",
          hasAttachments: true,
          dateMs: now - 2000,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: idExpungedRemoteSent,
          accountId: accId,
          folderRole: "sent",
          remoteFolder: "Sent",
          imapUid: 20,
          subject: "Remote Sent Expunged",
          fromAddress: "reconcile@example.com",
          textBody: "Remote sent body",
          hasAttachments: true,
          dateMs: now - 1000,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    ctx.db
      .insert(attachments)
      .values([
        {
          id: "att-surv",
          messageId: idSurviving,
          accountId: accId,
          filename: "keep.pdf",
          mimeType: "application/pdf",
          size: 16,
          storageKey: survivingAttKey,
          createdAt: now,
        },
        {
          id: "att-zombie",
          messageId: idZombieInbox,
          accountId: accId,
          filename: "zombie.pdf",
          mimeType: "application/pdf",
          size: 16,
          storageKey: zombieAttKey,
          createdAt: now,
        },
        {
          id: "att-null",
          messageId: idLocalNullInInbox,
          accountId: accId,
          filename: "draft.txt",
          mimeType: "text/plain",
          size: 16,
          storageKey: localDraftAttKey,
          createdAt: now,
        },
        {
          id: "att-pending-sent",
          messageId: idLocalPendingSent,
          accountId: accId,
          filename: "sent-local.pdf",
          mimeType: "application/pdf",
          size: 16,
          storageKey: localPendingSentAttKey,
          createdAt: now,
        },
        {
          id: "att-remote-sent",
          messageId: idExpungedRemoteSent,
          accountId: accId,
          filename: "sent-remote.pdf",
          mimeType: "application/pdf",
          size: 16,
          storageKey: remoteSentAttKey,
          createdAt: now,
        },
      ])
      .run();

    for (const [id, role, subj, body] of [
      [idSurviving, "inbox", "Surviving Alpha", "Surviving keyword alpha"],
      [idZombieInbox, "inbox", "Expunged Zombie Beta", "Zombie keyword beta"],
      [idLocalNullInInbox, "inbox", "Local Demo Record Null UID", "Local null uid preserved"],
      [idLocalPendingSent, "sent", "Local Pending Sent", "Pending sent body"],
    ] as const) {
      upsertMessageFts(ctx, {
        messageId: id,
        accountId: accId,
        folderRole: role,
        subject: subj,
        sender: "sender@example.com",
        recipients: "reconcile@example.com",
        bodyText: body,
        attachmentNames: "",
      });
    }

    // Reconcile INBOX over synced range 10..12 where only UID 10 still exists remotely
    const inboxRes = reconcileExpungedFolderMessages(ctx, {
      accountId: accId,
      remoteFolder: "INBOX",
      remoteExistingUids: new Set([10]),
      minSyncedUid: 10,
      maxSyncedUid: 12,
    });

    expect(inboxRes.removedCount).toBe(1);
    expect(inboxRes.removedMessageIds).toEqual([idZombieInbox]);
    expect(inboxRes.removedAttachmentFiles).toBe(1);

    // Zombie removed from DB, FTS5, and disk cache
    expect(ctx.db.select().from(messages).where(eq(messages.id, idZombieInbox)).get()).toBeUndefined();
    expect(searchMessageIdsFts(ctx, { query: "Zombie" }).total).toBe(0);
    expect(fs.existsSync(path.join(attachmentsDir, zombieAttKey))).toBe(false);

    // Surviving UID, outside-range UID, and imapUid IS NULL record + FTS5 + files are 100% preserved
    expect(ctx.db.select().from(messages).where(eq(messages.id, idSurviving)).get()).toBeDefined();
    expect(ctx.db.select().from(messages).where(eq(messages.id, idOutsideRange)).get()).toBeDefined();
    expect(
      ctx.db.select().from(messages).where(eq(messages.id, idLocalNullInInbox)).get()
    ).toBeDefined();
    expect(searchMessageIdsFts(ctx, { query: "Surviving" }).total).toBe(1);
    expect(searchMessageIdsFts(ctx, { query: "Local null uid" }).total).toBe(1);
    expect(fs.existsSync(path.join(attachmentsDir, survivingAttKey))).toBe(true);
    expect(fs.existsSync(path.join(attachmentsDir, localDraftAttKey))).toBe(true);

    // Reconcile Sent where UID 20 was expunged remotely: local pending sent (imapUid NULL) AND sent attachment files stay protected
    const sentRes = reconcileExpungedFolderMessages(ctx, {
      accountId: accId,
      remoteFolder: "Sent",
      remoteExistingUids: new Set([]),
      minSyncedUid: 1,
      maxSyncedUid: 30,
    });
    expect(sentRes.removedCount).toBe(1);
    expect(sentRes.removedMessageIds).toEqual([idExpungedRemoteSent]);
    expect(sentRes.removedAttachmentFiles).toBe(0);
    expect(
      ctx.db.select().from(messages).where(eq(messages.id, idLocalPendingSent)).get()
    ).toBeDefined();
    expect(fs.existsSync(path.join(attachmentsDir, localPendingSentAttKey))).toBe(true);
    expect(fs.existsSync(path.join(attachmentsDir, remoteSentAttKey))).toBe(true);
  });

  it("discovers non-system remote IMAP folders into accounts.remote_folders_json and reconciles expunged UIDs during syncAccount", async () => {
    const server = new MockImapServer({
      cert: env.tlsCert,
      key: env.tlsKey,
      expectedUser: "syncuser@example.com",
      expectedPass: "sync-pass-1234",
    });
    server.addMailbox("Sent", ["\\Sent", "\\HasNoChildren"]);
    server.addMailbox("Drafts", ["\\Drafts", "\\HasNoChildren"]);
    server.addMailbox("[Gmail]", ["\\Noselect", "\\HasChildren"]);
    server.addMailbox("Work/Projects", ["\\HasNoChildren"]);
    server.addMailbox("Clients", ["\\HasNoChildren"]);

    const uid1 = server.appendMessage(
      "INBOX",
      makeRawEmail({
        from: "Alice <alice@example.com>",
        to: "syncuser@example.com",
        subject: "Keep Me",
        text: "Still on server",
        messageId: "<keep-1@example.com>",
      })
    );
    const uid2 = server.appendMessage(
      "INBOX",
      makeRawEmail({
        from: "Bob <bob@example.com>",
        to: "syncuser@example.com",
        subject: "Will Be Expunged",
        text: "Vanishes on next sync",
        messageId: "<vanish-2@example.com>",
      })
    );

    const port = await server.start();
    try {
      const account = createAccount(
        {
          provider: "custom",
          email: "syncuser@example.com",
          secret: "sync-pass-1234",
          imapHost: "127.0.0.1",
          imapPort: port,
          imapSecurity: "tls",
          smtpHost: "127.0.0.1",
          smtpPort: 465,
          smtpSecurity: "tls",
        },
        { allowLoopbackMock: true }
      );

      // 1. Initial sync discovers custom remote folders and fetches UID 1 & UID 2
      const firstSync = await syncAccount(account.id, {
        allowLoopbackMock: true,
        tlsExtraCa: env.tlsCert,
        syncWindowDays: 0,
      });
      expect(firstSync.syncedMessages).toBe(2);

      const ctx = getDbContext();
      const accRow = ctx.db.select().from(accounts).where(eq(accounts.id, account.id)).get()!;
      const discovered = JSON.parse(accRow.remoteFoldersJson) as RemoteFolderMeta[];
      expect(discovered).toEqual([
        { path: "Clients", name: "Clients", role: null, delimiter: "/" },
        { path: "Work/Projects", name: "Projects", role: null, delimiter: "/" },
      ]);

      // Add a local-only (imapUid NULL) message in INBOX to confirm it survives expunge reconciliation
      const localNullId = crypto.randomUUID();
      ctx.db
        .insert(messages)
        .values({
          id: localNullId,
          accountId: account.id,
          folderRole: "inbox",
          remoteFolder: "INBOX",
          imapUid: null,
          subject: "Local Untouched",
          fromAddress: "local@example.com",
          textBody: "Must survive",
          dateMs: Date.now(),
          createdAt: Date.now(),
          updatedAt: Date.now(),
        })
        .run();

      // 2. Simulate remote expunge of UID 2 directly on the mock server
      const inboxMb = server.mailboxes.get("INBOX")!;
      inboxMb.messages = inboxMb.messages.filter((m) => m.uid !== uid2);
      expect(inboxMb.messages.map((m) => m.uid)).toEqual([uid1]);

      // 3. Second sync reconciles expunged UID 2 while preserving UID 1 & localNullId
      const secondSync = await syncAccount(account.id, {
        allowLoopbackMock: true,
        tlsExtraCa: env.tlsCert,
        syncWindowDays: 0,
      });
      const inboxReport = secondSync.folders.find((f) => f.role === "inbox");
      expect(inboxReport?.expungedCount).toBe(1);

      const remaining = ctx.db
        .select({ id: messages.id, imapUid: messages.imapUid })
        .from(messages)
        .where(eq(messages.accountId, account.id))
        .all();
      expect(remaining.map((r) => r.imapUid).sort()).toEqual([uid1, null]);
      expect(searchMessageIdsFts(ctx, { query: "Vanishes" }).total).toBe(0);
      expect(searchMessageIdsFts(ctx, { query: "Still on server" }).total).toBe(1);
    } finally {
      await server.stop();
    }
  });

  it("extractRemoteCustomFolders ignores system roles and \\Noselect containers", () => {
    const out = extractRemoteCustomFolders("gmail", [
      { path: "INBOX", delimiter: "/" },
      { path: "[Gmail]", delimiter: "/", flags: new Set(["\\Noselect"]) },
      { path: "[Gmail]/Sent Mail", delimiter: "/", specialUse: "\\Sent" },
      { path: "Finance/2026", delimiter: "/" },
      { path: "Newsletters", delimiter: "/" },
    ]);
    expect(out).toEqual([
      { path: "Finance/2026", name: "2026", role: null, delimiter: "/" },
      { path: "Newsletters", name: "Newsletters", role: null, delimiter: "/" },
    ]);
  });

  it("syncDraftToRemoteImap appends/replaces/deletes drafts best-effort, never blocks when offline, and skips Demo mode", async () => {
    const account = createAccount(
      {
        provider: "custom",
        email: "drafts@example.com",
        secret: "draft-secret-1234",
        imapHost: "127.0.0.1",
        imapPort: 993,
        imapSecurity: "tls",
        smtpHost: "127.0.0.1",
        smtpPort: 465,
        smtpSecurity: "tls",
      },
      { allowLoopbackMock: true }
    );

    const saved = saveLocalDraft({
      accountId: account.id,
      to: ["colleague@example.com"],
      subject: "Draft Proposal",
      textBody: "Hello world draft body",
    });

    const appendCalls: Array<{ path: string; flags: string[]; content: Buffer }> = [];
    const deleteCalls: Array<{ uid: number }> = [];
    const opOrder: string[] = [];
    let nextUid = 501;

    const mockFactory = async () =>
      ({
        capabilities: new Set<string>(),
        connect: async () => undefined,
        list: async () => [{ path: "Drafts", specialUse: "\\Drafts", delimiter: "/" }],
        getMailboxLock: async () => ({ release: () => undefined }),
        append: async (destPath: string, content: Buffer, flags: string[]) => {
          opOrder.push("append");
          appendCalls.push({ path: destPath, flags, content });
          return { uid: nextUid++ };
        },
        messageDelete: async (uid: number) => {
          opOrder.push(`delete:${uid}`);
          deleteCalls.push({ uid });
          return true;
        },
        logout: async () => undefined,
        close: () => undefined,
      }) as unknown as ImapFlow;

    // 1. First save appends to Drafts and persists imapUid
    const res1 = await syncDraftToRemoteImap(saved.id, { createImapClient: mockFactory });
    expect(res1.ok).toBe(true);
    expect(res1.synced).toBe(true);
    expect(res1.remoteFolder).toBe("Drafts");
    expect(res1.imapUid).toBe(501);
    expect(appendCalls).toHaveLength(1);
    expect(appendCalls[0]?.flags).toContain("\\Draft");

    const ctx = getDbContext();
    const rowAfterSave = ctx.db.select().from(messages).where(eq(messages.id, saved.id)).get()!;
    expect(rowAfterSave.imapUid).toBe(501);
    expect(rowAfterSave.remoteFolder).toBe("Drafts");

    // 2. Second save MUST append new draft FIRST, then delete old remote UID (501 -> 502)
    opOrder.length = 0;
    const res2 = await syncDraftToRemoteImap(saved.id, { createImapClient: mockFactory });
    expect(res2.ok).toBe(true);
    expect(res2.imapUid).toBe(502);
    expect(opOrder).toEqual(["append", "delete:501"]);
    expect(deleteCalls).toEqual([{ uid: 501 }]);

    // 2b. If APPEND fails (quota / rejection), old remote draft UID 502 MUST NOT be deleted
    //     and local draft must keep imapUid = 502 intact.
    const failedAppendDeletes: number[] = [];
    const failingAppendFactory = async () =>
      ({
        capabilities: new Set<string>(),
        connect: async () => undefined,
        list: async () => [{ path: "Drafts", specialUse: "\\Drafts", delimiter: "/" }],
        getMailboxLock: async () => ({ release: () => undefined }),
        append: async () => {
          throw new Error("OVERQUOTA mailbox quota exceeded");
        },
        messageDelete: async (uid: number) => {
          failedAppendDeletes.push(uid);
          return true;
        },
        logout: async () => undefined,
        close: () => undefined,
      }) as unknown as ImapFlow;

    const resFailedAppend = await syncDraftToRemoteImap(saved.id, {
      createImapClient: failingAppendFactory,
    });
    expect(resFailedAppend.ok).toBe(false);
    expect(resFailedAppend.synced).toBe(false);
    expect(failedAppendDeletes).toEqual([]);
    const rowAfterFailedAppend = ctx.db
      .select()
      .from(messages)
      .where(eq(messages.id, saved.id))
      .get()!;
    expect(rowAfterFailedAppend.imapUid).toBe(502);
    expect(rowAfterFailedAppend.remoteFolder).toBe("Drafts");

    // 3. Offline / connection failure never throws and leaves local draft intact
    const failingFactory = async () => {
      const err = Object.assign(new Error("connect ETIMEDOUT secret-token-xyz"), {
        code: "ETIMEDOUT",
      });
      throw err;
    };
    const resOffline = await syncDraftToRemoteImap(saved.id, { createImapClient: failingFactory });
    expect(resOffline.ok).toBe(false);
    expect(resOffline.synced).toBe(false);
    expect(resOffline.error).toBeTruthy();
    expect(ctx.db.select().from(messages).where(eq(messages.id, saved.id)).get()).toBeDefined();

    // 4. Delete action removes remote draft UID
    const resDelete = await syncDraftToRemoteImap(saved.id, {
      action: "delete",
      createImapClient: mockFactory,
    });
    expect(resDelete.ok).toBe(true);
    expect(resDelete.synced).toBe(true);
    expect(deleteCalls).toContainEqual({ uid: 502 });

    // 5. Demo mode skips completely without invoking client factory
    process.env.MAILDOCK_DEMO = "1";
    let factoryInvoked = false;
    const demoRes = await syncDraftToRemoteImap(saved.id, {
      createImapClient: async () => {
        factoryInvoked = true;
        return mockFactory();
      },
    });
    expect(demoRes.ok).toBe(true);
    expect(demoRes.synced).toBe(false);
    expect(demoRes.skippedReason).toBe("demo_mode");
    expect(factoryInvoked).toBe(false);
  });

  it("never expunges local messages when mailbox.exists is missing or > 0 and SEARCH returns empty, false, throws, or hits MESSAGELIMIT", async () => {
    const account = createAccount(
      {
        provider: "custom",
        email: "guard-expunge@example.com",
        secret: "guard-secret-1234",
        imapHost: "127.0.0.1",
        imapPort: 993,
        imapSecurity: "tls",
        smtpHost: "127.0.0.1",
        smtpPort: 465,
        smtpSecurity: "tls",
      },
      { allowLoopbackMock: true }
    );

    const ctx = getDbContext();
    const now = Date.now();
    ctx.db
      .insert(folders)
      .values({
        id: crypto.randomUUID(),
        accountId: account.id,
        remotePath: "INBOX",
        rawPath: "INBOX",
        role: "inbox",
        specialUse: null,
        delimiter: "/",
        uidValidity: 777,
        lastUid: 12,
        totalMessages: 3,
        unreadMessages: 3,
        lastSyncedAt: now - 10_000,
      })
      .run();

    for (const uid of [10, 11, 12]) {
      ctx.db
        .insert(messages)
        .values({
          id: `guard-msg-${uid}`,
          accountId: account.id,
          folderRole: "inbox",
          remoteFolder: "INBOX",
          imapUid: uid,
          subject: `Protected Mail ${uid}`,
          fromAddress: "sender@example.com",
          textBody: `Body ${uid}`,
          dateMs: now - uid * 1000,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }

    type Scenario = {
      name: string;
      exists: number | undefined;
      onReconcileSearch: (opts?: Record<string, unknown>) => Promise<number[] | false>;
    };

    let sawStrictFlag = false;
    const scenarios: Scenario[] = [
      {
        name: "missing mailbox.exists",
        exists: undefined,
        onReconcileSearch: async () => [],
      },
      {
        name: "mailbox.exists > 0 with empty SEARCH []",
        exists: 3,
        onReconcileSearch: async (opts) => {
          if (opts?.strict === true) sawStrictFlag = true;
          return [];
        },
      },
      {
        name: "mailbox.exists > 0 with RFC 9738 MESSAGELIMIT truncation",
        exists: 3,
        onReconcileSearch: async (opts) => {
          if (opts?.strict === true) sawStrictFlag = true;
          const cb = opts?.onMessageLimit as ((notice: unknown) => void) | undefined;
          cb?.({ limit: 1 });
          return [10];
        },
      },
      {
        name: "mailbox.exists > 0 with SEARCH returning false",
        exists: 3,
        onReconcileSearch: async () => false,
      },
      {
        name: "mailbox.exists > 0 with SEARCH throwing InvalidSearchResponse",
        exists: 3,
        onReconcileSearch: async () => {
          throw Object.assign(new Error("Invalid search response"), {
            code: "InvalidSearchResponse",
          });
        },
      },
    ];

    for (const scenario of scenarios) {
      const mockClientFactory = async () =>
        ({
          capabilities: new Set<string>(),
          mailbox: {
            uidValidity: 777,
            ...(scenario.exists !== undefined ? { exists: scenario.exists } : {}),
          },
          connect: async () => undefined,
          list: async () => [{ path: "INBOX", delimiter: "/" }],
          getMailboxLock: async () => ({ release: () => undefined }),
          search: async (criteria: { uid?: string }, opts?: Record<string, unknown>) => {
            if (criteria.uid === "10:12") {
              return scenario.onReconcileSearch(opts);
            }
            // Incremental search for UIDs > 12 returns no new messages
            return [];
          },
          fetch: async function* () {
            // No flag updates needed
          },
          logout: async () => undefined,
          close: () => undefined,
        }) as unknown as ImapFlow;

      const report = await syncAccount(account.id, {
        allowLoopbackMock: true,
        foldersToSyncRoles: ["inbox"],
        createImapClient: mockClientFactory,
      });

      const inboxReport = report.folders.find((f) => f.role === "inbox");
      expect(inboxReport?.expungedCount, scenario.name).toBe(0);

      const remaining = ctx.db
        .select({ id: messages.id })
        .from(messages)
        .where(eq(messages.accountId, account.id))
        .all();
      expect(remaining, scenario.name).toHaveLength(3);
    }

    expect(sawStrictFlag).toBe(true);
  });
});

describe("4. 6 New Overseas Email Presets (Hosts, Ports, TLS & WCAG Badge Legality)", () => {
  it("exposes Fastmail, Proton Mail Bridge, Yahoo, Zoho, Migadu, and GMX with accurate hosts/ports/TLS", () => {
    const expected = [
      {
        id: "fastmail",
        imapHost: "imap.fastmail.com",
        imapPort: 993,
        imapSecurity: "tls",
        smtpHost: "smtp.fastmail.com",
        smtpPort: 465,
        smtpSecurity: "tls",
      },
      {
        id: "proton_bridge",
        imapHost: "127.0.0.1",
        imapPort: 1143,
        imapSecurity: "starttls",
        smtpHost: "127.0.0.1",
        smtpPort: 1025,
        smtpSecurity: "starttls",
      },
      {
        id: "yahoo",
        imapHost: "imap.mail.yahoo.com",
        imapPort: 993,
        imapSecurity: "tls",
        smtpHost: "smtp.mail.yahoo.com",
        smtpPort: 465,
        smtpSecurity: "tls",
      },
      {
        id: "zoho",
        imapHost: "imappro.zoho.com",
        imapPort: 993,
        imapSecurity: "tls",
        smtpHost: "smtppro.zoho.com",
        smtpPort: 465,
        smtpSecurity: "tls",
      },
      {
        id: "migadu",
        imapHost: "imap.migadu.com",
        imapPort: 993,
        imapSecurity: "tls",
        smtpHost: "smtp.migadu.com",
        smtpPort: 465,
        smtpSecurity: "tls",
      },
      {
        id: "gmx",
        imapHost: "imap.gmx.com",
        imapPort: 993,
        imapSecurity: "tls",
        smtpHost: "mail.gmx.com",
        smtpPort: 587,
        smtpSecurity: "starttls",
      },
    ] as const;

    for (const spec of expected) {
      const preset = getPresetById(spec.id);
      expect(preset.id).toBe(spec.id);
      expect(preset.imapHost).toBe(spec.imapHost);
      expect(preset.imapPort).toBe(spec.imapPort);
      expect(preset.imapSecurity).toBe(spec.imapSecurity);
      expect(preset.smtpHost).toBe(spec.smtpHost);
      expect(preset.smtpPort).toBe(spec.smtpPort);
      expect(preset.smtpSecurity).toBe(spec.smtpSecurity);
      expect(preset.authGuide.length).toBeGreaterThan(20);
      expect(preset.authSteps).toHaveLength(3);
      expect(preset.defaultColorKey in ACCOUNT_BADGE_THEMES).toBe(true);
      expect(preset.badgeColor).toBe(ACCOUNT_BADGE_THEMES[preset.defaultColorKey].lightText);
    }

    // Proton Mail Bridge clearly guides users on MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS=127.0.0.1
    const proton = MAIL_PROVIDER_PRESETS.proton_bridge;
    expect(proton.description).toContain("MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS=127.0.0.1");
    expect(proton.authGuide).toContain("MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS=127.0.0.1");
    expect(proton.authSteps.join(" ")).toContain("MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS=127.0.0.1");

    // All presets remain valid and custom stays last
    expect(MAIL_PROVIDER_LIST.length).toBe(14);
    expect(MAIL_PROVIDER_LIST[MAIL_PROVIDER_LIST.length - 1]?.id).toBe("custom");
    for (const p of MAIL_PROVIDER_LIST) {
      expect(p.imapPort).toBeGreaterThanOrEqual(1);
      expect(p.imapPort).toBeLessThanOrEqual(65535);
      expect(p.smtpPort).toBeGreaterThanOrEqual(1);
      expect(p.smtpPort).toBeLessThanOrEqual(65535);
      expect(p.defaultColorKey in ACCOUNT_BADGE_THEMES).toBe(true);
    }
  });

  it("validates all 6 new overseas presets through account-service validateNewAccountInput without HTTP 400 Zod rejection", () => {
    const env = createIsolatedTestEnv("maildock-v22-presets-schema-");
    const savedAllowedPrivate = process.env.MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS;
    try {
      process.env.MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS = "127.0.0.1";

      const cases = [
        {
          provider: "fastmail" as const,
          email: "user@fastmail.com",
          expectedImap: "imap.fastmail.com",
          expectedSmtp: "smtp.fastmail.com",
        },
        {
          provider: "proton_bridge" as const,
          email: "user@proton.me",
          expectedImap: "127.0.0.1",
          expectedSmtp: "127.0.0.1",
        },
        {
          provider: "yahoo" as const,
          email: "user@yahoo.com",
          expectedImap: "imap.mail.yahoo.com",
          expectedSmtp: "smtp.mail.yahoo.com",
        },
        {
          provider: "zoho" as const,
          email: "user@zohomail.com",
          expectedImap: "imappro.zoho.com",
          expectedSmtp: "smtppro.zoho.com",
        },
        {
          provider: "migadu" as const,
          email: "user@example.org",
          expectedImap: "imap.migadu.com",
          expectedSmtp: "smtp.migadu.com",
        },
        {
          provider: "gmx" as const,
          email: "user@gmx.com",
          expectedImap: "imap.gmx.com",
          expectedSmtp: "mail.gmx.com",
        },
      ];

      for (const c of cases) {
        const validated = validateNewAccountInput({
          provider: c.provider,
          email: c.email,
          secret: "app-password-1234",
        });
        expect(validated.resolved.provider).toBe(c.provider);
        expect(validated.resolved.imapHost).toBe(c.expectedImap);
        expect(validated.resolved.smtpHost).toBe(c.expectedSmtp);
      }
    } finally {
      if (savedAllowedPrivate === undefined) {
        delete process.env.MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS;
      } else {
        process.env.MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS = savedAllowedPrivate;
      }
      env.cleanup();
    }
  });
});

describe("5. Drag-and-Drop Payload Security Boundaries & Virtualizer Contract", () => {
  it("resolves single vs batch dragged IDs and safely serializes/parses payloads with strict bounds", () => {
    expect(MAILDOCK_DRAG_MIME).toBe("application/x-maildock-message-ids");

    const checked = new Set(["msg-1", "msg-2", "msg-3"]);
    // Dragging an unchecked row carries only that row
    expect(resolveDraggedMessageIds("msg-9", checked)).toEqual(["msg-9"]);
    // Dragging a checked row carries the entire checked batch
    expect(resolveDraggedMessageIds("msg-2", checked)).toEqual(["msg-1", "msg-2", "msg-3"]);

    // Roundtrip serialization deduplicates and strips invalid items
    const serialized = serializeDraggedMessageIds([
      "msg-a",
      "msg-b",
      "msg-a",
      "  ",
      "bad\nid",
      "bad\0id",
    ]);
    expect(parseDraggedMessageIds(serialized)).toEqual(["msg-a", "msg-b"]);

    // Malformed / adversarial inputs return empty array safely
    expect(parseDraggedMessageIds(null)).toEqual([]);
    expect(parseDraggedMessageIds(undefined)).toEqual([]);
    expect(parseDraggedMessageIds("")).toEqual([]);
    expect(parseDraggedMessageIds("{not-json")).toEqual([]);
    expect(parseDraggedMessageIds('{"id":"msg-1"}')).toEqual([]);
    expect(parseDraggedMessageIds("[123, null, {}, true]")).toEqual([]);
    expect(parseDraggedMessageIds(JSON.stringify(["a".repeat(200)]))).toEqual([]);
    expect(parseDraggedMessageIds(JSON.stringify(["valid", "bad\r\ninject"]))).toEqual(["valid"]);

    // Oversized > 32KB payload rejected
    const huge = JSON.stringify(Array.from({ length: 1000 }, (_, i) => `msg-${"x".repeat(40)}-${i}`));
    expect(huge.length).toBeGreaterThan(32_768);
    expect(parseDraggedMessageIds(huge)).toEqual([]);

    // Enforces MAX_DRAGGED_MESSAGE_IDS cap (200)
    const manyIds = Array.from({ length: 260 }, (_, i) => `m-${i}`);
    const parsedMany = parseDraggedMessageIds(JSON.stringify(manyIds));
    expect(parsedMany).toHaveLength(MAX_DRAGGED_MESSAGE_IDS);
    expect(resolveDraggedMessageIds("m-0", new Set(manyIds))).toHaveLength(MAX_DRAGGED_MESSAGE_IDS);
  });

  it("verifies MessageListPane integrates @tanstack/react-virtual, density measurement, scrollToIndex, and HTML5 DnD", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/MessageListPane.tsx"),
      "utf8"
    );
    expect(src).toContain('from "@tanstack/react-virtual"');
    expect(src).toContain("useVirtualizer");
    expect(src).toContain("measureElement");
    expect(src).toContain("scrollToIndex");
    expect(src).toContain("draggable={true}");
    expect(src).toContain("MAILDOCK_DRAG_MIME");
    expect(src).toContain("--md-selected-bar");
    expect(src).toContain("ESTIMATED_ROW_HEIGHT_BY_DENSITY");
    expect(src).toContain("IntersectionObserver");
  });
});
