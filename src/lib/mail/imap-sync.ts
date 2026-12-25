import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { and, desc, eq } from "drizzle-orm";
import { ImapFlow } from "imapflow";
import { getDbContext, type DbContext } from "@/db";
import { accounts, attachments, folders, messages, type AccountRow } from "@/db/schema";
import { deleteMessageFts, updateMessageFtsFolderRole, upsertMessageFts } from "@/db/search";
import { logger, redactString } from "@/lib/logger";
import { getStoragePaths, SecurityConfigError } from "@/lib/security/config-isolation";
import { decryptSecret } from "@/lib/security/crypto";
import { getValidOAuthAccessToken, OAuthError } from "@/lib/security/oauth";
import { resolveAndPinHost, SsrfBlockedError } from "@/lib/security/ssrf";
import { upsertContactsFromAddresses } from "./contact-service";
import { parseRawEmail } from "./parser";
import { applyRulesToMessage, listRules, precompileRulesRegexCache } from "./rule-service";
import { evictAttachmentsLruIfNeeded } from "./storage-service";
import { resolveThreadIdForInsert } from "./threading";
import {
  buildImapClientInfo,
  isGmailAccount,
  isNeteaseAccount,
  mapRemoteFolderToRole,
  type FolderRole,
} from "./providers";

export interface SyncAccountOptions {
  maxInitialMessages?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  allowLoopbackMock?: boolean;
  tlsExtraCa?: string;
  foldersToSyncRoles?: FolderRole[];
  syncWindowDays?: number;
  loadOlder?: boolean;
  olderWindowDays?: number;
  olderBatchSize?: number;
}

export interface SyncFolderReport {
  remotePath: string;
  role: FolderRole;
  fetchedCount: number;
  lastUid: number;
  uidValidity: number;
}

export interface SyncAccountResult {
  accountId: string;
  email: string;
  syncedMessages: number;
  folders: SyncFolderReport[];
}

const inFlightAccountSyncs = new Map<string, Promise<SyncAccountResult>>();

function loadExtraCa(tlsExtraCa?: string): string | undefined {
  if (tlsExtraCa) return tlsExtraCa;
  const caPath = process.env.MAILDOCK_EXTRA_CA_CERT?.trim();
  if (caPath && fs.existsSync(caPath)) {
    return fs.readFileSync(caPath, "utf8");
  }
  return undefined;
}

export function isRetryableImapError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  if (err instanceof SsrfBlockedError || err instanceof OAuthError) return false;

  const anyErr = err as {
    authenticationFailed?: boolean;
    responseStatus?: string;
    responseText?: string;
    code?: string;
    message?: string;
  };

  if (anyErr.authenticationFailed) return false;
  const msg = `${anyErr.message || ""} ${anyErr.responseText || ""}`.toLowerCase();
  if (
    msg.includes("authenticationfailed") ||
    msg.includes("invalid credentials") ||
    msg.includes("unsafe login") ||
    msg.includes("certificate") ||
    msg.includes("ssrf")
  ) {
    return false;
  }

  const code = (anyErr.code || "").toUpperCase();
  if (
    code === "ECONNRESET" ||
    code === "ECONNABORTED" ||
    code === "ETIMEDOUT" ||
    code === "EPIPE" ||
    code === "EAI_AGAIN" ||
    code === "ENOTFOUND" ||
    code === "ECONNREFUSED" ||
    code === "CONNECT_TIMEOUT" ||
    code === "NOCONNECTION" ||
    code === "ECONNECTIONCLOSED"
  ) {
    return true;
  }

  if (
    msg.includes("timeout") ||
    msg.includes("connection closed") ||
    msg.includes("unexpected close") ||
    msg.includes("socket hang up") ||
    msg.includes("socket") ||
    msg.includes("tryagain") ||
    msg.includes("temporary")
  ) {
    return true;
  }

  return false;
}

export function formatSafeImapError(err: unknown): string {
  if (
    err instanceof SsrfBlockedError ||
    err instanceof SecurityConfigError ||
    err instanceof OAuthError
  ) {
    return redactString(err.message);
  }
  const anyErr = err as {
    authenticationFailed?: boolean;
    responseText?: string;
    code?: string;
    message?: string;
  };
  const combined = redactString(`${anyErr?.message || ""} ${anyErr?.responseText || ""}`);

  if (/unsafe login/i.test(combined)) {
    return "网易邮箱拒绝登录（Unsafe Login）：请确认已发送 IMAP ID 且已使用客户端授权码。";
  }
  if (anyErr?.authenticationFailed || /auth/i.test(anyErr?.code || "")) {
    return "邮箱认证失败：请检查账号名及邮箱授权码（非登录密码）是否正确。";
  }
  if (anyErr?.code === "ETIMEDOUT" || anyErr?.code === "CONNECT_TIMEOUT") {
    return "连接邮件服务器超时，请检查主机地址、端口与网络连通性。";
  }
  if (anyErr?.code === "ECONNREFUSED") {
    return "邮件服务器拒绝连接，请检查端口与加密方式设置。";
  }
  if (/starttls/i.test(combined)) {
    return "IMAP 服务器不支持 STARTTLS 安全升级，已拒绝明文降级连接。";
  }
  return combined.trim().slice(0, 200) || "同步邮件时发生未知网络或协议错误。";
}

