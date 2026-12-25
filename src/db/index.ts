import fs from "node:fs";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema";
import { getStoragePaths } from "@/lib/security/config-isolation";

export interface DbContext {
  sqlite: Database.Database;
  db: BetterSQLite3Database<typeof schema>;
  dbPath: string;
}

let cachedContext: DbContext | null = null;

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
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS accounts_email_idx ON accounts(email);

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
    CREATE UNIQUE INDEX IF NOT EXISTS folders_account_path_idx ON folders(account_id, remote_path);
    CREATE INDEX IF NOT EXISTS folders_account_role_idx ON folders(account_id, role);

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
      date_ms INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS messages_account_folder_uid_idx ON messages(account_id, remote_folder, imap_uid);
    CREATE INDEX IF NOT EXISTS messages_folder_date_idx ON messages(folder_role, date_ms);
    CREATE INDEX IF NOT EXISTS messages_account_folder_date_idx ON messages(account_id, folder_role, date_ms);
    CREATE INDEX IF NOT EXISTS messages_read_folder_idx ON messages(is_read, folder_role);
    CREATE INDEX IF NOT EXISTS messages_starred_date_idx ON messages(is_starred, date_ms);
    CREATE INDEX IF NOT EXISTS messages_msgid_idx ON messages(message_id);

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
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS attachments_message_idx ON attachments(message_id);
    CREATE INDEX IF NOT EXISTS attachments_account_idx ON attachments(account_id);

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL,
      username TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      revoked_at INTEGER
    );
    CREATE UNIQUE INDEX IF NOT EXISTS sessions_token_hash_idx ON sessions(token_hash);
    CREATE INDEX IF NOT EXISTS sessions_expires_idx ON sessions(expires_at);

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

  // Safe additive migration for pre-existing local SQLite databases
  const cols = sqlite.prepare("PRAGMA table_info(accounts)").all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === "badge_color")) {
    sqlite.exec("ALTER TABLE accounts ADD COLUMN badge_color TEXT NOT NULL DEFAULT 'slate'");
  }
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
  return cachedContext;
}

export function closeDbContext(): void {
  if (cachedContext) {
    cachedContext.sqlite.close();
    cachedContext = null;
  }
}
