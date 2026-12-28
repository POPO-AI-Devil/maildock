import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDbContext, getDbContext } from "@/db";
import {
  accounts,
  appSettings,
  mailRules,
  messages,
  notificationChannels,
  scheduledSends,
} from "@/db/schema";
import {
  AMBIENT_BACKDROPS,
  DEFAULT_AMBIENT_BACKDROP,
  DEFAULT_GLASS_STYLE,
  DEFAULT_UNDO_SEND_SECONDS,
  GLASS_STYLES,
  NOTIFICATION_PROVIDERS,
  SCHEDULED_SEND_KINDS,
  UNDO_SEND_OPTIONS,
  isNotificationProvider,
  parseAmbientBackdrop,
  parseGlassStyle,
  parseScheduledSendKind,
  parseUndoSendSeconds,
  type InlineAttachmentMeta,
  type NotificationChannelPublicDto,
  type ParsedSearchQuery,
  type RealtimeEventPayload,
  type RemoteFolderMeta,
} from "@/lib/v22-types";
import { createIsolatedTestEnv, type IsolatedTestEnv } from "../helpers/test-env";

/**
 * Seeds a faithful Maildock v2.1.0 SQLite database (matching release tag v2.1.0,
 * before v2.2.0 columns on accounts/scheduled_sends and before notification_channels).
 */