export function buildImapTransportOptions(
  imapSecurity: string,
  allowLoopbackMock: boolean
): { secure: boolean; doSTARTTLS?: boolean } {
  if (imapSecurity === "tls") {
    return { secure: true };
  }
  if (imapSecurity === "starttls") {
    return { secure: false, doSTARTTLS: true };
  }
  if (imapSecurity === "plain") {
    if (!allowLoopbackMock) {
      throw new SecurityConfigError(
        "INSECURE_TRANSPORT",
        "非本地模拟模式下禁止使用明文 IMAP 连接，请改用 TLS 或 STARTTLS。"
      );
    }
    return { secure: false, doSTARTTLS: false };
  }
  throw new SecurityConfigError("INSECURE_TRANSPORT", `不支持的 IMAP 加密方式：${imapSecurity}`);
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export async function withRetry<T>(
  operation: () => Promise<T>,
  options: { maxAttempts?: number; baseDelayMs?: number } = {}
): Promise<T> {
  const maxAttempts = Math.max(1, options.maxAttempts ?? 3);
  const baseDelayMs = Math.max(10, options.baseDelayMs ?? 300);

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      if (attempt >= maxAttempts || !isRetryableImapError(err)) {
        throw err;
      }
      const jitter = Math.floor(Math.random() * Math.max(5, Math.floor(baseDelayMs * 0.3)));
      const delay = baseDelayMs * Math.pow(2, attempt - 1) + jitter;
      await sleep(delay);
    }
  }
  throw lastError;
}

export type ImapAuthConfig =
  | { user: string; pass: string }
  | { user: string; accessToken: string };

/**
 * Builds ImapFlow auth configuration for either XOAUTH2 or standard password login.
 */
export function buildImapAuthConfig(params: {
  authType?: string;
  email: string;
  username: string;
  secret?: string;
  accessToken?: string;
}): ImapAuthConfig {
  if (params.accessToken || params.authType === "oauth2") {
    if (!params.accessToken) {
      throw new OAuthError("缺少有效的 OAuth2 访问令牌。", 400, "OAUTH_NOT_BOUND");
    }
    return {
      user: params.email,
      accessToken: params.accessToken,
    };
  }
  return {
    user: params.username,
    pass: params.secret ?? "",
  };
}

export async function createConfiguredImapClientWithSecret(
  params: {
    provider: string;
    email: string;
    imapHost: string;
    imapPort: number;
    imapSecurity: string;
    username: string;
    secret?: string;
    accessToken?: string;
    authType?: string;
  },
  options: { allowLoopbackMock?: boolean; tlsExtraCa?: string; verifyOnly?: boolean } = {}
): Promise<ImapFlow> {
  const allowMock = Boolean(
    options.allowLoopbackMock || process.env.MAILDOCK_ALLOW_LOCAL_MOCK_MAIL === "1"
  );
  const transportOpts = buildImapTransportOptions(params.imapSecurity, allowMock);
  const auth = buildImapAuthConfig({
    authType: params.authType,
    email: params.email,
    username: params.username,
    secret: params.secret,
    accessToken: params.accessToken,
  });

  const pinned = await resolveAndPinHost(params.imapHost, params.imapPort, {
    allowLoopbackMock: options.allowLoopbackMock,
    purpose: "imap",
  });
  const extraCa = loadExtraCa(options.tlsExtraCa);
  const servername = net.isIP(pinned.host) ? undefined : pinned.host;

  const client = new ImapFlow({
    host: pinned.addresses[0]!.address,
    port: params.imapPort,
    ...transportOpts,
    ...(servername ? { servername } : {}),
    auth,
    clientInfo: buildImapClientInfo(params.provider),
    logger: false,
    disableAutoIdle: true,
    connectionTimeout: 15000,
    greetingTimeout: 10000,
    socketTimeout: 30000,
    verifyOnly: options.verifyOnly,
    includeMailboxes: options.verifyOnly,
    tls: {
      ...(servername ? { servername } : {}),
      rejectUnauthorized: true,
      minVersion: "TLSv1.2",
      ...(extraCa ? { ca: extraCa } : {}),
    },
  });

  return client;
}

async function resolveImapCredentialsForAccount(account: AccountRow): Promise<{
  provider: string;
  email: string;
  imapHost: string;
  imapPort: number;
  imapSecurity: string;
  username: string;
  authType: string;
  secret?: string;
  accessToken?: string;
}> {
  if (account.authType === "oauth2") {
    const tokenInfo = await getValidOAuthAccessToken(account.id);
    return {
      provider: account.provider,
      email: account.email,
      imapHost: account.imapHost,
      imapPort: account.imapPort,
      imapSecurity: account.imapSecurity,
      username: account.email,
      authType: "oauth2",
      accessToken: tokenInfo.accessToken,
    };
  }
  const secret = decryptSecret(account.encryptedSecret, `account:${account.id}:secret`);
  return {
    provider: account.provider,
    email: account.email,
    imapHost: account.imapHost,
    imapPort: account.imapPort,
    imapSecurity: account.imapSecurity,
    username: account.username,
    authType: "password",
    secret,
  };
}

export async function createConfiguredImapClient(
  account: AccountRow,
  options: { allowLoopbackMock?: boolean; tlsExtraCa?: string; verifyOnly?: boolean } = {}
): Promise<ImapFlow> {
  const creds = await resolveImapCredentialsForAccount(account);
  return createConfiguredImapClientWithSecret(creds, options);
}

async function ensurePostAuthImapId(
  client: ImapFlow,
  account: { provider: string; imapHost: string; email: string }
): Promise<void> {
  // NetEase 163/126 servers often mandate RFC 2971 ID after LOGIN prior to SELECT
  if (isNeteaseAccount(account.provider, account.imapHost, account.email)) {
    if (client.capabilities.has("ID")) {
      try {
        const runnable = client as unknown as {
          run: (cmd: string, payload?: Record<string, string>) => Promise<unknown>;
        };
        await runnable.run("ID", buildImapClientInfo(account.provider));
      } catch {
        // Non-fatal if already sent or rejected
      }
    }
  }
}

