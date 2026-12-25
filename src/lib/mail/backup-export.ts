import { asc, desc } from "drizzle-orm";
import { getDbContext } from "@/db";
import { accounts, appSettings, attachments, messages } from "@/db/schema";
import { listAllContacts } from "./contact-service";
import { listRules } from "./rule-service";

function safeParseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export interface BackupExportPayload {
  version: "2.0";
  exportedAt: string;
  exportedAtMs: number;
  accounts: Array<{
    id: string;
    email: string;
    displayName: string;
    provider: string;
    badgeColor: string;
    imapHost: string;
    imapPort: number;
    imapSecurity: string;
    smtpHost: string;
    smtpPort: number;
    smtpSecurity: string;
    username: string;
    enabled: boolean;
    syncWindowDays: number;
    signatureText: string;
    signatureHtml: string;
    authType: string;
    oauthProvider: string | null;
    createdAt: number;
    updatedAt: number;
  }>;
  rules: ReturnType<typeof listRules>;
  contacts: ReturnType<typeof listAllContacts>;
  customFolders: string[];
  messagesMetadata: Array<{
    id: string;
    accountId: string;
    folderRole: string;
    remoteFolder: string;
    imapUid: number | null;
    messageId: string | null;
    inReplyTo: string | null;
    subject: string;
    fromName: string;
    fromAddress: string;
    to: unknown[];
    cc: unknown[];
    snippet: string;
    isRead: boolean;
    isStarred: boolean;
    isArchived: boolean;
    hasAttachments: boolean;
    threadId: string | null;
    snoozedUntil: number | null;
    customFolder: string | null;
    dateMs: number;
    createdAt: number;
    updatedAt: number;
    attachments: Array<{
      id: string;
      filename: string;
      mimeType: string;
      size: number;
      isInline: boolean;
      isBlocked: boolean;
    }>;
  }>;
}

/**
 * Exports non-sensitive account config, rules, contacts, custom folders, and message metadata.
 * Strictly projects only non-secret fields: never touches encryptedSecret, encryptedOauthTokens,
 * passwords, OAuth tokens, or master/session keys.
 */
export function buildNonSensitiveBackupExport(): BackupExportPayload {
  const ctx = getDbContext();
  const now = Date.now();

  // Explicit non-sensitive column projection only
  const safeAccounts = ctx.db
    .select({
      id: accounts.id,
      email: accounts.email,
      displayName: accounts.displayName,
      provider: accounts.provider,
      badgeColor: accounts.badgeColor,
      imapHost: accounts.imapHost,
      imapPort: accounts.imapPort,
      imapSecurity: accounts.imapSecurity,
      smtpHost: accounts.smtpHost,
      smtpPort: accounts.smtpPort,
      smtpSecurity: accounts.smtpSecurity,
      username: accounts.username,
      enabled: accounts.enabled,
      syncWindowDays: accounts.syncWindowDays,
      signatureText: accounts.signatureText,
      signatureHtml: accounts.signatureHtml,
      authType: accounts.authType,
      oauthProvider: accounts.oauthProvider,
      createdAt: accounts.createdAt,
      updatedAt: accounts.updatedAt,
    })
    .from(accounts)
    .orderBy(asc(accounts.createdAt))
    .all();

  const rules = listRules();
  const contactsList = listAllContacts();

  const settingsRow = ctx.db
    .select()
    .from(appSettings)
    .all()
    .find((s) => s.key === "custom_folders");
  const storedFolders = settingsRow ? safeParseJson<string[]>(settingsRow.valueJson, []) : [];

  const msgRows = ctx.db
    .select({
      id: messages.id,
      accountId: messages.accountId,
      folderRole: messages.folderRole,
      remoteFolder: messages.remoteFolder,
      imapUid: messages.imapUid,
      messageId: messages.messageId,
      inReplyTo: messages.inReplyTo,
      subject: messages.subject,
      fromName: messages.fromName,
      fromAddress: messages.fromAddress,
      toJson: messages.toJson,
      ccJson: messages.ccJson,
      snippet: messages.snippet,
      isRead: messages.isRead,
      isStarred: messages.isStarred,
      isArchived: messages.isArchived,
      hasAttachments: messages.hasAttachments,
      threadId: messages.threadId,
      snoozedUntil: messages.snoozedUntil,
      customFolder: messages.customFolder,
      dateMs: messages.dateMs,
      createdAt: messages.createdAt,
      updatedAt: messages.updatedAt,
    })
    .from(messages)
    .orderBy(desc(messages.dateMs))
    .all();

  const attRows = ctx.db
    .select({
      id: attachments.id,
      messageId: attachments.messageId,
      filename: attachments.filename,
      mimeType: attachments.mimeType,
      size: attachments.size,
      isInline: attachments.isInline,
      isBlocked: attachments.isBlocked,
    })
    .from(attachments)
    .all();

  const attByMsg = new Map<
    string,
    Array<{
      id: string;
      filename: string;
      mimeType: string;
      size: number;
      isInline: boolean;
      isBlocked: boolean;
    }>
  >();
  for (const att of attRows) {
    const list = attByMsg.get(att.messageId) ?? [];
    list.push({
      id: att.id,
      filename: att.filename,
      mimeType: att.mimeType,
      size: att.size,
      isInline: att.isInline,
      isBlocked: att.isBlocked,
    });
    attByMsg.set(att.messageId, list);
  }

  const customFolderSet = new Set<string>(
    storedFolders.filter((f): f is string => typeof f === "string" && f.trim().length > 0)
  );
  for (const m of msgRows) {
    if (m.customFolder && m.customFolder.trim()) {
      customFolderSet.add(m.customFolder.trim());
    }
  }

  return {
    version: "2.0",
    exportedAt: new Date(now).toISOString(),
    exportedAtMs: now,
    accounts: safeAccounts,
    rules,
    contacts: contactsList,
    customFolders: Array.from(customFolderSet),
    messagesMetadata: msgRows.map((m) => ({
      id: m.id,
      accountId: m.accountId,
      folderRole: m.folderRole,
      remoteFolder: m.remoteFolder,
      imapUid: m.imapUid,
      messageId: m.messageId,
      inReplyTo: m.inReplyTo,
      subject: m.subject,
      fromName: m.fromName,
      fromAddress: m.fromAddress,
      to: safeParseJson<unknown[]>(m.toJson, []),
      cc: safeParseJson<unknown[]>(m.ccJson, []),
      snippet: m.snippet,
      isRead: m.isRead,
      isStarred: m.isStarred,
      isArchived: m.isArchived,
      hasAttachments: m.hasAttachments,
      threadId: m.threadId,
      snoozedUntil: m.snoozedUntil,
      customFolder: m.customFolder,
      dateMs: m.dateMs,
      createdAt: m.createdAt,
      updatedAt: m.updatedAt,
      attachments: attByMsg.get(m.id) ?? [],
    })),
  };
}
