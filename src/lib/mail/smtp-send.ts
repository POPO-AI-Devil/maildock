import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import nodemailer from "nodemailer";
import { eq } from "drizzle-orm";
import { getDbContext } from "@/db";
import { accounts, attachments, messages, type AccountRow } from "@/db/schema";
import { upsertMessageFts } from "@/db/search";
import { isDemoMode } from "@/lib/demo-mode";
import { logger, redactString } from "@/lib/logger";
import {
  MAX_TOTAL_ATTACHMENTS_BYTES,
  validateBatchAttachments,
  sanitizeFilename,
} from "@/lib/security/attachments";
import {
  INLINE_CID_FILENAME_PREFIX_RE,
  appendSanitizedSignatureHtml,
  extractReferencedCids,
  htmlToPlainTextFallback,
  sanitizeComposeHtml,
  validateInlineCidImagesBatch,
  type InlineCidImageInput,
} from "@/lib/security/compose-sanitizer";
import { getStoragePaths } from "@/lib/security/config-isolation";
import { decryptSecret } from "@/lib/security/crypto";
import { getValidOAuthAccessToken, OAuthError } from "@/lib/security/oauth";
import { resolveAndPinHost, SsrfBlockedError } from "@/lib/security/ssrf";
import { upsertContactsFromAddresses } from "./contact-service";
import { appendSentMessageToImap, formatSafeImapError } from "./imap-sync";
import { getDownloadableAttachment } from "./message-service";
import { buildSnippet, type EmailAddressEntry } from "./parser";
import { providerAutoSavesSent } from "./providers";
import { evictAttachmentsLruIfNeeded } from "./storage-service";
import { resolveThreadIdForInsert } from "./threading";

export interface OutboundAttachmentInput {
  filename: string;
  mimeType: string;
  content: Buffer;
}

export type OutboundInlineAttachmentInput = InlineCidImageInput;

export interface ForwardAttachmentRef {
  messageId: string;
  attachmentId: string;
}

export interface SendMailInput {
  accountId: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  textBody: string;
  htmlBody?: string;
  signatureHtml?: string;
  appendAccountSignatureHtml?: boolean;
  inReplyTo?: string;
  references?: string;
  attachments?: OutboundAttachmentInput[];
  inlineAttachments?: OutboundInlineAttachmentInput[];
  forwardAttachments?: ForwardAttachmentRef[];
}

export interface SendMailOptions {
  allowLoopbackMock?: boolean;
  tlsExtraCa?: string;
  appendSentToImap?: typeof appendSentMessageToImap;
}

export interface SendMailResult {
  messageId: string;
  smtpMessageId: string;
}

const EMAIL_SIMPLE_RE = /^[^\s@<>()[\]\\,;:\r\n]+@[^\s@<>()[\]\\,;:\r\n]+\.[^\s@<>()[\]\\,;:\r\n]+$/;
const LOCAL_TEST_EMAIL_RE = /^[^\s@<>()[\]\\,;:\r\n]+@[^\s@<>()[\]\\,;:\r\n]+$/;

function assertNoHeaderInjection(value: string, fieldName: string): void {
  if (/[\r\n\0]/.test(value)) {
    throw new Error(`${fieldName} 包含非法的换行或控制字符。`);
  }
}

function validateEmailList(list: string[], fieldName: string, allowLocalDomain: boolean): EmailAddressEntry[] {
  const entries: EmailAddressEntry[] = [];
  for (const raw of list) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    assertNoHeaderInjection(trimmed, fieldName);
    const matcher = allowLocalDomain ? LOCAL_TEST_EMAIL_RE : EMAIL_SIMPLE_RE;
    if (!matcher.test(trimmed)) {
      throw new Error(`${fieldName} 中存在格式无效的邮箱地址：${trimmed}`);
    }
    entries.push({ name: "", address: trimmed });
  }
  return entries;
}

function loadExtraCa(tlsExtraCa?: string): string | undefined {
  if (tlsExtraCa) return tlsExtraCa;
  const caPath = process.env.MAILDOCK_EXTRA_CA_CERT?.trim();
  if (caPath && fs.existsSync(caPath)) {
    return fs.readFileSync(caPath, "utf8");
  }
  return undefined;
}

function saveOutboundAttachmentFile(content: Buffer): string {
  const { attachmentsDir } = getStoragePaths();
  fs.mkdirSync(attachmentsDir, { recursive: true, mode: 0o700 });
  const key = `${crypto.randomUUID()}.bin`;
  fs.writeFileSync(path.join(attachmentsDir, key), content, { mode: 0o600 });
  return key;
}