export async function verifyImapCredentials(
  params: {
    provider: string;
    email: string;
    imapHost: string;
    imapPort: number;
    imapSecurity: string;
    username: string;
    secret?: string;
    accessToken?: string;
    authType?: string;
  },
  options: { allowLoopbackMock?: boolean; tlsExtraCa?: string } = {}
): Promise<{
  ok: boolean;
  foldersCount: number;
  mappedFolders: Array<{ remotePath: string; decodedPath: string; role: FolderRole }>;
}> {
  const client = await createConfiguredImapClientWithSecret(params, {
    allowLoopbackMock: options.allowLoopbackMock,
    tlsExtraCa: options.tlsExtraCa,
    verifyOnly: false,
  });

  try {
    await client.connect();
    await ensurePostAuthImapId(client, params);
    const list = await client.list();
    const mappedFolders = list.map((mb) => {
      const m = mapRemoteFolderToRole({
        provider: params.provider,
        remotePath: mb.path,
        specialUse: mb.specialUse,
      });
      return {
        remotePath: m.remotePath,
        decodedPath: m.decodedPath,
        role: m.role,
      };
    });
    return {
      ok: true,
      foldersCount: mappedFolders.length,
      mappedFolders,
    };
  } finally {
    try {
      await client.logout();
    } catch {
      client.close();
    }
  }
}

export async function testImapConnection(
  account: AccountRow,
  options: { allowLoopbackMock?: boolean; tlsExtraCa?: string } = {}
): Promise<{
  ok: boolean;
  foldersCount: number;
  mappedFolders: Array<{ remotePath: string; decodedPath: string; role: FolderRole }>;
}> {
  const creds = await resolveImapCredentialsForAccount(account);
  return verifyImapCredentials(creds, options);
}

function removeAttachmentsFiles(storageKeys: Array<string | null>): void {
  const { attachmentsDir } = getStoragePaths();
  for (const key of storageKeys) {
    if (!key) continue;
    const safeKey = path.basename(key);
    const fullPath = path.join(attachmentsDir, safeKey);
    if (fs.existsSync(fullPath)) {
      try {
        fs.unlinkSync(fullPath);
      } catch {
        // Ignore cleanup failure
      }
    }
  }
}

function writeAttachmentFile(content: Buffer): string {
  const { attachmentsDir } = getStoragePaths();
  fs.mkdirSync(attachmentsDir, { recursive: true, mode: 0o700 });
  const storageKey = `${crypto.randomUUID()}.bin`;
  fs.writeFileSync(path.join(attachmentsDir, storageKey), content, { mode: 0o600 });
  return storageKey;
}

function upsertFolderRecord(
  ctx: DbContext,
  accountId: string,
  mapping: ReturnType<typeof mapRemoteFolderToRole>,
  delimiter: string
) {
  const existing = ctx.db
    .select()
    .from(folders)
    .where(and(eq(folders.accountId, accountId), eq(folders.remotePath, mapping.remotePath)))
    .get();

  if (existing) {
    ctx.db
      .update(folders)
      .set({
        rawPath: mapping.rawPath,
        role: mapping.role,
        specialUse: mapping.specialUse,
        delimiter,
      })
      .where(eq(folders.id, existing.id))
      .run();
    return existing;
  }

  const created = {
    id: crypto.randomUUID(),
    accountId,
    remotePath: mapping.remotePath,
    rawPath: mapping.rawPath,
    role: mapping.role,
    specialUse: mapping.specialUse,
    delimiter,
    uidValidity: 0,
    lastUid: 0,
    highestModseq: null,
    totalMessages: 0,
    unreadMessages: 0,
    lastSyncedAt: null,
  };
  ctx.db.insert(folders).values(created).run();
  return created;
}

interface NewlySyncedMessageEntry {
  messageId: string;
  dateMs: number;
  fromName: string;
  fromAddress: string;
  to: Array<{ name: string; address: string }>;
  cc: Array<{ name: string; address: string }>;
}

function runPostSyncAutomation(
  account: AccountRow,
  newlySyncedEntries: NewlySyncedMessageEntry[],
  allowLocalDomain: boolean
): void {
  if (newlySyncedEntries.length === 0) return;

  try {
    const enabledRules = listRules().filter((r) => r.enabled);
    const compiledRegexCache = precompileRulesRegexCache(enabledRules);
    const accountEmailMap = new Map([[account.id, account.email]]);
    for (const entry of newlySyncedEntries) {
      try {
        applyRulesToMessage(entry.messageId, {
          enabledRules,
          accountEmailMap,
          compiledRegexCache,
        });
      } catch (ruleErr) {
        logger.warn("Post-sync rule evaluation failed for message", {
          accountId: account.id,
          messageId: entry.messageId,
          error: redactString(ruleErr instanceof Error ? ruleErr.message : String(ruleErr)),
        });
      }
    }
  } catch (rulesErr) {
    logger.warn("Post-sync rules initialization failed", {
      accountId: account.id,
      error: redactString(rulesErr instanceof Error ? rulesErr.message : String(rulesErr)),
    });
  }

  for (const entry of newlySyncedEntries) {
    try {
      const addresses = [
        ...(entry.fromAddress ? [{ name: entry.fromName, address: entry.fromAddress }] : []),
        ...entry.to,
        ...entry.cc,
      ];
      if (addresses.length > 0) {
        upsertContactsFromAddresses(addresses, {
          accountId: account.id,
          usedAt: entry.dateMs,
          allowLocalDomain,
        });
      }
    } catch (contactErr) {
      logger.warn("Post-sync contact aggregation failed for message", {
        accountId: account.id,
        messageId: entry.messageId,
        error: redactString(contactErr instanceof Error ? contactErr.message : String(contactErr)),
      });
    }
  }
}

