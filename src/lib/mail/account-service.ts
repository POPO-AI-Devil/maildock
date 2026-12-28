import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getDbContext } from "@/db";
import { accounts, attachments, folders, messages, type AccountRow } from "@/db/schema";
import { deleteAccountFts } from "@/db/search";
import {
  getPresetById,
  type AccountBadgeColorKey,
  type MailProviderId,
  type SecurityMode,
} from "@/lib/presets";
import { getStoragePaths } from "@/lib/security/config-isolation";
import { encryptSecret } from "@/lib/security/crypto";
import { sanitizeEmailHtml } from "@/lib/security/email-sanitizer";
import { assertSafeHostLiteral, validateMailPort } from "@/lib/security/ssrf";
import type { RemoteFolderMeta } from "@/lib/v22-types";
import { resolveAccountConfigFromPreset } from "./providers";

const securityModeSchema = z.enum(["tls", "starttls", "plain"]);
const providerSchema = z.enum([
  "163",
  "gmail",
  "qq",
  "icloud",
  "outlook",
  "tencent_exmail",
  "alibaba_exmail",
  "fastmail",
  "proton_bridge",
  "yahoo",
  "zoho",
  "migadu",
  "gmx",
  "custom",
]);
const badgeColorSchema = z.enum(["emerald", "coral", "sky", "amber", "violet", "cyan", "slate"]);
export const ALLOWED_SYNC_WINDOW_DAYS = [0, 30, 90, 365] as const;
export type SyncWindowDays = (typeof ALLOWED_SYNC_WINDOW_DAYS)[number];
const syncWindowDaysSchema = z
  .number()
  .int()
  .refine((v): v is SyncWindowDays => v === 0 || v === 30 || v === 90 || v === 365, {
    message: "首次同步窗口仅支持 30、90、365 天或 0（全部）",
  });

const noControlChars = (val: string) => !/[\r\n\0]/.test(val);
const noNullByte = (val: string) => !val.includes("\0");

export const createAccountSchema = z.object({
  provider: providerSchema,
  email: z.string().trim().email("请输入有效的邮箱地址").max(254),
  displayName: z.string().trim().max(100).refine(noControlChars, "显示名称包含非法控制字符").optional(),
  username: z.string().trim().max(254).refine(noControlChars, "用户名包含非法控制字符").optional(),
  secret: z.string().min(1, "请输入邮箱授权码或密码").max(512).refine(noControlChars, "授权码包含非法控制字符"),
  badgeColor: badgeColorSchema.optional(),
  syncWindowDays: syncWindowDaysSchema.optional(),
  signatureText: z.string().max(10000).refine(noNullByte, "签名包含非法控制字符").optional(),
  signatureHtml: z.string().max(50000).refine(noNullByte, "签名包含非法控制字符").optional(),
  imapHost: z.string().trim().max(255).optional(),
  imapPort: z.coerce.number().int().min(1).max(65535).optional(),
  imapSecurity: securityModeSchema.optional(),
  smtpHost: z.string().trim().max(255).optional(),
  smtpPort: z.coerce.number().int().min(1).max(65535).optional(),
  smtpSecurity: securityModeSchema.optional(),
  verifyConnection: z.boolean().optional(),
});

export const updateAccountSchema = z.object({
  displayName: z.string().trim().min(1).max(100).refine(noControlChars, "显示名称包含非法控制字符").optional(),
  username: z.string().trim().min(1).max(254).refine(noControlChars, "用户名包含非法控制字符").optional(),
  secret: z.string().min(1).max(512).refine(noControlChars, "授权码包含非法控制字符").optional(),
  badgeColor: badgeColorSchema.optional(),
  syncWindowDays: syncWindowDaysSchema.optional(),
  signatureText: z.string().max(10000).refine(noNullByte, "签名包含非法控制字符").optional(),
  signatureHtml: z.string().max(50000).refine(noNullByte, "签名包含非法控制字符").optional(),
  imapHost: z.string().trim().min(1).max(255).optional(),
  imapPort: z.coerce.number().int().min(1).max(65535).optional(),
  imapSecurity: securityModeSchema.optional(),
  smtpHost: z.string().trim().min(1).max(255).optional(),
  smtpPort: z.coerce.number().int().min(1).max(65535).optional(),
  smtpSecurity: securityModeSchema.optional(),
  enabled: z.boolean().optional(),
});

