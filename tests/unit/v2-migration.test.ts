import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDbContext, getDbContext } from "@/db";
import {
  accounts,
  appSettings,
  attachments,
  authAuditLogs,
  contacts,
  folders,
  mailRules,
  messages,
  scheduledSends,
  sessions,
} from "@/db/schema";
import { searchMessageIdsFts, tokenizeTextForFts } from "@/db/search";
import {
  BYTES_PER_GB,
  DEFAULT_STORAGE_QUOTA_BYTES,
  DEFAULT_STORAGE_QUOTA_GB,
  getStorageQuotaBytes,
  getStorageQuotaGb,
  parseStorageQuotaGb,
} from "@/lib/v2-types";
import { createIsolatedTestEnv, type IsolatedTestEnv } from "../helpers/test-env";

/**
 * Creates a faithful v1.0.0 SQLite database (matching release tag v1.0.0 without any v2.0
 * columns or tables) and seeds sample account, folder, message, attachment, and session rows.
 */
function seedV1Database(dbPath: string, nowMs: number) {
  const sqlite = new Database(dbPath);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");

  sqlite.exec(`
    CREATE TABLE accounts (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      display_name TEXT NOT NULL,
      provider TEXT NOT NULL,
      imap_host TEXT NOT NULL,
      imap_port INTEGER NOT NULL,
      imap_security TEXT NOT NULL,
      smtp_host TEXT NOT NULL,
      smtp_port INTEGER NOT NULL,
      smtp_security TEXT NOT NULL,
      username TEXT NOT NULL,
      encrypted_secret TEXT NOT NULL,
      badge_color TEXT NOT NULL DEFAULT 'slate',
      enabled INTEGER NOT NULL DEFAULT 1,
      sync_status TEXT NOT NULL DEFAULT 'idle',
      last_synced_at INTEGER,
      last_error TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX accounts_email_idx ON accounts(email);

    CREATE TABLE folders (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      remote_path TEXT NOT NULL,
      raw_path TEXT NOT NULL,
      role TEXT NOT NULL,
      special_use TEXT,
      delimiter TEXT NOT NULL DEFAULT '/',
      uid_validity INTEGER NOT NULL DEFAULT 0,
      last_uid INTEGER NOT NULL DEFAULT 0,
      highest_modseq TEXT,
      total_messages INTEGER NOT NULL DEFAULT 0,
      unread_messages INTEGER NOT NULL DEFAULT 0,
      last_synced_at INTEGER
    );
    CREATE UNIQUE INDEX folders_account_path_idx ON folders(account_id, remote_path);
    CREATE INDEX folders_account_role_idx ON folders(account_id, role);

    CREATE TABLE messages (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      folder_role TEXT NOT NULL DEFAULT 'inbox',
      remote_folder TEXT NOT NULL DEFAULT 'INBOX',
      imap_uid INTEGER,
      message_id TEXT,
      in_reply_to TEXT,
      references_header TEXT,
      subject TEXT NOT NULL DEFAULT '(无主题)',
      from_name TEXT NOT NULL DEFAULT '',
      from_address TEXT NOT NULL DEFAULT '',
      to_json TEXT NOT NULL DEFAULT '[]',
      cc_json TEXT NOT NULL DEFAULT '[]',
      snippet TEXT NOT NULL DEFAULT '',
      text_body TEXT NOT NULL DEFAULT '',
      raw_html_body TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      is_starred INTEGER NOT NULL DEFAULT 0,
      is_archived INTEGER NOT NULL DEFAULT 0,
      has_attachments INTEGER NOT NULL DEFAULT 0,
      date_ms INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX messages_account_folder_uid_idx ON messages(account_id, remote_folder, imap_uid);
    CREATE INDEX messages_folder_date_idx ON messages(folder_role, date_ms);
    CREATE INDEX messages_account_folder_date_idx ON messages(account_id, folder_role, date_ms);
    CREATE INDEX messages_read_folder_idx ON messages(is_read, folder_role);
    CREATE INDEX messages_starred_date_idx ON messages(is_starred, date_ms);
    CREATE INDEX messages_msgid_idx ON messages(message_id);

    CREATE TABLE attachments (
      id TEXT PRIMARY KEY,
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size INTEGER NOT NULL,
      content_id TEXT,
      is_inline INTEGER NOT NULL DEFAULT 0,
      is_blocked INTEGER NOT NULL DEFAULT 0,
      block_reason TEXT,
      storage_key TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX attachments_message_idx ON attachments(message_id);
    CREATE INDEX attachments_account_idx ON attachments(account_id);

    CREATE TABLE sessions (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL,
      username TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      revoked_at INTEGER
    );
    CREATE UNIQUE INDEX sessions_token_hash_idx ON sessions(token_hash);
    CREATE INDEX sessions_expires_idx ON sessions(expires_at);

    CREATE VIRTUAL TABLE messages_fts USING fts5(
      message_id UNINDEXED,
      account_id UNINDEXED,
      folder_role UNINDEXED,
      subject_tokens,
      sender_tokens,
      recipients_tokens,
      body_tokens,
      attachment_tokens,
      cjk_chars,
      tokenize='unicode61 remove_diacritics 2'
    );
  `);

  sqlite
    .prepare(
      `INSERT INTO accounts (
        id, email, display_name, provider, imap_host, imap_port, imap_security,
        smtp_host, smtp_port, smtp_security, username, encrypted_secret,
        badge_color, enabled, sync_status, last_synced_at, last_error, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      "acc-v1",
      "v1user@163.com",
      "V1 测试账号",
      "163",
      "imap.163.com",
      993,
      "tls",
      "smtp.163.com",
      465,
      "tls",
      "v1user@163.com",
      "v1:encrypted:secret:payload",
      "emerald",
      1,
      "idle",
      nowMs - 60_000,
      null,
      nowMs - 120_000,
      nowMs - 60_000
    );

  sqlite
    .prepare(
      `INSERT INTO folders (id, account_id, remote_path, raw_path, role, total_messages, unread_messages)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run("fld-v1", "acc-v1", "INBOX", "INBOX", "inbox", 1, 1);

  sqlite
    .prepare(
      `INSERT INTO messages (
        id, account_id, folder_role, remote_folder, imap_uid, message_id,
        subject, from_name, from_address, to_json, cc_json, snippet, text_body,
        raw_html_body, is_read, is_starred, is_archived, has_attachments,
        date_ms, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      "msg-v1",
      "acc-v1",
      "inbox",
      "INBOX",
      42,
      "<msg-v1@163.com>",
      "v1.0 重要历史邮件",
      "张经理",
      "manager@corp.com",
      JSON.stringify([{ name: "V1 测试账号", address: "v1user@163.com" }]),
      "[]",
      "这是一封在 v1.0.0 阶段写入数据库的邮件摘要",
      "这是一封在 v1.0.0 阶段写入数据库的邮件正文。",
      "<p>这是一封在 v1.0.0 阶段写入数据库的邮件正文。</p>",
      0,
      1,
      0,
      1,
      nowMs - 30_000,
      nowMs - 30_000,
      nowMs - 30_000
    );

  sqlite
    .prepare(
      `INSERT INTO attachments (
        id, message_id, account_id, filename, mime_type, size, content_id,
        is_inline, is_blocked, block_reason, storage_key, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      "att-v1",
      "msg-v1",
      "acc-v1",
      "invoice-v1.pdf",
      "application/pdf",
      12345,
      null,
      0,
      0,
      null,
      "v1-att-key.bin",
      nowMs - 30_000
    );

  sqlite
    .prepare(
      `INSERT INTO sessions (
        id, token_hash, username, created_at, last_seen_at, expires_at, revoked_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      "sess-v1",
      "hash-v1-token",
      "admin",
      nowMs - 50_000,
      nowMs - 10_000,
      nowMs + 3_600_000,
      null
    );

  const subjTok = tokenizeTextForFts("v1.0 重要历史邮件");
  const bodyTok = tokenizeTextForFts("这是一封在 v1.0.0 阶段写入数据库的邮件正文。");
  sqlite
    .prepare(
      `INSERT INTO messages_fts (
        message_id, account_id, folder_role,
        subject_tokens, sender_tokens, recipients_tokens, body_tokens, attachment_tokens, cjk_chars
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      "msg-v1",
      "acc-v1",
      "inbox",
      subjTok.tokens,
      "",
      "",
      bodyTok.tokens,
      "",
      `${subjTok.cjkChars} ${bodyTok.cjkChars}`.trim()
    );

  sqlite.close();
}

function getColumnNames(sqlite: Database.Database, table: string): string[] {
  return (sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(
    (c) => c.name
  );
}

function getTableNames(sqlite: Database.Database): Set<string> {
  const rows = sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all() as Array<{ name: string }>;
  return new Set(rows.map((r) => r.name));
}

function getIndexNames(sqlite: Database.Database): Set<string> {
  const rows = sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
    .all() as Array<{ name: string }>;
  return new Set(rows.map((r) => r.name));
}

describe("Maildock v2.0 Database Migration & Shared Contract", () => {
  let env: IsolatedTestEnv;

  beforeEach(() => {
    env = createIsolatedTestEnv("maildock-v2-migration-");
    delete process.env.MAILDOCK_STORAGE_QUOTA_GB;
  });

  afterEach(() => {
    delete process.env.MAILDOCK_STORAGE_QUOTA_GB;
    env.cleanup();
  });

  it("losslessly migrates a v1.0.0 SQLite database, creates all v2 columns/tables/indexes, preserves data, and stays idempotent", () => {
    const nowMs = Date.now();
    const dbPath = path.join(env.dataDir, "maildock.db");
    fs.mkdirSync(env.dataDir, { recursive: true, mode: 0o700 });
    seedV1Database(dbPath, nowMs);

    // First startup on v1.0.0 DB triggers lossless additive migration
    const ctx1 = getDbContext();

    // Verify all new columns on existing tables
    expect(getColumnNames(ctx1.sqlite, "messages")).toEqual(
      expect.arrayContaining([
        "thread_id",
        "snoozed_until",
        "list_unsubscribe_url",
        "ics_json",
        "custom_folder",
        "bill_meta_json",
      ])
    );

    expect(getColumnNames(ctx1.sqlite, "accounts")).toEqual(
      expect.arrayContaining([
        "sync_window_days",
        "signature_html",
        "signature_text",
        "auth_type",
        "oauth_provider",
        "encrypted_oauth_tokens",
      ])
    );

    expect(getColumnNames(ctx1.sqlite, "attachments")).toEqual(
      expect.arrayContaining(["content_id", "is_inline", "last_accessed_at"])
    );

    expect(getColumnNames(ctx1.sqlite, "sessions")).toEqual(
      expect.arrayContaining(["user_agent", "ip", "last_seen_at"])
    );

    // Verify all 5 new tables exist
    const tables = getTableNames(ctx1.sqlite);
    for (const table of [
      "contacts",
      "mail_rules",
      "scheduled_sends",
      "auth_audit_logs",
      "app_settings",
    ]) {
      expect(tables.has(table)).toBe(true);
    }

    // Verify all requested indexes exist
    const indexes = getIndexNames(ctx1.sqlite);
    for (const idx of [
      "idx_messages_thread_id",
      "idx_messages_snoozed_until",
      "idx_contacts_last_used",
      "idx_scheduled_sends_due",
      "idx_auth_audit_created_at",
    ]) {
      expect(indexes.has(idx)).toBe(true);
    }

    // Verify 100% of v1.0 data is preserved with sensible defaults
    const acc = ctx1.db.select().from(accounts).where(eq(accounts.id, "acc-v1")).get();
    expect(acc).toBeDefined();
    expect(acc?.email).toBe("v1user@163.com");
    expect(acc?.encryptedSecret).toBe("v1:encrypted:secret:payload");
    expect(acc?.syncWindowDays).toBe(90);
    expect(acc?.signatureHtml).toBe("");
    expect(acc?.signatureText).toBe("");
    expect(acc?.authType).toBe("password");
    expect(acc?.oauthProvider).toBeNull();
    expect(acc?.encryptedOauthTokens).toBeNull();

    const msg = ctx1.db.select().from(messages).where(eq(messages.id, "msg-v1")).get();
    expect(msg).toBeDefined();
    expect(msg?.subject).toBe("v1.0 重要历史邮件");
    expect(msg?.isStarred).toBe(true);
    expect(msg?.imapUid).toBe(42);
    expect(msg?.threadId).toBeNull();
    expect(msg?.snoozedUntil).toBeNull();
    expect(msg?.listUnsubscribeUrl).toBeNull();
    expect(msg?.icsJson).toBeNull();
    expect(msg?.customFolder).toBeNull();
    expect(msg?.billMetaJson).toBeNull();

    const att = ctx1.db.select().from(attachments).where(eq(attachments.id, "att-v1")).get();
    expect(att).toBeDefined();
    expect(att?.filename).toBe("invoice-v1.pdf");
    expect(att?.size).toBe(12345);
    expect(att?.storageKey).toBe("v1-att-key.bin");
    expect(att?.lastAccessedAt).toBeNull();

    const sess = ctx1.db.select().from(sessions).where(eq(sessions.id, "sess-v1")).get();
    expect(sess).toBeDefined();
    expect(sess?.username).toBe("admin");
    expect(sess?.tokenHash).toBe("hash-v1-token");
    expect(sess?.ip).toBeNull();
    expect(sess?.userAgent).toBeNull();

    const fld = ctx1.db.select().from(folders).where(eq(folders.id, "fld-v1")).get();
    expect(fld).toBeDefined();
    expect(fld?.remotePath).toBe("INBOX");

    const ftsHit = searchMessageIdsFts(ctx1, { query: "重要历史" });
    expect(ftsHit.total).toBe(1);
    expect(ftsHit.hits[0]?.id).toBe("msg-v1");

    // Verify Drizzle operations and column defaults work seamlessly against the 5 new tables
    ctx1.db
      .insert(contacts)
      .values({
        id: "ct-1",
        email: "colleague@example.com",
        accountId: "acc-v1",
        lastUsedAt: nowMs,
        createdAt: nowMs,
      })
      .run();
    const insertedContact = ctx1.db.select().from(contacts).where(eq(contacts.id, "ct-1")).get();
    expect(insertedContact?.displayName).toBe("");
    expect(insertedContact?.hitCount).toBe(1);

    // Email uniqueness constraint on contacts
    expect(() =>
      ctx1.db
        .insert(contacts)
        .values({
          id: "ct-dup",
          email: "colleague@example.com",
          lastUsedAt: nowMs,
          createdAt: nowMs,
        })
        .run()
    ).toThrow();

    ctx1.db
      .insert(mailRules)
      .values({
        id: "rule-1",
        name: "归档账单邮件",
        accountId: "acc-v1",
        conditionsJson: JSON.stringify([{ field: "subject", operator: "contains", value: "账单" }]),
        actionsJson: JSON.stringify([{ type: "archive" }]),
        createdAt: nowMs,
        updatedAt: nowMs,
      })
      .run();
    const insertedRule = ctx1.db.select().from(mailRules).where(eq(mailRules.id, "rule-1")).get();
    expect(insertedRule?.enabled).toBe(true);
    expect(insertedRule?.priority).toBe(100);

    ctx1.db
      .insert(scheduledSends)
      .values({
        id: "sched-1",
        accountId: "acc-v1",
        payloadJson: JSON.stringify({
          accountId: "acc-v1",
          to: ["partner@example.com"],
          subject: "定时邮件",
          textBody: "明早发送",
        }),
        sendAt: nowMs + 60_000,
        createdAt: nowMs,
        updatedAt: nowMs,
      })
      .run();
    const insertedSched = ctx1.db
      .select()
      .from(scheduledSends)
      .where(eq(scheduledSends.id, "sched-1"))
      .get();
    expect(insertedSched?.status).toBe("pending");
    expect(insertedSched?.retryCount).toBe(0);

    ctx1.db
      .insert(authAuditLogs)
      .values({
        id: "audit-1",
        eventType: "login_success",
        username: "admin",
        ip: "198.51.100.1",
        userAgent: "MaildockTest/2.0",
        detail: "v2 migration check",
        createdAt: nowMs,
      })
      .run();

    ctx1.db
      .insert(appSettings)
      .values({
        key: "storage_policy",
        valueJson: JSON.stringify({ quotaGb: 20 }),
        updatedAt: nowMs,
      })
      .run();

    // Repeat call while cached and after closing context (simulating app restart) must be idempotent
    const ctxCached = getDbContext();
    expect(ctxCached).toBe(ctx1);

    closeDbContext();
    const ctx2 = getDbContext();

    expect(ctx2.db.select().from(accounts).all()).toHaveLength(1);
    expect(ctx2.db.select().from(messages).all()).toHaveLength(1);
    expect(ctx2.db.select().from(attachments).all()).toHaveLength(1);
    expect(ctx2.db.select().from(sessions).all()).toHaveLength(1);
    expect(ctx2.db.select().from(contacts).all()).toHaveLength(1);
    expect(ctx2.db.select().from(mailRules).all()).toHaveLength(1);
    expect(ctx2.db.select().from(scheduledSends).all()).toHaveLength(1);
    expect(ctx2.db.select().from(authAuditLogs).all()).toHaveLength(1);
    expect(ctx2.db.select().from(appSettings).all()).toHaveLength(1);
  });

  it("handles pre-v1.0.0 legacy tables lacking badge_color, attachments cid fields, and session last_seen_at", () => {
    const dbPath = path.join(env.dataDir, "maildock.db");
    fs.mkdirSync(env.dataDir, { recursive: true, mode: 0o700 });
    const legacy = new Database(dbPath);
    legacy.exec(`
      CREATE TABLE accounts (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL,
        display_name TEXT NOT NULL,
        provider TEXT NOT NULL,
        imap_host TEXT NOT NULL,
        imap_port INTEGER NOT NULL,
        imap_security TEXT NOT NULL,
        smtp_host TEXT NOT NULL,
        smtp_port INTEGER NOT NULL,
        smtp_security TEXT NOT NULL,
        username TEXT NOT NULL,
        encrypted_secret TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        sync_status TEXT NOT NULL DEFAULT 'idle',
        last_synced_at INTEGER,
        last_error TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE folders (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        remote_path TEXT NOT NULL,
        raw_path TEXT NOT NULL,
        role TEXT NOT NULL,
        special_use TEXT,
        delimiter TEXT NOT NULL DEFAULT '/',
        uid_validity INTEGER NOT NULL DEFAULT 0,
        last_uid INTEGER NOT NULL DEFAULT 0,
        highest_modseq TEXT,
        total_messages INTEGER NOT NULL DEFAULT 0,
        unread_messages INTEGER NOT NULL DEFAULT 0,
        last_synced_at INTEGER
      );
      CREATE TABLE messages (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        folder_role TEXT NOT NULL DEFAULT 'inbox',
        remote_folder TEXT NOT NULL DEFAULT 'INBOX',
        imap_uid INTEGER,
        message_id TEXT,
        in_reply_to TEXT,
        references_header TEXT,
        subject TEXT NOT NULL DEFAULT '(无主题)',
        from_name TEXT NOT NULL DEFAULT '',
        from_address TEXT NOT NULL DEFAULT '',
        to_json TEXT NOT NULL DEFAULT '[]',
        cc_json TEXT NOT NULL DEFAULT '[]',
        snippet TEXT NOT NULL DEFAULT '',
        text_body TEXT NOT NULL DEFAULT '',
        raw_html_body TEXT,
        is_read INTEGER NOT NULL DEFAULT 0,
        is_starred INTEGER NOT NULL DEFAULT 0,
        is_archived INTEGER NOT NULL DEFAULT 0,
        has_attachments INTEGER NOT NULL DEFAULT 0,
        date_ms INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE attachments (
        id TEXT PRIMARY KEY,
        message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        filename TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size INTEGER NOT NULL,
        is_blocked INTEGER NOT NULL DEFAULT 0,
        block_reason TEXT,
        storage_key TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL,
        username TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        revoked_at INTEGER
      );
    `);
    legacy.close();

    const ctx = getDbContext();
    expect(getColumnNames(ctx.sqlite, "accounts")).toContain("badge_color");
    expect(getColumnNames(ctx.sqlite, "attachments")).toEqual(
      expect.arrayContaining(["content_id", "is_inline", "last_accessed_at"])
    );
    expect(getColumnNames(ctx.sqlite, "sessions")).toEqual(
      expect.arrayContaining(["last_seen_at", "user_agent", "ip"])
    );
  });

  it("parses MAILDOCK_STORAGE_QUOTA_GB with 20GB default, valid custom values, and safe invalid fallbacks", () => {
    expect(DEFAULT_STORAGE_QUOTA_GB).toBe(20);
    expect(DEFAULT_STORAGE_QUOTA_BYTES).toBe(20 * BYTES_PER_GB);

    // Default when unset
    expect(getStorageQuotaGb()).toBe(20);
    expect(getStorageQuotaBytes()).toBe(20 * BYTES_PER_GB);
    expect(parseStorageQuotaGb(undefined)).toBe(20);
    expect(parseStorageQuotaGb(null)).toBe(20);

    // Valid custom integers and decimals
    process.env.MAILDOCK_STORAGE_QUOTA_GB = "50";
    expect(getStorageQuotaGb()).toBe(50);
    expect(getStorageQuotaBytes()).toBe(50 * BYTES_PER_GB);

    process.env.MAILDOCK_STORAGE_QUOTA_GB = " 12.5 ";
    expect(getStorageQuotaGb()).toBe(12.5);
    expect(getStorageQuotaBytes()).toBe(Math.floor(12.5 * BYTES_PER_GB));

    // Invalid inputs safely fall back to 20GB
    for (const invalid of [
      "",
      "   ",
      "0",
      "-5",
      "-0.5",
      "NaN",
      "Infinity",
      "-Infinity",
      "abc",
      "20GB",
      "10gb",
      "1e20",
    ]) {
      process.env.MAILDOCK_STORAGE_QUOTA_GB = invalid;
      expect(getStorageQuotaGb()).toBe(20);
      expect(getStorageQuotaBytes()).toBe(20 * BYTES_PER_GB);
      expect(parseStorageQuotaGb(invalid)).toBe(20);
    }
  });
});
