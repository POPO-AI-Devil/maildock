import {
  sqliteTable,
  text,
  integer,
  uniqueIndex,
  index,
} from "drizzle-orm/sqlite-core";

export const accounts = sqliteTable(
  "accounts",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull(),
    displayName: text("display_name").notNull(),
    provider: text("provider").notNull(), // qq | 163 | gmail | icloud | custom
    imapHost: text("imap_host").notNull(),
    imapPort: integer("imap_port").notNull(),
    imapSecurity: text("imap_security").notNull(), // tls | starttls | plain
    smtpHost: text("smtp_host").notNull(),
    smtpPort: integer("smtp_port").notNull(),
    smtpSecurity: text("smtp_security").notNull(), // tls | starttls | plain
    username: text("username").notNull(),
    encryptedSecret: text("encrypted_secret").notNull(),
    badgeColor: text("badge_color").notNull().default("slate"),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    syncStatus: text("sync_status").notNull().default("idle"), // idle | syncing | error
    lastSyncedAt: integer("last_synced_at"),
    lastError: text("last_error"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [uniqueIndex("accounts_email_idx").on(table.email)]
);

export const folders = sqliteTable(
  "folders",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    remotePath: text("remote_path").notNull(),
    rawPath: text("raw_path").notNull(),
    role: text("role").notNull(), // inbox | sent | drafts | trash | junk | starred | all | archive | custom
    specialUse: text("special_use"),
    delimiter: text("delimiter").notNull().default("/"),
    uidValidity: integer("uid_validity").notNull().default(0),
    lastUid: integer("last_uid").notNull().default(0),
    highestModseq: text("highest_modseq"),
    totalMessages: integer("total_messages").notNull().default(0),
    unreadMessages: integer("unread_messages").notNull().default(0),
    lastSyncedAt: integer("last_synced_at"),
  },
  (table) => [
    uniqueIndex("folders_account_path_idx").on(table.accountId, table.remotePath),
    index("folders_account_role_idx").on(table.accountId, table.role),
  ]
);

export const messages = sqliteTable(
  "messages",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    folderRole: text("folder_role").notNull().default("inbox"),
    remoteFolder: text("remote_folder").notNull().default("INBOX"),
    imapUid: integer("imap_uid"),
    messageId: text("message_id"),
    inReplyTo: text("in_reply_to"),
    referencesHeader: text("references_header"),
    subject: text("subject").notNull().default("(无主题)"),
    fromName: text("from_name").notNull().default(""),
    fromAddress: text("from_address").notNull().default(""),
    toJson: text("to_json").notNull().default("[]"),
    ccJson: text("cc_json").notNull().default("[]"),
    snippet: text("snippet").notNull().default(""),
    textBody: text("text_body").notNull().default(""),
    rawHtmlBody: text("raw_html_body"),
    isRead: integer("is_read", { mode: "boolean" }).notNull().default(false),
    isStarred: integer("is_starred", { mode: "boolean" }).notNull().default(false),
    isArchived: integer("is_archived", { mode: "boolean" }).notNull().default(false),
    hasAttachments: integer("has_attachments", { mode: "boolean" }).notNull().default(false),
    dateMs: integer("date_ms").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("messages_account_folder_uid_idx").on(
      table.accountId,
      table.remoteFolder,
      table.imapUid
    ),
    index("messages_folder_date_idx").on(table.folderRole, table.dateMs),
    index("messages_account_folder_date_idx").on(
      table.accountId,
      table.folderRole,
      table.dateMs
    ),
    index("messages_read_folder_idx").on(table.isRead, table.folderRole),
    index("messages_starred_date_idx").on(table.isStarred, table.dateMs),
    index("messages_msgid_idx").on(table.messageId),
  ]
);

export const attachments = sqliteTable(
  "attachments",
  {
    id: text("id").primaryKey(),
    messageId: text("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    filename: text("filename").notNull(),
    mimeType: text("mime_type").notNull(),
    size: integer("size").notNull(),
    contentId: text("content_id"),
    isInline: integer("is_inline", { mode: "boolean" }).notNull().default(false),
    isBlocked: integer("is_blocked", { mode: "boolean" }).notNull().default(false),
    blockReason: text("block_reason"),
    storageKey: text("storage_key"),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    index("attachments_message_idx").on(table.messageId),
    index("attachments_account_idx").on(table.accountId),
  ]
);

export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    tokenHash: text("token_hash").notNull(),
    username: text("username").notNull(),
    createdAt: integer("created_at").notNull(),
    lastSeenAt: integer("last_seen_at").notNull(),
    expiresAt: integer("expires_at").notNull(),
    revokedAt: integer("revoked_at"),
  },
  (table) => [
    uniqueIndex("sessions_token_hash_idx").on(table.tokenHash),
    index("sessions_expires_idx").on(table.expiresAt),
  ]
);

export type AccountRow = typeof accounts.$inferSelect;
export type NewAccountRow = typeof accounts.$inferInsert;
export type FolderRow = typeof folders.$inferSelect;
export type MessageRow = typeof messages.$inferSelect;
export type AttachmentRow = typeof attachments.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