export type SmtpAuthConfig =
  | { type: "OAuth2"; user: string; accessToken: string }
  | { user: string; pass: string };

/**
 * Builds Nodemailer SMTP auth configuration for either XOAUTH2 or standard password login.
 */
export function buildSmtpAuthConfig(params: {
  authType?: string;
  email?: string;
  username: string;
  secret?: string;
  accessToken?: string;
}): SmtpAuthConfig {
  if (params.accessToken || params.authType === "oauth2") {
    if (!params.accessToken) {
      throw new OAuthError("缺少有效的 OAuth2 访问令牌。", 400, "OAUTH_NOT_BOUND");
    }
    return {
      type: "OAuth2",
      user: params.email || params.username,
      accessToken: params.accessToken,
    };
  }
  return {
    user: params.username,
    pass: params.secret ?? "",
  };
}

async function resolveSmtpCredentialsForAccount(account: AccountRow): Promise<{
  email: string;
  username: string;
  authType: string;
  secret?: string;
  accessToken?: string;
}> {
  if (account.authType === "oauth2") {
    const tokenInfo = await getValidOAuthAccessToken(account.id);
    return {
      email: account.email,
      username: account.email,
      authType: "oauth2",
      accessToken: tokenInfo.accessToken,
    };
  }
  const secret = decryptSecret(account.encryptedSecret, `account:${account.id}:secret`);
  return {
    email: account.email,
    username: account.username,
    authType: "password",
    secret,
  };
}

export async function verifySmtpCredentials(
  params: {
    smtpHost: string;
    smtpPort: number;
    smtpSecurity: string;
    username: string;
    secret?: string;
    email?: string;
    accessToken?: string;
    authType?: string;
  },
  options: SendMailOptions = {}
): Promise<{ ok: boolean }> {
  if (isDemoMode()) {
    throw new Error("演示沙箱模式已禁用「验证 SMTP 连接」操作（仅本地模拟数据，严禁发起外部网络连接）。");
  }

  const auth = buildSmtpAuthConfig({
    authType: params.authType,
    email: params.email,
    username: params.username,
    secret: params.secret,
    accessToken: params.accessToken,
  });

  const pinned = await resolveAndPinHost(params.smtpHost, params.smtpPort, {
    allowLoopbackMock: options.allowLoopbackMock,
    purpose: "smtp",
  });
  const extraCa = loadExtraCa(options.tlsExtraCa);
  const servername = net.isIP(pinned.host) ? undefined : pinned.host;

  const transporter = nodemailer.createTransport({
    host: pinned.addresses[0]!.address,
    port: params.smtpPort,
    secure: params.smtpSecurity === "tls",
    requireTLS: params.smtpSecurity === "starttls",
    ignoreTLS: params.smtpSecurity === "plain",
    auth,
    logger: false,
    debug: false,
    connectionTimeout: 15000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
    tls: {
      ...(servername ? { servername } : {}),
      rejectUnauthorized: true,
      minVersion: "TLSv1.2",
      ...(extraCa ? { ca: extraCa } : {}),
    },
  });

  await transporter.verify();
  return { ok: true };
}

export async function testSmtpConnection(
  accountId: string,
  options: SendMailOptions = {}
): Promise<{ ok: boolean }> {
  const ctx = getDbContext();
  const account = ctx.db.select().from(accounts).where(eq(accounts.id, accountId)).get();
  if (!account) throw new Error("账号不存在");

  const creds = await resolveSmtpCredentialsForAccount(account);
  return verifySmtpCredentials(
    {
      smtpHost: account.smtpHost,
      smtpPort: account.smtpPort,
      smtpSecurity: account.smtpSecurity,
      username: creds.username,
      email: creds.email,
      authType: creds.authType,
      secret: creds.secret,
      accessToken: creds.accessToken,
    },
    options
  );
}

