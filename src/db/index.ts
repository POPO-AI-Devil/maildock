import fs from "node:fs";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema";
import { isDemoMode } from "@/lib/demo-mode";
import { seedDemoDatabase } from "@/lib/demo-seed";
import { getStoragePaths } from "@/lib/security/config-isolation";

export interface DbContext {
  sqlite: Database.Database;
  db: BetterSQLite3Database<typeof schema>;
  dbPath: string;
}

let cachedContext: DbContext | null = null;

interface ColumnMigrationSpec {
  name: string;
  definition: string;
}

type MigratableTable =
  | "accounts"
  | "messages"
  | "attachments"
  | "sessions"
  | "scheduled_sends";

const TABLE_COLUMN_MIGRATIONS: ReadonlyArray<{
  table: MigratableTable;
  columns: ReadonlyArray<ColumnMigrationSpec>;
}> = [
  {
    table: "accounts",
    columns: [
      { name: "badge_color", definition: "TEXT NOT NULL DEFAULT 'slate'" },
      { name: "sync_window_days", definition: "INTEGER NOT NULL DEFAULT 90" },
      { name: "signature_html", definition: "TEXT NOT NULL DEFAULT ''" },
      { name: "signature_text", definition: "TEXT NOT NULL DEFAULT ''" },
      { name: "auth_type", definition: "TEXT NOT NULL DEFAULT 'password'" },
      { name: "oauth_provider", definition: "TEXT" },
      { name: "encrypted_oauth_tokens", definition: "TEXT" },
      { name: "remote_folders_json", definition: "TEXT NOT NULL DEFAULT '[]'" },
    ],
  },
  {
    table: "messages",
    columns: [
      { name: "thread_id", definition: "TEXT" },
      { name: "snoozed_until", definition: "INTEGER" },
      { name: "list_unsubscribe_url", definition: "TEXT" },
      { name: "ics_json", definition: "TEXT" },
      { name: "custom_folder", definition: "TEXT" },
      { name: "bill_meta_json", definition: "TEXT" },
    ],
  },
  {
    table: "attachments",
    columns: [
      { name: "content_id", definition: "TEXT" },
      { name: "is_inline", definition: "INTEGER NOT NULL DEFAULT 0" },
      { name: "last_accessed_at", definition: "INTEGER" },
    ],
  },
  {
    table: "sessions",
    columns: [
      { name: "last_seen_at", definition: "INTEGER NOT NULL DEFAULT 0" },
      { name: "user_agent", definition: "TEXT" },
      { name: "ip", definition: "TEXT" },
    ],
  },
  {
    table: "scheduled_sends",
    columns: [
      { name: "kind", definition: "TEXT NOT NULL DEFAULT 'scheduled'" },
      { name: "html_body", definition: "TEXT" },
      { name: "inline_attachments_json", definition: "TEXT NOT NULL DEFAULT '[]'" },
    ],
  },
];