async function syncSingleFolder(
  ctx: DbContext,
  client: ImapFlow,
  account: AccountRow,
  folderRow: typeof folders.$inferSelect,
  options: SyncAccountOptions
): Promise<SyncFolderReport> {
  const maxInitial = options.maxInitialMessages ?? 100;
  const lock = await client.getMailboxLock(folderRow.remotePath);
  let fetchedCount = 0;
  let finalLastUid = folderRow.lastUid;
  let finalUidValidity = folderRow.uidValidity;
  const newlySyncedEntries: NewlySyncedMessageEntry[] = [];

  try {
    const mailbox = client.mailbox;
    if (!mailbox) {
      return {
        remotePath: folderRow.remotePath,
        role: folderRow.role as FolderRole,
        fetchedCount: 0,
        lastUid: folderRow.lastUid,
        uidValidity: folderRow.uidValidity,
      };
    }

    const currentUidValidity = Number(mailbox.uidValidity || 0);
    let lastUid = folderRow.lastUid;

    if (folderRow.uidValidity !== 0 && currentUidValidity !== 0 && folderRow.uidValidity !== currentUidValidity) {
      // UIDVALIDITY changed: purge old cached UIDs for this folder so incremental sync restarts safely
      const oldMessages = ctx.db
        .select({ id: messages.id })
        .from(messages)
        .where(and(eq(messages.accountId, account.id), eq(messages.remoteFolder, folderRow.remotePath)))
        .all();

      const oldStorageKeys: Array<string | null> = [];
      ctx.sqlite.transaction(() => {
        for (const msg of oldMessages) {
          const atts = ctx.db
            .select({ storageKey: attachments.storageKey })
            .from(attachments)
            .where(eq(attachments.messageId, msg.id))
            .all();
          for (const a of atts) oldStorageKeys.push(a.storageKey);
          deleteMessageFts(ctx, msg.id);
          ctx.db.delete(messages).where(eq(messages.id, msg.id)).run();
        }
        ctx.db
          .update(folders)
          .set({ uidValidity: currentUidValidity, lastUid: 0 })
          .where(eq(folders.id, folderRow.id))
          .run();
      })();
      removeAttachmentsFiles(oldStorageKeys);
      lastUid = 0;
    } else if (folderRow.uidValidity === 0 && currentUidValidity !== 0) {
      ctx.db
        .update(folders)
        .set({ uidValidity: currentUidValidity })
        .where(eq(folders.id, folderRow.id))
        .run();
    }

    // Search for UIDs to fetch (initial window, load-older backfill, or incremental)
    let uidsToFetch: number[] = [];
    if (options.loadOlder) {
      const olderLimit = Math.min(Math.max(options.olderBatchSize ?? maxInitial, 1), 200);
      const minRow = ctx.sqlite
        .prepare(
          `SELECT MIN(imap_uid) AS minUid, MIN(date_ms) AS minDateMs
           FROM messages
           WHERE account_id = ? AND remote_folder = ? AND imap_uid IS NOT NULL`
        )
        .get(account.id, folderRow.remotePath) as
        | { minUid: number | null; minDateMs: number | null }
        | undefined;

      if (minRow?.minUid && minRow.minUid > 1) {
        const searchCriteria: Record<string, unknown> = {
          uid: `1:${minRow.minUid - 1}`,
        };
        if (options.olderWindowDays && options.olderWindowDays > 0) {
          const anchorMs = minRow.minDateMs ?? Date.now();
          searchCriteria.since = new Date(anchorMs - options.olderWindowDays * 86_400_000);
        }
        const olderUids = await client.search(searchCriteria, { uid: true });
        const sorted = (olderUids || [])
          .filter((uid) => uid < minRow.minUid!)
          .sort((a, b) => a - b);
        uidsToFetch = sorted.length > olderLimit ? sorted.slice(-olderLimit) : sorted;
      } else if (!minRow?.minUid) {
        const searchCriteria: Record<string, unknown> =
          options.olderWindowDays && options.olderWindowDays > 0
            ? { since: new Date(Date.now() - options.olderWindowDays * 86_400_000) }
            : { all: true };
        const olderUids = await client.search(searchCriteria, { uid: true });
        const sorted = (olderUids || []).slice().sort((a, b) => a - b);
        uidsToFetch = sorted.length > olderLimit ? sorted.slice(-olderLimit) : sorted;
      }
    } else if (lastUid === 0) {
      const windowDays = options.syncWindowDays ?? account.syncWindowDays ?? 90;
      const searchCriteria =
        windowDays > 0
          ? { since: new Date(Date.now() - windowDays * 86_400_000) }
          : { all: true };
      const allUids = await client.search(searchCriteria, { uid: true });
      const sorted = (allUids || []).slice().sort((a, b) => a - b);
      uidsToFetch = sorted.length > maxInitial ? sorted.slice(-maxInitial) : sorted;
    } else {
      const candidateUids = await client.search({ uid: `${lastUid + 1}:*` }, { uid: true });
      uidsToFetch = (candidateUids || []).filter((uid) => uid > lastUid).sort((a, b) => a - b);
    }

    const MAX_IMAP_MESSAGE_BYTES = 50 * 1024 * 1024; // 50 MiB safety cap per RFC822 body
    const batchSize = 20;
    for (let i = 0; i < uidsToFetch.length; i += batchSize) {
      const batch = uidsToFetch.slice(i, i + batchSize);
      const rangeStr = batch.join(",");
      const batchRecords: Array<{
        uid: number;
        flags: Set<string>;
        parsed: Awaited<ReturnType<typeof parseRawEmail>>;
      }> = [];

      // Pre-check message size when server provides RFC822.SIZE to avoid buffering huge blobs
      const oversizedUids = new Set<number>();
      let highestSkippedUid = 0;
      try {
        for await (const meta of client.fetch(rangeStr, { uid: true, size: true }, { uid: true })) {
          const msgSize = Number((meta as { size?: number }).size ?? 0);
          if (msgSize > MAX_IMAP_MESSAGE_BYTES) {
            oversizedUids.add(meta.uid);
            highestSkippedUid = Math.max(highestSkippedUid, meta.uid);
            logger.warn("Skipped oversized IMAP message", {
              accountId: account.id,
              uid: meta.uid,
              size: msgSize,
            });
          }
        }
      } catch {
        // Fallback to direct source fetch if server omits size metadata
      }

      const fetchableBatch = batch.filter((u) => !oversizedUids.has(u));
      if (fetchableBatch.length > 0) {
        for await (const msg of client.fetch(
          fetchableBatch.join(","),
          { uid: true, flags: true, source: true },
          { uid: true }
        )) {
          if (!msg.source) continue;
          if (msg.source.length > MAX_IMAP_MESSAGE_BYTES) {
            highestSkippedUid = Math.max(highestSkippedUid, msg.uid);
            logger.warn("Skipped oversized IMAP source payload", {
              accountId: account.id,
              uid: msg.uid,
              size: msg.source.length,
            });
            continue;
          }
          const parsed = await parseRawEmail(msg.source);
          batchRecords.push({
            uid: msg.uid,
            flags: msg.flags ?? new Set<string>(),
            parsed,
          });
        }
      }
      if (highestSkippedUid > lastUid && batchRecords.length === 0) {
        lastUid = highestSkippedUid;
        ctx.db.update(folders).set({ lastUid }).where(eq(folders.id, folderRow.id)).run();
      }

      const writtenAttachmentIds: string[] = [];
      ctx.sqlite.transaction(() => {
        const now = Date.now();
        for (const item of batchRecords) {
          const isRead = item.flags.has("\\Seen");
          const isStarred = item.flags.has("\\Flagged");
          const isArchived = folderRow.role === "archive";

          const existingMsg = ctx.db
            .select()
            .from(messages)
            .where(
              and(
                eq(messages.accountId, account.id),
                eq(messages.remoteFolder, folderRow.remotePath),
                eq(messages.imapUid, item.uid)
              )
            )
            .get();

          const messageId = existingMsg?.id ?? crypto.randomUUID();
          const hasAtts = item.parsed.attachments.length > 0;
          const icsJson = item.parsed.ics ? JSON.stringify(item.parsed.ics) : null;
          const resolvedThreadId = resolveThreadIdForInsert(ctx, {
            accountId: account.id,
            messageId: item.parsed.messageId,
            inReplyTo: item.parsed.inReplyTo,
            referencesHeader: item.parsed.referencesHeader,
            subject: item.parsed.subject,
            fallbackId: messageId,
          });

          if (existingMsg) {
            ctx.db
              .update(messages)
              .set({
                folderRole: folderRow.role,
                messageId: item.parsed.messageId,
                inReplyTo: item.parsed.inReplyTo,
                referencesHeader: item.parsed.referencesHeader,
                threadId: existingMsg.threadId || resolvedThreadId,
                icsJson: icsJson ?? existingMsg.icsJson,
                subject: item.parsed.subject,
                fromName: item.parsed.fromName,
                fromAddress: item.parsed.fromAddress,
                toJson: JSON.stringify(item.parsed.to),
                ccJson: JSON.stringify(item.parsed.cc),
                snippet: item.parsed.snippet,
                textBody: item.parsed.textBody,
                rawHtmlBody: item.parsed.rawHtmlBody,
                isRead,
                isStarred,
                isArchived,
                hasAttachments: hasAtts,
                dateMs: item.parsed.dateMs,
                updatedAt: now,
              })
              .where(eq(messages.id, existingMsg.id))
              .run();
          } else {
            ctx.db
              .insert(messages)
              .values({
                id: messageId,
                accountId: account.id,
                folderRole: folderRow.role,
                remoteFolder: folderRow.remotePath,
                imapUid: item.uid,
                messageId: item.parsed.messageId,
                inReplyTo: item.parsed.inReplyTo,
                referencesHeader: item.parsed.referencesHeader,
                threadId: resolvedThreadId,
                icsJson,
                subject: item.parsed.subject,
                fromName: item.parsed.fromName,
                fromAddress: item.parsed.fromAddress,
                toJson: JSON.stringify(item.parsed.to),
                ccJson: JSON.stringify(item.parsed.cc),
                snippet: item.parsed.snippet,
                textBody: item.parsed.textBody,
                rawHtmlBody: item.parsed.rawHtmlBody,
                isRead,
                isStarred,
                isArchived,
                hasAttachments: hasAtts,
                dateMs: item.parsed.dateMs,
                createdAt: now,
                updatedAt: now,
              })
              .run();

            for (const att of item.parsed.attachments) {
              const storageKey =
                !att.isBlocked && att.content ? writeAttachmentFile(att.content) : null;
              const attId = crypto.randomUUID();
              if (storageKey) {
                writtenAttachmentIds.push(attId);
              }
              ctx.db
                .insert(attachments)
                .values({
                  id: attId,
                  messageId,
                  accountId: account.id,
                  filename: att.filename,
                  mimeType: att.mimeType,
                  size: att.size,
                  contentId: att.contentId,
                  isInline: att.isInline,
                  isBlocked: att.isBlocked,
                  blockReason: att.blockReason,
                  storageKey,
                  lastAccessedAt: storageKey ? now : null,
                  createdAt: now,
                })
                .run();
            }

            newlySyncedEntries.push({
              messageId,
              dateMs: item.parsed.dateMs,
              fromName: item.parsed.fromName,
              fromAddress: item.parsed.fromAddress,
              to: item.parsed.to,
              cc: item.parsed.cc,
            });
          }

          upsertMessageFts(ctx, {
            messageId,
            accountId: account.id,
            folderRole: folderRow.role,
            subject: item.parsed.subject,
            sender: `${item.parsed.fromName} ${item.parsed.fromAddress}`,
            recipients: [...item.parsed.to, ...item.parsed.cc]
              .map((r) => `${r.name} ${r.address}`)
              .join(" "),
            bodyText: item.parsed.textBody,
            attachmentNames: item.parsed.attachments.map((a) => a.filename).join(" "),
          });

          if (item.uid > lastUid) {
            lastUid = item.uid;
          }
          fetchedCount += 1;
        }

        ctx.db
          .update(folders)
          .set({
            uidValidity: currentUidValidity,
            lastUid,
            lastSyncedAt: now,
            totalMessages: Number(mailbox.exists || 0),
          })
          .where(eq(folders.id, folderRow.id))
          .run();
      })();

      if (writtenAttachmentIds.length > 0) {
        evictAttachmentsLruIfNeeded({ excludeIds: writtenAttachmentIds });
      }
    }

    // Refresh recent flags (\Seen / \Flagged) on up to 50 already-cached UIDs in this folder
    const newlySyncedIdSet = new Set(newlySyncedEntries.map((e) => e.messageId));
    const recentCached = ctx.db
      .select({ id: messages.id, imapUid: messages.imapUid, isRead: messages.isRead, isStarred: messages.isStarred })
      .from(messages)
      .where(and(eq(messages.accountId, account.id), eq(messages.remoteFolder, folderRow.remotePath)))
      .orderBy(desc(messages.imapUid))
      .limit(50)
      .all()
      .filter(
        (m): m is { id: string; imapUid: number; isRead: boolean; isStarred: boolean } =>
          m.imapUid !== null && !newlySyncedIdSet.has(m.id)
      );

    if (recentCached.length > 0) {
      const uidMap = new Map(recentCached.map((m) => [m.imapUid, m]));
      const range = recentCached.map((m) => m.imapUid).join(",");
      try {
        const flagUpdates: Array<{ id: string; isRead: boolean; isStarred: boolean }> = [];
        for await (const msg of client.fetch(range, { uid: true, flags: true }, { uid: true })) {
          const cached = uidMap.get(msg.uid);
          if (!cached) continue;
          const nextRead = msg.flags?.has("\\Seen") ?? false;
          const nextStarred = msg.flags?.has("\\Flagged") ?? false;
          if (nextRead !== cached.isRead || nextStarred !== cached.isStarred) {
            flagUpdates.push({ id: cached.id, isRead: nextRead, isStarred: nextStarred });
          }
        }
        if (flagUpdates.length > 0) {
          ctx.sqlite.transaction(() => {
            for (const u of flagUpdates) {
              ctx.db
                .update(messages)
                .set({ isRead: u.isRead, isStarred: u.isStarred, updatedAt: Date.now() })
                .where(eq(messages.id, u.id))
                .run();
            }
          })();
        }
      } catch {
        // Ignore non-fatal flag refresh error if server expunged some UIDs
      }
    }

    if (uidsToFetch.length === 0) {
      ctx.db
        .update(folders)
        .set({
          uidValidity: currentUidValidity,
          lastSyncedAt: Date.now(),
          totalMessages: Number(mailbox.exists || 0),
        })
        .where(eq(folders.id, folderRow.id))
        .run();
    }

    finalLastUid = lastUid;
    finalUidValidity = currentUidValidity;
  } finally {
    lock.release();
  }

  runPostSyncAutomation(
    account,
    newlySyncedEntries,
    Boolean(options.allowLoopbackMock || process.env.MAILDOCK_ALLOW_LOCAL_MOCK_MAIL === "1")
  );

  return {
    remotePath: folderRow.remotePath,
    role: folderRow.role as FolderRole,
    fetchedCount,
    lastUid: finalLastUid,
    uidValidity: finalUidValidity,
  };
}