export interface PublicAccountDto {
  id: string;
  email: string;
  displayName: string;
  provider: MailProviderId;
  badgeColor: AccountBadgeColorKey;
  imapHost: string;
  imapPort: number;
  imapSecurity: SecurityMode;
  smtpHost: string;
  smtpPort: number;
  smtpSecurity: SecurityMode;
  username: string;
  hasSecret: boolean;
  enabled: boolean;
  syncStatus: string;
  lastSyncedAt: number | null;
  lastError: string | null;
  syncWindowDays: number;
  signatureText: string;
  signatureHtml: string;
  remoteFolders: RemoteFolderMeta[];
  unreadCount: number;
  createdAt: number;
  updatedAt: number;
}

function parseRemoteFoldersJson(raw: string | null | undefined): RemoteFolderMeta[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: RemoteFolderMeta[] = [];
    for (const item of parsed) {
      if (
        item &&
        typeof item === "object" &&
        typeof (item as RemoteFolderMeta).path === "string" &&
        typeof (item as RemoteFolderMeta).name === "string"
      ) {
        out.push({
          path: (item as RemoteFolderMeta).path,
          name: (item as RemoteFolderMeta).name,
          role: typeof (item as RemoteFolderMeta).role === "string" ? (item as RemoteFolderMeta).role : null,
          ...(typeof (item as RemoteFolderMeta).delimiter === "string"
            ? { delimiter: (item as RemoteFolderMeta).delimiter }
            : {}),
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

function assertEncryptedTransportUnlessMock(
  imapSecurity: SecurityMode,
  smtpSecurity: SecurityMode,
  allowMock: boolean
): void {
  if (!allowMock && (imapSecurity === "plain" || smtpSecurity === "plain")) {
    throw new Error("出于凭据安全考虑，生产环境仅允许使用 TLS 或 STARTTLS 加密连接。");
  }
}

export function toPublicAccountDto(row: AccountRow, unreadCount = 0): PublicAccountDto {
  const defaultColor = getPresetById(row.provider).defaultColorKey;
  const color = (row.badgeColor || defaultColor) as AccountBadgeColorKey;
  return {
    id: row.id,
    email: row.email,
    displayName: row.displayName,
    provider: row.provider as MailProviderId,
    badgeColor: color,
    imapHost: row.imapHost,
    imapPort: row.imapPort,
    imapSecurity: row.imapSecurity as SecurityMode,
    smtpHost: row.smtpHost,
    smtpPort: row.smtpPort,
    smtpSecurity: row.smtpSecurity as SecurityMode,
    username: row.username,
    hasSecret: Boolean(row.encryptedSecret),
    enabled: row.enabled,
    syncStatus: row.syncStatus,
    lastSyncedAt: row.lastSyncedAt,
    lastError: row.lastError,
    syncWindowDays: row.syncWindowDays ?? 90,
    signatureText: row.signatureText ?? "",
    signatureHtml: row.signatureHtml ?? "",
    remoteFolders: parseRemoteFoldersJson(row.remoteFoldersJson),
    unreadCount,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function listAccounts(): PublicAccountDto[] {
  const ctx = getDbContext();
  const rows = ctx.db.select().from(accounts).orderBy(asc(accounts.createdAt)).all();
  const unreadRows = ctx.db
    .select({
      accountId: messages.accountId,
      cnt: sql<number>`COUNT(*)`,
    })
    .from(messages)
    .where(and(eq(messages.isRead, false), eq(messages.folderRole, "inbox")))
    .groupBy(messages.accountId)
    .all();

  const unreadMap = new Map(unreadRows.map((r) => [r.accountId, Number(r.cnt)]));
  return rows.map((row) => toPublicAccountDto(row, unreadMap.get(row.id) ?? 0));
}

export function getAccountById(id: string): AccountRow | undefined {
  const ctx = getDbContext();
  return ctx.db.select().from(accounts).where(eq(accounts.id, id)).get();
}

export function validateNewAccountInput(
  rawInput: z.infer<typeof createAccountSchema>,
  options: { allowLoopbackMock?: boolean } = {}
) {
  const parsed = createAccountSchema.parse(rawInput);
  const allowMock = Boolean(
    options.allowLoopbackMock || process.env.MAILDOCK_ALLOW_LOCAL_MOCK_MAIL === "1"
  );

  const resolved = resolveAccountConfigFromPreset({
    provider: parsed.provider,
    email: parsed.email,
    displayName: parsed.displayName,
    username: parsed.username,
    imapHost: parsed.imapHost,
    imapPort: parsed.imapPort,
    imapSecurity: parsed.imapSecurity,
    smtpHost: parsed.smtpHost,
    smtpPort: parsed.smtpPort,
    smtpSecurity: parsed.smtpSecurity,
  });

  if (!resolved.imapHost || !resolved.smtpHost) {
    throw new Error("请填写完整的 IMAP 与 SMTP 服务器主机名。");
  }

  assertEncryptedTransportUnlessMock(resolved.imapSecurity, resolved.smtpSecurity, allowMock);
  validateMailPort(resolved.imapPort, { allowLoopbackMock: allowMock, purpose: "imap" });
  validateMailPort(resolved.smtpPort, { allowLoopbackMock: allowMock, purpose: "smtp" });
  assertSafeHostLiteral(resolved.imapHost, { allowLoopbackMock: allowMock, purpose: "imap" });
  assertSafeHostLiteral(resolved.smtpHost, { allowLoopbackMock: allowMock, purpose: "smtp" });

  const ctx = getDbContext();
  const existing = ctx.db.select().from(accounts).where(eq(accounts.email, resolved.email)).get();
  if (existing) {
    throw new Error(`邮箱账号 ${resolved.email} 已存在，请勿重复添加。`);
  }

  const badgeColor = parsed.badgeColor ?? resolved.preset.defaultColorKey;

  return { parsed, resolved, badgeColor };
}

export function createAccount(
  rawInput: z.infer<typeof createAccountSchema>,
  options: { allowLoopbackMock?: boolean } = {}
): PublicAccountDto {
  const { parsed, resolved, badgeColor } = validateNewAccountInput(rawInput, options);
  const ctx = getDbContext();

  const id = crypto.randomUUID();
  const now = Date.now();
  const encryptedSecret = encryptSecret(parsed.secret, `account:${id}:secret`);

  const signatureText = parsed.signatureText ?? "";
  const signatureHtml = parsed.signatureHtml
    ? sanitizeEmailHtml(parsed.signatureHtml, { allowRemoteImages: false }).html
    : "";

  const row: AccountRow = {
    id,
    email: resolved.email,
    displayName: resolved.displayName,
    provider: resolved.provider,
    imapHost: resolved.imapHost,
    imapPort: resolved.imapPort,
    imapSecurity: resolved.imapSecurity,
    smtpHost: resolved.smtpHost,
    smtpPort: resolved.smtpPort,
    smtpSecurity: resolved.smtpSecurity,
    username: resolved.username,
    encryptedSecret,
    badgeColor,
    enabled: true,
    syncStatus: "idle",
    lastSyncedAt: null,
    lastError: null,
    syncWindowDays: parsed.syncWindowDays ?? 90,
    signatureHtml,
    signatureText,
    authType: "password",
    oauthProvider: null,
    encryptedOauthTokens: null,
    remoteFoldersJson: "[]",
    createdAt: now,
    updatedAt: now,
  };

  ctx.db.insert(accounts).values(row).run();
  return toPublicAccountDto(row, 0);
}

export function updateAccount(
  id: string,
  rawInput: z.infer<typeof updateAccountSchema>,
  options: { allowLoopbackMock?: boolean } = {}
): PublicAccountDto {
  const parsed = updateAccountSchema.parse(rawInput);
  const allowMock = Boolean(
    options.allowLoopbackMock || process.env.MAILDOCK_ALLOW_LOCAL_MOCK_MAIL === "1"
  );

  const ctx = getDbContext();
  const existing = ctx.db.select().from(accounts).where(eq(accounts.id, id)).get();
  if (!existing) {
    throw new Error("账号不存在");
  }

  const nextImapHost = parsed.imapHost ?? existing.imapHost;
  const nextImapPort = parsed.imapPort ?? existing.imapPort;
  const nextImapSec = (parsed.imapSecurity ?? existing.imapSecurity) as SecurityMode;
  const nextSmtpHost = parsed.smtpHost ?? existing.smtpHost;
  const nextSmtpPort = parsed.smtpPort ?? existing.smtpPort;
  const nextSmtpSec = (parsed.smtpSecurity ?? existing.smtpSecurity) as SecurityMode;

  assertEncryptedTransportUnlessMock(nextImapSec, nextSmtpSec, allowMock);
  validateMailPort(nextImapPort, { allowLoopbackMock: allowMock, purpose: "imap" });
  validateMailPort(nextSmtpPort, { allowLoopbackMock: allowMock, purpose: "smtp" });
  assertSafeHostLiteral(nextImapHost, { allowLoopbackMock: allowMock, purpose: "imap" });
  assertSafeHostLiteral(nextSmtpHost, { allowLoopbackMock: allowMock, purpose: "smtp" });

  const nextSecret = parsed.secret
    ? encryptSecret(parsed.secret, `account:${id}:secret`)
    : existing.encryptedSecret;

  const nextSignatureText =
    parsed.signatureText !== undefined ? parsed.signatureText : existing.signatureText;
  const nextSignatureHtml =
    parsed.signatureHtml !== undefined
      ? parsed.signatureHtml
        ? sanitizeEmailHtml(parsed.signatureHtml, { allowRemoteImages: false }).html
        : ""
      : existing.signatureHtml;

  const now = Date.now();
  ctx.db
    .update(accounts)
    .set({
      displayName: parsed.displayName ?? existing.displayName,
      username: parsed.username ?? existing.username,
      badgeColor: parsed.badgeColor ?? existing.badgeColor,
      signatureText: nextSignatureText,
      signatureHtml: nextSignatureHtml,
      imapHost: nextImapHost,
      imapPort: nextImapPort,
      imapSecurity: nextImapSec,
      smtpHost: nextSmtpHost,
      smtpPort: nextSmtpPort,
      smtpSecurity: nextSmtpSec,
      encryptedSecret: nextSecret,
      syncWindowDays: parsed.syncWindowDays ?? existing.syncWindowDays,
      enabled: parsed.enabled ?? existing.enabled,
      updatedAt: now,
    })
    .where(eq(accounts.id, id))
    .run();

  const updated = ctx.db.select().from(accounts).where(eq(accounts.id, id)).get()!;
  return toPublicAccountDto(updated, 0);
}

export function deleteAccount(id: string): { deleted: boolean } {
  const ctx = getDbContext();
  const existing = ctx.db.select().from(accounts).where(eq(accounts.id, id)).get();
  if (!existing) {
    return { deleted: false };
  }

  const attRows = ctx.db
    .select({ storageKey: attachments.storageKey })
    .from(attachments)
    .where(eq(attachments.accountId, id))
    .all();

  ctx.sqlite.transaction(() => {
    deleteAccountFts(ctx, id);
    ctx.db.delete(folders).where(eq(folders.accountId, id)).run();
    ctx.db.delete(accounts).where(eq(accounts.id, id)).run();
  })();

  const { attachmentsDir } = getStoragePaths();
  for (const row of attRows) {
    if (!row.storageKey) continue;
    const fullPath = path.join(attachmentsDir, path.basename(row.storageKey));
    if (fs.existsSync(fullPath)) {
      try {
        fs.unlinkSync(fullPath);
      } catch {
        // Ignore cleanup failure
      }
    }
  }

  return { deleted: true };
}