function ensureTableColumns(
  sqlite: Database.Database,
  table: MigratableTable,
  columns: ReadonlyArray<ColumnMigrationSpec>
): void {
  const existingCols = new Set(
    (sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(
      (c) => c.name
    )
  );

  for (const col of columns) {
    if (!existingCols.has(col.name)) {
      sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${col.name} ${col.definition}`);
    }
  }
}

function bootstrapSchema(sqlite: Database.Database): void {
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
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
      remote_folders_json TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS folders (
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

    CREATE TABLE IF NOT EXISTS messages (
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

    CREATE TABLE IF NOT EXISTS attachments (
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

    CREATE TABLE IF NOT EXISTS sessions (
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

    CREATE TABLE IF NOT EXISTS contacts (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL DEFAULT '',
      account_id TEXT,
      hit_count INTEGER NOT NULL DEFAULT 1,
      last_used_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS mail_rules (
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

    CREATE TABLE IF NOT EXISTS scheduled_sends (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      send_at INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      kind TEXT NOT NULL DEFAULT 'scheduled',
      html_body TEXT,
      inline_attachments_json TEXT NOT NULL DEFAULT '[]',
      error_message TEXT,
      retry_count INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notification_channels (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      provider TEXT NOT NULL,
      encrypted_config TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      filters_json TEXT NOT NULL DEFAULT '{}',
      last_status TEXT,
      last_error TEXT,
      last_notified_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS auth_audit_logs (
      id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      username TEXT,
      ip TEXT,
      user_agent TEXT,
      detail TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);

  // Safe, idempotent additive column migration before creating indexes that reference v2 columns
  sqlite.transaction(() => {
    for (const entry of TABLE_COLUMN_MIGRATIONS) {
      ensureTableColumns(sqlite, entry.table, entry.columns);
    }

    sqlite.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS accounts_email_idx ON accounts(email);

      CREATE UNIQUE INDEX IF NOT EXISTS folders_account_path_idx ON folders(account_id, remote_path);
      CREATE INDEX IF NOT EXISTS folders_account_role_idx ON folders(account_id, role);

      CREATE UNIQUE INDEX IF NOT EXISTS messages_account_folder_uid_idx ON messages(account_id, remote_folder, imap_uid);
      CREATE INDEX IF NOT EXISTS messages_folder_date_idx ON messages(folder_role, date_ms);
      CREATE INDEX IF NOT EXISTS messages_account_folder_date_idx ON messages(account_id, folder_role, date_ms);
      CREATE INDEX IF NOT EXISTS messages_read_folder_idx ON messages(is_read, folder_role);
      CREATE INDEX IF NOT EXISTS messages_starred_date_idx ON messages(is_starred, date_ms);
      CREATE INDEX IF NOT EXISTS messages_msgid_idx ON messages(message_id);
      CREATE INDEX IF NOT EXISTS idx_messages_thread_id ON messages(thread_id);
      CREATE INDEX IF NOT EXISTS idx_messages_snoozed_until ON messages(snoozed_until);

      CREATE INDEX IF NOT EXISTS attachments_message_idx ON attachments(message_id);
      CREATE INDEX IF NOT EXISTS attachments_account_idx ON attachments(account_id);

      CREATE UNIQUE INDEX IF NOT EXISTS sessions_token_hash_idx ON sessions(token_hash);
      CREATE INDEX IF NOT EXISTS sessions_expires_idx ON sessions(expires_at);

      CREATE INDEX IF NOT EXISTS idx_contacts_last_used ON contacts(last_used_at);
      CREATE INDEX IF NOT EXISTS idx_scheduled_sends_due ON scheduled_sends(status, send_at);
      CREATE INDEX IF NOT EXISTS idx_notification_channels_enabled ON notification_channels(enabled);
      CREATE INDEX IF NOT EXISTS idx_auth_audit_created_at ON auth_audit_logs(created_at);
    `);
  })();

  sqlite.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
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
}

export function getDbContext(): DbContext {
  const paths = getStoragePaths();
  if (cachedContext && cachedContext.dbPath === paths.dbPath) {
    return cachedContext;
  }

  if (cachedContext) {
    cachedContext.sqlite.close();
    cachedContext = null;
  }

  fs.mkdirSync(paths.dataDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(paths.attachmentsDir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(paths.dataDir, 0o700);
    fs.chmodSync(paths.attachmentsDir, 0o700);
  } catch {
    // Ignore on filesystems without POSIX chmod support
  }

  const sqlite = new Database(paths.dbPath);
  try {
    fs.chmodSync(paths.dbPath, 0o600);
  } catch {
    // Ignore on filesystems without POSIX chmod support
  }
  bootstrapSchema(sqlite);
  const db = drizzle(sqlite, { schema });

  cachedContext = { sqlite, db, dbPath: paths.dbPath };
  if (isDemoMode()) {
    seedDemoDatabase(cachedContext);
  }
  return cachedContext;
}

export function closeDbContext(): void {
  if (cachedContext) {
    cachedContext.sqlite.close();
    cachedContext = null;
  }
}