async function runSyncAccountOnce(
  accountId: string,
  options: SyncAccountOptions
): Promise<SyncAccountResult> {
  const ctx = getDbContext();
  const account = ctx.db.select().from(accounts).where(eq(accounts.id, accountId)).get();
  if (!account) {
    throw new Error("账号不存在");
  }

  ctx.db
    .update(accounts)
    .set({ syncStatus: "syncing", lastError: null, updatedAt: Date.now() })
    .where(eq(accounts.id, account.id))
    .run();

  try {
    const result = await withRetry(
      async () => {
        const client = await createConfiguredImapClient(account, {
          allowLoopbackMock: options.allowLoopbackMock,
          tlsExtraCa: options.tlsExtraCa,
        });

        try {
          await client.connect();
          await ensurePostAuthImapId(client, account);

          const remoteList = await client.list();
          const upsertedFolders: Array<typeof folders.$inferSelect> = [];
          for (const mb of remoteList) {
            const mapping = mapRemoteFolderToRole({
              provider: account.provider,
              remotePath: mb.path,
              specialUse: mb.specialUse,
            });
            const row = upsertFolderRecord(ctx, account.id, mapping, mb.delimiter || "/");
            upsertedFolders.push(row);
          }

          // For Gmail, skip syncing [Gmail]/All Mail by default to prevent duplicate copies
          // while still keeping [Gmail]/All Mail registered in folders for archive operations.
          const defaultRoles = new Set<FolderRole>(
            options.foldersToSyncRoles ?? ["inbox", "sent", "drafts", "archive"]
          );

          const targetFolders = upsertedFolders.filter((f) => {
            if (isGmailAccount(account.provider, account.imapHost, account.email) && f.role === "all") {
              return Boolean(options.foldersToSyncRoles?.includes("all"));
            }
            return defaultRoles.has(f.role as FolderRole);
          });

          // Ensure INBOX is synced first
          targetFolders.sort((a, b) => (a.role === "inbox" ? -1 : b.role === "inbox" ? 1 : 0));

          const reports: SyncFolderReport[] = [];
          let totalSynced = 0;

          for (const folderRow of targetFolders) {
            const report = await syncSingleFolder(ctx, client, account, folderRow, options);
            reports.push(report);
            totalSynced += report.fetchedCount;
          }

          return {
            accountId: account.id,
            email: account.email,
            syncedMessages: totalSynced,
            folders: reports,
          };
        } finally {
          try {
            await client.logout();
          } catch {
            client.close();
          }
        }
      },
      {
        maxAttempts: options.maxRetries ?? 3,
        baseDelayMs: options.retryBaseDelayMs ?? 250,
      }
    );

    ctx.db
      .update(accounts)
      .set({
        syncStatus: "idle",
        lastSyncedAt: Date.now(),
        lastError: null,
        updatedAt: Date.now(),
      })
      .where(eq(accounts.id, account.id))
      .run();

    logger.info("IMAP account sync completed", {
      accountId: account.id,
      syncedMessages: result.syncedMessages,
    });
    return result;
  } catch (err) {
    const safeMsg = formatSafeImapError(err);
    ctx.db
      .update(accounts)
      .set({
        syncStatus: "error",
        lastError: safeMsg,
        updatedAt: Date.now(),
      })
      .where(eq(accounts.id, account.id))
      .run();
    logger.warn("IMAP account sync failed", { accountId: account.id, reason: safeMsg });
    throw err;
  }
}