export async function sendMailViaAccount(
  input: SendMailInput,
  options: SendMailOptions = {}
): Promise<SendMailResult> {
  if (isDemoMode()) {
    throw new Error("演示沙箱模式已禁用「发送邮件」操作（仅本地模拟数据，严禁发起外部网络连接）。");
  }

  const ctx = getDbContext();
  const account = ctx.db.select().from(accounts).where(eq(accounts.id, input.accountId)).get();
  if (!account) {
    throw new Error("发件账号不存在");
  }

  const allowMock = Boolean(
    options.allowLoopbackMock || process.env.MAILDOCK_ALLOW_LOCAL_MOCK_MAIL === "1"
  );

  assertNoHeaderInjection(input.subject, "主题");
  if (input.subject.length > 500) {
    throw new Error("邮件主题长度不能超过 500 字符。");
  }
  if (input.textBody.length > 2_000_000 || (input.htmlBody && input.htmlBody.length > 2_000_000)) {
    throw new Error("邮件正文大小超出 2MB 限制。");
  }
  if (input.signatureHtml && input.signatureHtml.length > 200_000) {
    throw new Error("HTML 签名长度超出 200KB 限制。");
  }
  if (input.inReplyTo) assertNoHeaderInjection(input.inReplyTo, "In-Reply-To");
  if (input.references) assertNoHeaderInjection(input.references, "References");

  const toEntries = validateEmailList(input.to, "收件人", allowMock);
  const ccEntries = validateEmailList(input.cc ?? [], "抄送", allowMock);
  const bccEntries = validateEmailList(input.bcc ?? [], "密送", allowMock);
  if (toEntries.length === 0) {
    throw new Error("请至少填写一位有效收件人。");
  }
  if (toEntries.length > 50 || ccEntries.length > 50 || bccEntries.length > 50) {
    throw new Error("单次发送的收件人、抄送或密送地址数量均不得超过 50 个。");
  }

  const referencedCidsInRawHtml = new Set(
    extractReferencedCids(input.htmlBody ?? "").map((cid) => cid.toLowerCase())
  );

  const rawAttachments: OutboundAttachmentInput[] = [];
  const rawInlineInputs: OutboundInlineAttachmentInput[] = [...(input.inlineAttachments ?? [])];

  for (const att of input.attachments ?? []) {
    const cidMatch = INLINE_CID_FILENAME_PREFIX_RE.exec(att.filename);
    if (cidMatch && referencedCidsInRawHtml.has(cidMatch[1]!.toLowerCase())) {
      rawInlineInputs.push({
        cid: cidMatch[1]!,
        filename: cidMatch[2]!,
        mimeType: att.mimeType,
        content: att.content,
      });
    } else {
      rawAttachments.push(att);
    }
  }

  for (const fwdRef of input.forwardAttachments ?? []) {
    const fileInfo = getDownloadableAttachment(fwdRef.messageId, fwdRef.attachmentId);
    rawAttachments.push({
      filename: fileInfo.filename,
      mimeType: fileInfo.mimeType,
      content: fs.readFileSync(fileInfo.filePath),
    });
  }
  const policyCheck = validateBatchAttachments(
    rawAttachments.map((a) => ({
      filename: a.filename,
      mimeType: a.mimeType,
      size: a.content.length,
      content: a.content,
    }))
  );
  if (!policyCheck.ok) {
    throw new Error(policyCheck.error || "附件安全检查未通过。");
  }

  const regularBytesTotal = rawAttachments.reduce((sum, a) => sum + a.content.length, 0);
  const remainingInlineBudget = Math.max(0, MAX_TOTAL_ATTACHMENTS_BYTES - regularBytesTotal);
  const validatedInlineAttachments = validateInlineCidImagesBatch(
    rawInlineInputs,
    remainingInlineBudget
  );
  const allowedCidsSet = new Set(validatedInlineAttachments.map((item) => item.cid));

  let sanitizedHtmlBody: string | undefined;
  if (typeof input.htmlBody === "string" && input.htmlBody.trim().length > 0) {
    const shouldAppendSig = input.appendAccountSignatureHtml !== false;
    const rawSigHtml = shouldAppendSig
      ? input.signatureHtml ?? account.signatureHtml ?? ""
      : "";
    sanitizedHtmlBody = rawSigHtml.trim()
      ? appendSanitizedSignatureHtml(input.htmlBody, rawSigHtml, {
          allowedCids: allowedCidsSet,
        })
      : sanitizeComposeHtml(input.htmlBody, {
          allowedCids: allowedCidsSet,
        });
    if (!sanitizedHtmlBody) {
      sanitizedHtmlBody = undefined;
    }
  }

  const effectiveTextBody =
    input.textBody.trim().length > 0
      ? input.textBody
      : sanitizedHtmlBody
        ? htmlToPlainTextFallback(sanitizedHtmlBody)
        : input.textBody;

  const creds = await resolveSmtpCredentialsForAccount(account);
  const smtpAuth = buildSmtpAuthConfig(creds);
  const pinned = await resolveAndPinHost(account.smtpHost, account.smtpPort, {
    allowLoopbackMock: options.allowLoopbackMock,
    purpose: "smtp",
  });
  const extraCa = loadExtraCa(options.tlsExtraCa);

  const servername = net.isIP(pinned.host) ? undefined : pinned.host;

  const transporter = nodemailer.createTransport({
    host: pinned.addresses[0]!.address,
    port: account.smtpPort,
    secure: account.smtpSecurity === "tls",
    requireTLS: account.smtpSecurity === "starttls",
    ignoreTLS: account.smtpSecurity === "plain",
    auth: smtpAuth,
    logger: false,
    debug: false,
    connectionTimeout: 15000,
    greetingTimeout: 10000,
    socketTimeout: 30000,
    tls: {
      ...(servername ? { servername } : {}),
      rejectUnauthorized: true,
      minVersion: "TLSv1.2",
      ...(extraCa ? { ca: extraCa } : {}),
    },
  });

  const normalizedAttachments = rawAttachments.map((a, idx) => ({
    filename: policyCheck.items[idx]?.safeFilename ?? sanitizeFilename(a.filename),
    content: a.content,
    contentType: policyCheck.items[idx]?.normalizedMime ?? "application/octet-stream",
  }));

  const normalizedInlineParts = validatedInlineAttachments.map((item) => ({
    filename: item.safeFilename,
    content: item.content,
    contentType: item.normalizedMime,
    cid: item.cid,
    contentDisposition: "inline" as const,
  }));

  const nodemailerAttachments = [...normalizedAttachments, ...normalizedInlineParts];

  const safeDisplayName = account.displayName.replace(/[\r\n\0\\"]/g, "").trim();
  const localMessageId = crypto.randomUUID();
  const cleanSubject = input.subject.trim() || "(无主题)";
  const emailDomain = (account.email.split("@")[1] || "maildock.local")
    .replace(/[^a-z0-9.-]/gi, "")
    .toLowerCase();
  const generatedMessageId = `<${localMessageId}@${emailDomain || "maildock.local"}>`;
  const fromHeader = safeDisplayName ? `"${safeDisplayName}" <${account.email}>` : account.email;

  const baseMailPayload = {
    from: fromHeader,
    to: toEntries.map((t) => t.address),
    cc: ccEntries.length > 0 ? ccEntries.map((c) => c.address) : undefined,
    subject: cleanSubject,
    text: effectiveTextBody,
    html: sanitizedHtmlBody,
    inReplyTo: input.inReplyTo,
    references: input.references,
    messageId: generatedMessageId,
    attachments: nodemailerAttachments,
  };

  let info: { messageId?: string };
  try {
    info = await transporter.sendMail({
      ...baseMailPayload,
      bcc: bccEntries.length > 0 ? bccEntries.map((b) => b.address) : undefined,
    });
  } catch (err) {
    if (err instanceof SsrfBlockedError) throw err;
    const anyErr = err as { code?: string; message?: string; responseCode?: number };
    logger.warn("SMTP send failed", {
      accountId: account.id,
      code: anyErr?.code,
      responseCode: anyErr?.responseCode,
    });
    if (anyErr?.responseCode === 535 || /auth/i.test(anyErr?.code || "")) {
      throw new Error("SMTP 认证失败：请检查发件授权码或邮箱密码是否正确。");
    }
    throw new Error("发送邮件失败，请检查 SMTP 服务器设置与网络状态。");
  }

  const now = Date.now();
  const smtpMessageId = (info.messageId || generatedMessageId).trim();
  const snippet = buildSnippet(effectiveTextBody, sanitizedHtmlBody ?? null);
  const writtenAttachmentIds: string[] = [];

  let savedRemoteFolder = "Sent";
  let savedImapUid: number | null = null;

  // Best-effort IMAP APPEND to remote Sent folder only for non-auto-saving providers (e.g. custom/Dovecot/Stalwart)
  if (!providerAutoSavesSent(account)) {
    try {
      const mimeCompiler = nodemailer.createTransport({
        streamTransport: true,
        buffer: true,
        newline: "windows",
      });
      const compiled = await mimeCompiler.sendMail({
        ...baseMailPayload,
        messageId: smtpMessageId,
        date: new Date(now),
      });
      const rawMime = Buffer.isBuffer(compiled.message)
        ? compiled.message
        : Buffer.from(String(compiled.message ?? ""), "utf8");
      const appendFn = options.appendSentToImap ?? appendSentMessageToImap;
      const appendRes = await appendFn(account, rawMime, {
        allowLoopbackMock: options.allowLoopbackMock,
        tlsExtraCa: options.tlsExtraCa,
      });
      savedRemoteFolder = appendRes.remoteFolder;
      savedImapUid = appendRes.imapUid;
    } catch (appendErr) {
      logger.warn("Best-effort IMAP APPEND to Sent failed; keeping local sent record", {
        accountId: account.id,
        messageId: localMessageId,
        reason: redactString(formatSafeImapError(appendErr)),
      });
    }
  }

  ctx.sqlite.transaction(() => {
    const threadId = resolveThreadIdForInsert(ctx, {
      accountId: account.id,
      messageId: smtpMessageId,
      inReplyTo: input.inReplyTo ?? null,
      referencesHeader: input.references ?? null,
      subject: cleanSubject,
      fallbackId: localMessageId,
    });

    ctx.db
      .insert(messages)
      .values({
        id: localMessageId,
        accountId: account.id,
        folderRole: "sent",
        remoteFolder: savedRemoteFolder,
        imapUid: savedImapUid,
        messageId: smtpMessageId,
        inReplyTo: input.inReplyTo ?? null,
        referencesHeader: input.references ?? null,
        threadId,
        subject: cleanSubject,
        fromName: account.displayName,
        fromAddress: account.email,
        toJson: JSON.stringify(toEntries),
        ccJson: JSON.stringify(ccEntries),
        snippet,
        textBody: effectiveTextBody,
        rawHtmlBody: sanitizedHtmlBody ?? null,
        isRead: true,
        isStarred: false,
        isArchived: false,
        hasAttachments: rawAttachments.length > 0,
        dateMs: now,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    for (const att of normalizedAttachments) {
      const storageKey = saveOutboundAttachmentFile(att.content);
      const attId = crypto.randomUUID();
      writtenAttachmentIds.push(attId);
      ctx.db
        .insert(attachments)
        .values({
          id: attId,
          messageId: localMessageId,
          accountId: account.id,
          filename: att.filename,
          mimeType: att.contentType,
          size: att.content.length,
          contentId: null,
          isInline: false,
          isBlocked: false,
          blockReason: null,
          storageKey,
          lastAccessedAt: now,
          createdAt: now,
        })
        .run();
    }

    for (const inlineAtt of validatedInlineAttachments) {
      const storageKey = saveOutboundAttachmentFile(inlineAtt.content);
      const attId = crypto.randomUUID();
      writtenAttachmentIds.push(attId);
      ctx.db
        .insert(attachments)
        .values({
          id: attId,
          messageId: localMessageId,
          accountId: account.id,
          filename: inlineAtt.safeFilename,
          mimeType: inlineAtt.normalizedMime,
          size: inlineAtt.size,
          contentId: inlineAtt.cid,
          isInline: true,
          isBlocked: false,
          blockReason: null,
          storageKey,
          lastAccessedAt: now,
          createdAt: now,
        })
        .run();
    }

    upsertMessageFts(ctx, {
      messageId: localMessageId,
      accountId: account.id,
      folderRole: "sent",
      subject: cleanSubject,
      sender: `${account.displayName} ${account.email}`,
      recipients: [...toEntries, ...ccEntries].map((r) => r.address).join(" "),
      bodyText: effectiveTextBody,
      attachmentNames: rawAttachments.map((a) => sanitizeFilename(a.filename)).join(" "),
    });
  })();

  if (writtenAttachmentIds.length > 0) {
    evictAttachmentsLruIfNeeded({ excludeIds: writtenAttachmentIds });
  }

  logger.info("SMTP email sent", {
    accountId: account.id,
    messageId: localMessageId,
    attachmentCount: rawAttachments.length,
    inlineAttachmentCount: validatedInlineAttachments.length,
  });

  try {
    upsertContactsFromAddresses([...toEntries, ...ccEntries, ...bccEntries], {
      accountId: account.id,
      usedAt: now,
      allowLocalDomain: allowMock,
    });
  } catch (contactErr) {
    logger.warn("Failed to upsert sent contacts", { err: contactErr });
  }

  return {
    messageId: localMessageId,
    smtpMessageId,
  };
}