function seedV21Database(dbPath: string, nowMs: number) {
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
      sync_window_days INTEGER NOT NULL DEFAULT 90,
      signature_html TEXT NOT NULL DEFAULT '',
      signature_text TEXT NOT NULL DEFAULT '',
      auth_type TEXT NOT NULL DEFAULT 'password',
      oauth_provider TEXT,
      encrypted_oauth_tokens TEXT,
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
      thread_id TEXT,
      snoozed_until INTEGER,
      list_unsubscribe_url TEXT,
      ics_json TEXT,
      custom_folder TEXT,
      bill_meta_json TEXT,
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
      content_id TEXT,
      is_inline INTEGER NOT NULL DEFAULT 0,
      is_blocked INTEGER NOT NULL DEFAULT 0,
      block_reason TEXT,
      storage_key TEXT,
      last_accessed_at INTEGER,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE sessions (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL,
      username TEXT NOT NULL,
      user_agent TEXT,
      ip TEXT,
      created_at INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      revoked_at INTEGER
    );

    CREATE TABLE contacts (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL DEFAULT '',
      account_id TEXT,
      hit_count INTEGER NOT NULL DEFAULT 1,
      last_used_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE mail_rules (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      priority INTEGER NOT NULL DEFAULT 100,
      account_id TEXT,
      conditions_json TEXT NOT NULL,
      actions_json TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE scheduled_sends (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      send_at INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      error_message TEXT,
      retry_count INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX idx_scheduled_sends_due ON scheduled_sends(status, send_at);

    CREATE TABLE auth_audit_logs (
      id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      username TEXT,
      ip TEXT,
      user_agent TEXT,
      detail TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE app_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);

  sqlite
    .prepare(
      `INSERT INTO accounts (
        id, email, display_name, provider, imap_host, imap_port, imap_security,
        smtp_host, smtp_port, smtp_security, username, encrypted_secret,
        badge_color, enabled, sync_status, last_synced_at, last_error,
        sync_window_days, signature_html, signature_text, auth_type,
        oauth_provider, encrypted_oauth_tokens, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      "acc-v21",
      "v21user@example.com",
      "V2.1 Existing Account",
      "custom",
      "imap.example.com",
      993,
      "tls",
      "smtp.example.com",
      465,
      "tls",
      "v21user@example.com",
      "enc:v21:secret",
      "sky",
      1,
      "idle",
      nowMs - 10_000,
      null,
      90,
      "<p>Best</p>",
      "Best",
      "password",
      null,
      null,
      nowMs - 60_000,
      nowMs - 10_000
    );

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
      "msg-v21",
      "acc-v21",
      "inbox",
      "INBOX",
      101,
      "<msg-v21@example.com>",
      "v2.1 Existing Message",
      "Alice",
      "alice@example.com",
      JSON.stringify([{ name: "V2.1 User", address: "v21user@example.com" }]),
      "[]",
      "Preserved across v2.2 upgrade",
      "Preserved across v2.2 upgrade body",
      "<p>Preserved</p>",
      0,
      1,
      0,
      0,
      nowMs - 5_000,
      nowMs - 5_000,
      nowMs - 5_000
    );

  sqlite
    .prepare(
      `INSERT INTO mail_rules (
        id, name, enabled, priority, account_id, conditions_json, actions_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      "rule-v21",
      "VIP Star",
      1,
      10,
      "acc-v21",
      JSON.stringify([{ field: "from", operator: "contains", value: "alice@" }]),
      JSON.stringify([{ type: "star" }]),
      nowMs - 20_000,
      nowMs - 20_000
    );

  sqlite
    .prepare(
      `INSERT INTO scheduled_sends (
        id, account_id, payload_json, send_at, status, error_message, retry_count, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      "sched-v21",
      "acc-v21",
      JSON.stringify({
        accountId: "acc-v21",
        to: ["bob@example.com"],
        subject: "v2.1 Scheduled Email",
        textBody: "Keep me intact",
      }),
      nowMs + 300_000,
      "pending",
      null,
      0,
      nowMs - 30_000,
      nowMs - 30_000
    );

  sqlite
    .prepare(
      `INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)`
    )
    .run("ui_theme", JSON.stringify({ theme: "apple-light" }), nowMs - 15_000);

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

describe("Maildock v2.2.0 Foundation: SQLite Migration", () => {
  let env: IsolatedTestEnv;

  beforeEach(() => {
    env = createIsolatedTestEnv("maildock-v22-foundation-");
  });

  afterEach(() => {
    env.cleanup();
  });

  it("losslessly upgrades a v2.1.0 SQLite DB to v2.2.0, preserves existing rows with defaults, and stays idempotent", () => {
    const nowMs = Date.now();
    const dbPath = path.join(env.dataDir, "maildock.db");
    fs.mkdirSync(env.dataDir, { recursive: true, mode: 0o700 });
    seedV21Database(dbPath, nowMs);

    // 1. Upgrade v2.1.0 DB on startup
    const ctx1 = getDbContext();

    // Verify new notification_channels table & columns & index
    const tables = getTableNames(ctx1.sqlite);
    expect(tables.has("notification_channels")).toBe(true);

    expect(getColumnNames(ctx1.sqlite, "notification_channels")).toEqual(
      expect.arrayContaining([
        "id",
        "name",
        "provider",
        "encrypted_config",
        "enabled",
        "filters_json",
        "last_status",
        "last_error",
        "last_notified_at",
        "created_at",
        "updated_at",
      ])
    );

    const indexes = getIndexNames(ctx1.sqlite);
    expect(indexes.has("idx_notification_channels_enabled")).toBe(true);
    expect(indexes.has("idx_scheduled_sends_due")).toBe(true);

    // Verify new additive columns on scheduled_sends and accounts
    expect(getColumnNames(ctx1.sqlite, "scheduled_sends")).toEqual(
      expect.arrayContaining(["kind", "html_body", "inline_attachments_json"])
    );
    expect(getColumnNames(ctx1.sqlite, "accounts")).toContain("remote_folders_json");

    // Verify existing v2.1.0 rows are preserved with exact expected defaults
    const existingSched = ctx1.db
      .select()
      .from(scheduledSends)
      .where(eq(scheduledSends.id, "sched-v21"))
      .get();
    expect(existingSched).toBeDefined();
    expect(existingSched?.accountId).toBe("acc-v21");
    expect(existingSched?.status).toBe("pending");
    expect(existingSched?.kind).toBe("scheduled");
    expect(existingSched?.htmlBody).toBeNull();
    expect(existingSched?.inlineAttachmentsJson).toBe("[]");
    expect(JSON.parse(existingSched!.payloadJson).subject).toBe("v2.1 Scheduled Email");

    const existingAcc = ctx1.db
      .select()
      .from(accounts)
      .where(eq(accounts.id, "acc-v21"))
      .get();
    expect(existingAcc).toBeDefined();
    expect(existingAcc?.email).toBe("v21user@example.com");
    expect(existingAcc?.encryptedSecret).toBe("enc:v21:secret");
    expect(existingAcc?.remoteFoldersJson).toBe("[]");

    expect(ctx1.db.select().from(messages).where(eq(messages.id, "msg-v21")).get()?.subject).toBe(
      "v2.1 Existing Message"
    );
    expect(ctx1.db.select().from(mailRules).where(eq(mailRules.id, "rule-v21")).get()?.name).toBe(
      "VIP Star"
    );
    expect(ctx1.db.select().from(appSettings).where(eq(appSettings.key, "ui_theme")).get()).toBeDefined();

    // Verify Drizzle writes into notification_channels & extended scheduled_sends
    ctx1.db
      .insert(notificationChannels)
      .values({
        id: "notif-1",
        name: "My Bark Push",
        provider: "bark",
        encryptedConfig: "v1:gcm:aad-sealed-ciphertext",
        createdAt: nowMs,
        updatedAt: nowMs,
      })
      .run();

    const notif = ctx1.db
      .select()
      .from(notificationChannels)
      .where(eq(notificationChannels.id, "notif-1"))
      .get();
    expect(notif).toBeDefined();
    expect(notif?.enabled).toBe(true);
    expect(notif?.filtersJson).toBe("{}");
    expect(notif?.lastStatus).toBeNull();
    expect(notif?.lastError).toBeNull();
    expect(notif?.lastNotifiedAt).toBeNull();

    const inlineMeta: InlineAttachmentMeta[] = [
      {
        cid: "img-01@maildock.local",
        filename: "diagram.png",
        mimeType: "image/png",
        size: 4096,
        storageKey: "inline/diagram.bin",
      },
    ];
    ctx1.db
      .insert(scheduledSends)
      .values({
        id: "undo-1",
        accountId: "acc-v21",
        payloadJson: JSON.stringify({
          accountId: "acc-v21",
          to: ["carol@example.com"],
          subject: "Undo Grace Mail",
          textBody: "Hello",
        }),
        sendAt: nowMs + 30_000,
        kind: "undo_grace",
        htmlBody: '<p>Hello <img src="cid:img-01@maildock.local" /></p>',
        inlineAttachmentsJson: JSON.stringify(inlineMeta),
        createdAt: nowMs,
        updatedAt: nowMs,
      })
      .run();

    const undoRow = ctx1.db
      .select()
      .from(scheduledSends)
      .where(eq(scheduledSends.id, "undo-1"))
      .get();
    expect(undoRow?.kind).toBe("undo_grace");
    expect(undoRow?.htmlBody).toContain("cid:img-01@maildock.local");
    expect(JSON.parse(undoRow!.inlineAttachmentsJson)).toEqual(inlineMeta);

    // 2. Repeated restarts must be 100% idempotent without error or data loss
    closeDbContext();
    const ctx2 = getDbContext();
    closeDbContext();
    const ctx3 = getDbContext();

    expect(ctx3.db.select().from(accounts).all()).toHaveLength(1);
    expect(ctx3.db.select().from(messages).all()).toHaveLength(1);
    expect(ctx3.db.select().from(mailRules).all()).toHaveLength(1);
    expect(ctx3.db.select().from(scheduledSends).all()).toHaveLength(2);
    expect(ctx3.db.select().from(notificationChannels).all()).toHaveLength(1);
    expect(ctx2).not.toBe(ctx3);
  });

  it("bootstraps a fresh empty SQLite DB with all v2.2 tables, columns, and indexes idempotently", () => {
    const ctx1 = getDbContext();

    expect(getTableNames(ctx1.sqlite).has("notification_channels")).toBe(true);
    expect(getIndexNames(ctx1.sqlite).has("idx_notification_channels_enabled")).toBe(true);
    expect(getColumnNames(ctx1.sqlite, "accounts")).toContain("remote_folders_json");
    expect(getColumnNames(ctx1.sqlite, "scheduled_sends")).toEqual(
      expect.arrayContaining(["kind", "html_body", "inline_attachments_json"])
    );

    closeDbContext();
    const ctx2 = getDbContext();
    expect(getTableNames(ctx2.sqlite).has("notification_channels")).toBe(true);
    expect(getIndexNames(ctx2.sqlite).has("idx_notification_channels_enabled")).toBe(true);
  });
});

describe("Maildock v2.2.0 Foundation: Shared Types & Strict Parsers", () => {
  it("validates parseGlassStyle & parseAmbientBackdrop against strict whitelists and falls back safely on invalid/malicious inputs", () => {
    expect(GLASS_STYLES).toEqual(["solid", "liquid", "mica", "crystal"]);
    expect(DEFAULT_GLASS_STYLE).toBe("liquid");

    expect(parseGlassStyle("solid")).toBe("solid");
    expect(parseGlassStyle("liquid")).toBe("liquid");
    expect(parseGlassStyle("mica")).toBe("mica");
    expect(parseGlassStyle("crystal")).toBe("crystal");
    expect(parseGlassStyle("  LIQUID  ")).toBe("liquid");
    expect(parseGlassStyle("  CRYSTAL  ")).toBe("crystal");
    expect(parseGlassStyle("Mica")).toBe("mica");
    expect(parseGlassStyle("SOLID")).toBe("solid");

    expect(AMBIENT_BACKDROPS).toEqual(["aurora", "sky", "prism", "nebula"]);
    expect(DEFAULT_AMBIENT_BACKDROP).toBe("aurora");
    expect(parseAmbientBackdrop("aurora")).toBe("aurora");
    expect(parseAmbientBackdrop("sky")).toBe("sky");
    expect(parseAmbientBackdrop("prism")).toBe("prism");
    expect(parseAmbientBackdrop("nebula")).toBe("nebula");
    expect(parseAmbientBackdrop("  NEBULA  ")).toBe("nebula");

    const invalidInputs: unknown[] = [
      undefined,
      null,
      "",
      "   ",
      0,
      1,
      true,
      false,
      {},
      [],
      ["mica"],
      "acrylic",
      "glass",
      "__proto__",
      "constructor",
      "toString",
      "valueOf",
      "<script>alert(1)</script>",
      "mica; DROP TABLE accounts;--",
      "solid\nliquid",
    ];

    for (const input of invalidInputs) {
      expect(parseGlassStyle(input)).toBe("liquid");
      expect(parseAmbientBackdrop(input)).toBe("aurora");
    }
  });

  it("validates parseUndoSendSeconds against strict 0/30/60/120 whitelist and rejects invalid/malicious inputs", () => {
    expect(UNDO_SEND_OPTIONS).toEqual([0, 30, 60, 120]);
    expect(DEFAULT_UNDO_SEND_SECONDS).toBe(30);

    // Valid numbers
    expect(parseUndoSendSeconds(0)).toBe(0);
    expect(parseUndoSendSeconds(30)).toBe(30);
    expect(parseUndoSendSeconds(60)).toBe(60);
    expect(parseUndoSendSeconds(120)).toBe(120);

    // Valid canonical numeric strings
    expect(parseUndoSendSeconds("0")).toBe(0);
    expect(parseUndoSendSeconds("30")).toBe(30);
    expect(parseUndoSendSeconds("60")).toBe(60);
    expect(parseUndoSendSeconds("120")).toBe(120);
    expect(parseUndoSendSeconds(" 60 ")).toBe(60);

    // Invalid & malicious inputs must strictly fall back to 30
    const invalidInputs: unknown[] = [
      undefined,
      null,
      "",
      "   ",
      false,
      true,
      [],
      [0],
      [30],
      {},
      { valueOf: () => 60 },
      -1,
      -30,
      5,
      15,
      29,
      31,
      45,
      90,
      121,
      300,
      30.5,
      60.0001,
      NaN,
      Infinity,
      -Infinity,
      "15",
      "-0",
      "+30",
      "00",
      "030",
      "30.0",
      "30s",
      "60px",
      "0x1e",
      "3e1",
      "__proto__",
      "constructor",
      "60; DROP TABLE scheduled_sends;--",
      "<img src=x onerror=alert(1)>",
    ];

    for (const input of invalidInputs) {
      expect(parseUndoSendSeconds(input)).toBe(30);
    }
  });

  it("exports notification provider, scheduled send kind, realtime, remote folder, and search query contracts", () => {
    expect(NOTIFICATION_PROVIDERS).toEqual([
      "bark",
      "telegram",
      "ntfy",
      "feishu",
      "wecom",
      "webhook",
    ]);
    for (const provider of NOTIFICATION_PROVIDERS) {
      expect(isNotificationProvider(provider)).toBe(true);
    }
    expect(isNotificationProvider("email")).toBe(false);
    expect(isNotificationProvider("__proto__")).toBe(false);
    expect(isNotificationProvider(null)).toBe(false);

    expect(SCHEDULED_SEND_KINDS).toEqual(["scheduled", "undo_grace"]);
    expect(parseScheduledSendKind("undo_grace")).toBe("undo_grace");
    expect(parseScheduledSendKind("scheduled")).toBe("scheduled");
    expect(parseScheduledSendKind("other")).toBe("scheduled");

    const publicDto: NotificationChannelPublicDto = {
      id: "ch-1",
      name: "Telegram Bot",
      provider: "telegram",
      enabled: true,
      hasConfig: true,
      endpointSummary: "api.telegram.org",
      filters: { folderRoles: ["inbox"], onlyUnread: true },
      lastStatus: "ok",
      lastError: null,
      lastNotifiedAt: 1_700_000_000_000,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
    };
    expect("encryptedConfig" in publicDto).toBe(false);

    const realtimeEvt: RealtimeEventPayload = {
      type: "unread",
      accountId: "acc-1",
      delta: 1,
      ts: Date.now(),
    };
    expect(realtimeEvt.type).toBe("unread");

    const remoteFolder: RemoteFolderMeta = {
      path: "Work/Projects",
      name: "Projects",
      role: null,
      delimiter: "/",
    };
    expect(remoteFolder.path).toBe("Work/Projects");

    const searchQuery: ParsedSearchQuery = {
      text: "invoice",
      from: "billing@example.com",
      hasAttachment: true,
      isUnread: true,
      inFolder: "inbox",
    };
    expect(searchQuery.text).toBe("invoice");
  });
});