export async function syncAccount(
  accountId: string,
  options: SyncAccountOptions = {}
): Promise<SyncAccountResult> {
  const existing = inFlightAccountSyncs.get(accountId);
  if (existing) return existing;

  const task = runSyncAccountOnce(accountId, options).finally(() => {
    inFlightAccountSyncs.delete(accountId);
  });
  inFlightAccountSyncs.set(accountId, task);
  return task;
}

async function resolveMovedDestinationUid(
  client: ImapFlow,
  moveResult: unknown,
  sourceUid: number,
  destPath: string,
  messageIdHeader: string | null
): Promise<number | null> {
  if (
    moveResult &&
    typeof moveResult === "object" &&
    "uidMap" in moveResult &&
    moveResult.uidMap instanceof Map
  ) {
    const mapped = moveResult.uidMap.get(sourceUid);
    if (typeof mapped === "number" && Number.isInteger(mapped) && mapped > 0) {
      return mapped;
    }
  }

  if (!messageIdHeader) return null;
  try {
    const destLock = await client.getMailboxLock(destPath);
    try {
      const hits = await client.search({ header: { "message-id": messageIdHeader } }, { uid: true });
      if (Array.isArray(hits) && hits.length > 0) {
        return Math.max(...hits);
      }
    } finally {
      destLock.release();
    }
  } catch {
    // Non-fatal if server fails Message-ID search
  }
  return null;
}

/**
 * Updates message flags (read/starred) or performs Archive / Trash semantics both locally
 * and on the remote IMAP server (including Gmail Archive = move/remove from INBOX to [Gmail]/All Mail).
 */
export async function updateMessageState(
  messageId: string,
  action: { isRead?: boolean; isStarred?: boolean; archive?: boolean; moveToTrash?: boolean },
  options: { allowLoopbackMock?: boolean; tlsExtraCa?: string } = {}
): Promise<{ ok: boolean; remoteSynced: boolean; note?: string }> {
  const ctx = getDbContext();
  const msg = ctx.db.select().from(messages).where(eq(messages.id, messageId)).get();
  if (!msg) throw new Error("邮件不存在");

  const account = ctx.db.select().from(accounts).where(eq(accounts.id, msg.accountId)).get();
  if (!account) throw new Error("所属账号不存在");

  const nextRead = action.isRead ?? msg.isRead;
  const nextStarred = action.isStarred ?? msg.isStarred;
  let nextRole = msg.folderRole;
  let nextRemoteFolder = msg.remoteFolder;
  let nextArchived = msg.isArchived;
  let nextImapUid: number | null = msg.imapUid;

  if (action.archive) {
    nextRole = "archive";
    nextArchived = true;
  }
  if (action.moveToTrash) {
    nextRole = "trash";
    nextArchived = false;
  }

  let remoteSynced = false;
  let note: string | undefined;

  if (msg.imapUid !== null) {
    let movedToDestPath: string | null = null;
    let moveResultObj: unknown = null;

    try {
      const client = await createConfiguredImapClient(account, {
        allowLoopbackMock: options.allowLoopbackMock,
        tlsExtraCa: options.tlsExtraCa,
      });
      try {
        await client.connect();
        await ensurePostAuthImapId(client, account);

        let accountFolders = ctx.db
          .select()
          .from(folders)
          .where(eq(folders.accountId, account.id))
          .all();

        const isGmail = isGmailAccount(account.provider, account.imapHost, account.email);

        // If archive requested for non-Gmail and no archive folder exists yet, attempt safe discovery/creation
        let archiveFolder = isGmail
          ? accountFolders.find((f) => f.role === "all") ||
            accountFolders.find((f) => f.role === "archive")
          : accountFolders.find((f) => f.role === "archive");

        if (action.archive && !archiveFolder) {
          const remoteList = await client.list();
          for (const mb of remoteList) {
            const mapping = mapRemoteFolderToRole({
              provider: account.provider,
              remotePath: mb.path,
              specialUse: mb.specialUse,
            });
            upsertFolderRecord(ctx, account.id, mapping, mb.delimiter || "/");
          }
          accountFolders = ctx.db
            .select()
            .from(folders)
            .where(eq(folders.accountId, account.id))
            .all();
          archiveFolder = isGmail
            ? accountFolders.find((f) => f.role === "all") ||
              accountFolders.find((f) => f.role === "archive")
            : accountFolders.find((f) => f.role === "archive");

          if (!archiveFolder && !isGmail) {
            try {
              const created = await client.mailboxCreate("Archive");
              const createdPath =
                (created && typeof created === "object" && "path" in created && String(created.path)) ||
                "Archive";
              const mapping = mapRemoteFolderToRole({
                provider: account.provider,
                remotePath: createdPath,
                specialUse: "\\Archive",
              });
              archiveFolder = upsertFolderRecord(ctx, account.id, mapping, "/");
            } catch {
              // Provider disallows creating Archive mailbox (common on 163/QQ)
            }
          }
        }

        const lock = await client.getMailboxLock(msg.remoteFolder);
        let needsRemoteMove = false;
        let trashTargetPath: string | null = null;
        let localOnlyArchive = false;

        try {
          if (action.isRead !== undefined) {
            const ok = action.isRead
              ? await client.messageFlagsAdd(msg.imapUid, ["\\Seen"], { uid: true })
              : await client.messageFlagsRemove(msg.imapUid, ["\\Seen"], { uid: true });
            if (!ok) throw new Error("远端更新已读状态失败。");
          }
          if (action.isStarred !== undefined) {
            const ok = action.isStarred
              ? await client.messageFlagsAdd(msg.imapUid, ["\\Flagged"], { uid: true })
              : await client.messageFlagsRemove(msg.imapUid, ["\\Flagged"], { uid: true });
            if (!ok) throw new Error("远端更新星标状态失败。");
          }
          if (action.archive) {
            if (archiveFolder) {
              if (archiveFolder.remotePath === msg.remoteFolder) {
                nextRemoteFolder = archiveFolder.remotePath;
              } else {
                moveResultObj = await client.messageMove(msg.imapUid, archiveFolder.remotePath, {
                  uid: true,
                });
                if (!moveResultObj) {
                  throw new Error("远端归档移动失败，已保留原邮件状态。");
                }
                movedToDestPath = archiveFolder.remotePath;
                nextRemoteFolder = archiveFolder.remotePath;
                needsRemoteMove = true;
              }
            } else if (isGmail && msg.remoteFolder.toUpperCase() === "INBOX") {
              const deleted = await client.messageDelete(msg.imapUid, { uid: true });
              if (!deleted) throw new Error("Gmail 移除收件箱标签失败。");
              nextImapUid = null;
            } else {
              // Non-Gmail without Archive folder: mark local archive while keeping remoteFolder & imapUid intact
              localOnlyArchive = true;
              note = "该邮箱服务商未提供远端归档文件夹，已在本地归档并保留原远端同步标识。";
            }
          }
          if (action.moveToTrash) {
            const trashFolder = accountFolders.find((f) => f.role === "trash");
            if (trashFolder && trashFolder.remotePath !== msg.remoteFolder) {
              moveResultObj = await client.messageMove(msg.imapUid, trashFolder.remotePath, {
                uid: true,
              });
              if (!moveResultObj) {
                throw new Error("远端移至回收站失败，已保留原邮件状态。");
              }
              movedToDestPath = trashFolder.remotePath;
              trashTargetPath = trashFolder.remotePath;
              nextRemoteFolder = trashFolder.remotePath;
              needsRemoteMove = true;
            } else {
              const deleted = await client.messageDelete(msg.imapUid, { uid: true });
              if (!deleted) throw new Error("远端删除邮件失败。");
              nextImapUid = null;
            }
          }
        } finally {
          lock.release();
        }

        // Resolve the new UID in destination mailbox AFTER releasing source mailbox lock
        if (needsRemoteMove && movedToDestPath) {
          nextImapUid = await resolveMovedDestinationUid(
            client,
            moveResultObj,
            msg.imapUid,
            movedToDestPath,
            msg.messageId
          );
          if (trashTargetPath) {
            nextRemoteFolder = trashTargetPath;
          }
        }

        remoteSynced = !localOnlyArchive;
      } finally {
        try {
          await client.logout();
        } catch {
          client.close();
        }
      }
    } catch (err) {
      const safeReason = formatSafeImapError(err);
      logger.warn("Remote IMAP state update failed; aborting local state change", {
        messageId,
        reason: safeReason,
      });
      throw new Error(safeReason);
    }
  }

  ctx.sqlite.transaction(() => {
    ctx.db
      .update(messages)
      .set({
        isRead: nextRead,
        isStarred: nextStarred,
        folderRole: nextRole,
        remoteFolder: nextRemoteFolder,
        isArchived: nextArchived,
        imapUid: nextImapUid,
        updatedAt: Date.now(),
      })
      .where(eq(messages.id, messageId))
      .run();

    if (nextRole !== msg.folderRole) {
      updateMessageFtsFolderRole(ctx, messageId, nextRole);
    }
  })();

  return { ok: true, remoteSynced, ...(note ? { note } : {}) };
}
