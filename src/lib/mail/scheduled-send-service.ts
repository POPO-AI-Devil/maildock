import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { and, asc, eq, lt, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { getDbContext } from "@/db";
import { accounts, scheduledSends } from "@/db/schema";
import { redactString } from "@/lib/logger";
import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_COUNT,
  sanitizeFilename,
  validateBatchAttachments,
} from "@/lib/security/attachments";
import { getStoragePaths } from "@/lib/security/config-isolation";
import { SsrfBlockedError } from "@/lib/security/ssrf";
import type {
  ScheduledSendAttachmentPayload,
  ScheduledSendPayload,
  ScheduledSendRecord,
  ScheduledSendStatus,
} from "@/lib/v2-types";
import { getDownloadableAttachment, permanentlyDeleteMessage } from "./message-service";
import {
  sendMailViaAccount,
  type OutboundAttachmentInput,
  type SendMailOptions,
} from "./smtp-send";

const MAX_SCHEDULE_HORIZON_MS = 365 * 24 * 60 * 60 * 1000;
const MAX_RETRY_COUNT = 3;
export const MAX_PENDING_SCHEDULED_SENDS = 50;
export const STALE_SENDING_TIMEOUT_MS = 10 * 60 * 1000;

export class ScheduledQueueLimitError extends Error {
  public readonly statusCode = 429;

  constructor(message: string) {
    super(message);
    this.name = "ScheduledQueueLimitError";
  }
}

export const createScheduledSendSchema = z.object({
  accountId: z.string().trim().min(1, "请选择发件账号").max(128),
  sendAt: z.coerce.number().int().finite("定时发送时间无效"),
  draftId: z.string().max(128).optional(),
  draftMessageId: z.string().max(128).optional(),
  to: z.array(z.string().trim().min(1).max(254)).min(1, "请填写至少一位收件人").max(50),
  cc: z.array(z.string().trim().min(1).max(254)).max(50).optional(),
  bcc: z.array(z.string().trim().min(1).max(254)).max(50).optional(),
  subject: z.string().max(500).default(""),
  textBody: z.string().max(2_000_000).default(""),
  htmlBody: z.string().max(2_000_000).optional(),
  inReplyTo: z.string().max(500).optional(),
  references: z.string().max(2000).optional(),
  attachments: z
    .array(
      z.object({
        filename: z.string().min(1).max(255),
        mimeType: z.string().min(1).max(120),
        contentBase64: z.string().max(Math.ceil((MAX_ATTACHMENT_BYTES * 4) / 3) + 64),
      })
    )
    .max(MAX_ATTACHMENT_COUNT)
    .optional(),
  forwardAttachments: z
    .array(
      z.object({
        messageId: z.string().min(1).max(128),
        attachmentId: z.string().min(1).max(128),
      })
    )
    .max(MAX_ATTACHMENT_COUNT)
    .optional(),
});

const EMAIL_SIMPLE_RE = /^[^\s@<>()[\]\\,;:\r\n]+@[^\s@<>()[\]\\,;:\r\n]+\.[^\s@<>()[\]\\,;:\r\n]+$/;
const EMAIL_LOCAL_TEST_RE = /^[^\s@<>()[\]\\,;:\r\n]+@[^\s@<>()[\]\\,;:\r\n]+$/;

function assertValidScheduledAddresses(list: string[], label: string, allowMock: boolean): string[] {
  const matcher = allowMock ? EMAIL_LOCAL_TEST_RE : EMAIL_SIMPLE_RE;
  const cleaned: string[] = [];
  for (const raw of list) {
    const addr = raw.trim();
    if (!addr) continue;
    if (/[\r\n\0]/.test(addr)) {
      throw new Error(`${label} 包含非法控制字符。`);
    }
    if (!matcher.test(addr)) {
      throw new Error(`${label} 中存在无效邮箱地址：${addr}`);
    }
    cleaned.push(addr);
  }
  return cleaned;
}

function saveScheduledAttachmentFile(content: Buffer): string {
  const { attachmentsDir } = getStoragePaths();
  fs.mkdirSync(attachmentsDir, { recursive: true, mode: 0o700 });
  const key = `sched-${crypto.randomUUID()}.bin`;
  fs.writeFileSync(path.join(attachmentsDir, key), content, { mode: 0o600 });
  return key;
}

function removeScheduledAttachmentFiles(attachmentsList?: ScheduledSendAttachmentPayload[]): void {
  if (!attachmentsList?.length) return;
  const { attachmentsDir } = getStoragePaths();
  const resolvedDir = path.resolve(attachmentsDir);

  for (const att of attachmentsList) {
    if (!att.storageKey) continue;
    const base = path.basename(att.storageKey);
    if (!base.startsWith("sched-")) continue;
    const target = path.resolve(resolvedDir, base);
    if (!target.startsWith(`${resolvedDir}${path.sep}`)) continue;
    if (fs.existsSync(target)) {
      try {
        fs.unlinkSync(target);
      } catch {
        // Ignore cleanup errors
      }
    }
  }
}

function safeParsePayload(rawJson: string, fallbackAccountId: string): ScheduledSendPayload {
  try {
    const parsed = JSON.parse(rawJson) as ScheduledSendPayload;
    if (parsed && typeof parsed === "object") {
      return {
        accountId: parsed.accountId || fallbackAccountId,
        to: Array.isArray(parsed.to) ? parsed.to : [],
        cc: Array.isArray(parsed.cc) ? parsed.cc : undefined,
        bcc: Array.isArray(parsed.bcc) ? parsed.bcc : undefined,
        subject: typeof parsed.subject === "string" ? parsed.subject : "",
        textBody: typeof parsed.textBody === "string" ? parsed.textBody : "",
        htmlBody: typeof parsed.htmlBody === "string" ? parsed.htmlBody : undefined,
        inReplyTo: typeof parsed.inReplyTo === "string" ? parsed.inReplyTo : undefined,
        references: typeof parsed.references === "string" ? parsed.references : undefined,
        draftMessageId:
          typeof parsed.draftMessageId === "string" ? parsed.draftMessageId : undefined,
        attachments: Array.isArray(parsed.attachments) ? parsed.attachments : undefined,
      };
    }
  } catch {
    // Fallback
  }
  return {
    accountId: fallbackAccountId,
    to: [],
    subject: "",
    textBody: "",
  };
}

function toScheduledSendRecord(row: typeof scheduledSends.$inferSelect): ScheduledSendRecord {
  return {
    id: row.id,
    accountId: row.accountId,
    payload: safeParsePayload(row.payloadJson, row.accountId),
    sendAt: row.sendAt,
    status: row.status as ScheduledSendStatus,
    errorMessage: row.errorMessage,
    retryCount: row.retryCount,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export interface CreateScheduledSendDirectInput {
  accountId: string;
  sendAt: number;
  draftId?: string;
  draftMessageId?: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  textBody: string;
  htmlBody?: string;
  inReplyTo?: string;
  references?: string;
  attachments?: OutboundAttachmentInput[];
  forwardAttachments?: Array<{ messageId: string; attachmentId: string }>;
}

export function createScheduledSend(
  rawInput: CreateScheduledSendDirectInput | z.input<typeof createScheduledSendSchema>,
  options: { nowMs?: number; allowLoopbackMock?: boolean } = {}
): ScheduledSendRecord {
  const now = options.nowMs ?? Date.now();
  const allowMock = Boolean(
    options.allowLoopbackMock || process.env.MAILDOCK_ALLOW_LOCAL_MOCK_MAIL === "1"
  );

  // Support both Buffer-based OutboundAttachmentInput and base64 JSON payloads
  const rawAttachmentsInput = (rawInput.attachments ?? []) as Array<
    OutboundAttachmentInput | { filename: string; mimeType: string; contentBase64: string }
  >;

  const hasBufferAttachments = rawAttachmentsInput.some(
    (a) => "content" in a && Buffer.isBuffer(a.content)
  );

  const normalizedMeta = createScheduledSendSchema.parse({
    ...rawInput,
    attachments: hasBufferAttachments ? undefined : rawAttachmentsInput,
  });

  if (normalizedMeta.sendAt <= now) {
    throw new Error("定时发送时间必须晚于当前时间。");
  }
  if (normalizedMeta.sendAt > now + MAX_SCHEDULE_HORIZON_MS) {
    throw new Error("定时发送时间不能超过未来 365 天。");
  }

  if (/[\r\n\0]/.test(normalizedMeta.subject)) {
    throw new Error("邮件主题包含非法换行或控制字符。");
  }
  if (normalizedMeta.inReplyTo && /[\r\n\0]/.test(normalizedMeta.inReplyTo)) {
    throw new Error("In-Reply-To 包含非法换行或控制字符。");
  }
  if (normalizedMeta.references && /[\r\n\0]/.test(normalizedMeta.references)) {
    throw new Error("References 包含非法换行或控制字符。");
  }

  const ctx = getDbContext();
  const pendingCountRow = ctx.db
    .select({ cnt: sql<number>`COUNT(*)` })
    .from(scheduledSends)
    .where(eq(scheduledSends.status, "pending"))
    .get();
  if (Number(pendingCountRow?.cnt ?? 0) >= MAX_PENDING_SCHEDULED_SENDS) {
    throw new ScheduledQueueLimitError(
      `待发送定时队列已达上限（最多 ${MAX_PENDING_SCHEDULED_SENDS} 封），请等待发送或取消部分任务。`
    );
  }

  const account = ctx.db
    .select({ id: accounts.id })
    .from(accounts)
    .where(eq(accounts.id, normalizedMeta.accountId))
    .get();
  if (!account) {
    throw new Error("发件账号不存在。");
  }

  const to = assertValidScheduledAddresses(normalizedMeta.to, "收件人", allowMock);
  const cc = assertValidScheduledAddresses(normalizedMeta.cc ?? [], "抄送", allowMock);
  const bcc = assertValidScheduledAddresses(normalizedMeta.bcc ?? [], "密送", allowMock);
  if (to.length === 0) {
    throw new Error("请至少填写一位有效收件人。");
  }

  const resolvedBuffers: OutboundAttachmentInput[] = [];

  for (const att of rawAttachmentsInput) {
    if ("content" in att && Buffer.isBuffer(att.content)) {
      resolvedBuffers.push(att);
    } else if ("contentBase64" in att) {
      resolvedBuffers.push({
        filename: att.filename,
        mimeType: att.mimeType,
        content: Buffer.from(att.contentBase64, "base64"),
      });
    }
  }

  for (const fwdRef of normalizedMeta.forwardAttachments ?? []) {
    const fileInfo = getDownloadableAttachment(fwdRef.messageId, fwdRef.attachmentId);
    resolvedBuffers.push({
      filename: fileInfo.filename,
      mimeType: fileInfo.mimeType,
      content: fs.readFileSync(fileInfo.filePath),
    });
  }

  const policyCheck = validateBatchAttachments(
    resolvedBuffers.map((a) => ({
      filename: a.filename,
      mimeType: a.mimeType,
      size: a.content.length,
      content: a.content,
    }))
  );
  if (!policyCheck.ok) {
    throw new Error(policyCheck.error || "附件安全校验未通过。");
  }

  const storedAttachments: ScheduledSendAttachmentPayload[] = [];
  try {
    for (let idx = 0; idx < resolvedBuffers.length; idx++) {
      const item = resolvedBuffers[idx]!;
      const safeName = policyCheck.items[idx]?.safeFilename ?? sanitizeFilename(item.filename);
      const safeMime = policyCheck.items[idx]?.normalizedMime ?? "application/octet-stream";
      const storageKey = saveScheduledAttachmentFile(item.content);
      storedAttachments.push({
        filename: safeName,
        mimeType: safeMime,
        storageKey,
        size: item.content.length,
      });
    }

    const draftId = normalizedMeta.draftMessageId || normalizedMeta.draftId;
    const payload: ScheduledSendPayload = {
      accountId: normalizedMeta.accountId,
      to,
      ...(cc.length > 0 ? { cc } : {}),
      ...(bcc.length > 0 ? { bcc } : {}),
      subject: normalizedMeta.subject,
      textBody: normalizedMeta.textBody,
      ...(normalizedMeta.htmlBody ? { htmlBody: normalizedMeta.htmlBody } : {}),
      ...(normalizedMeta.inReplyTo ? { inReplyTo: normalizedMeta.inReplyTo } : {}),
      ...(normalizedMeta.references ? { references: normalizedMeta.references } : {}),
      ...(draftId ? { draftMessageId: draftId } : {}),
      ...(storedAttachments.length > 0 ? { attachments: storedAttachments } : {}),
    };

    const id = crypto.randomUUID();
    ctx.db
      .insert(scheduledSends)
      .values({
        id,
        accountId: normalizedMeta.accountId,
        payloadJson: JSON.stringify(payload),
        sendAt: normalizedMeta.sendAt,
        status: "pending",
        errorMessage: null,
        retryCount: 0,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    if (draftId) {
      permanentlyDeleteMessage(draftId, { requireDraft: true });
    }

    return toScheduledSendRecord(
      ctx.db.select().from(scheduledSends).where(eq(scheduledSends.id, id)).get()!
    );
  } catch (err) {
    removeScheduledAttachmentFiles(storedAttachments);
    throw err;
  }
}

export function listScheduledSends(params: {
  accountId?: string;
  status?: ScheduledSendStatus;
} = {}): ScheduledSendRecord[] {
  const ctx = getDbContext();
  const conditions = [];
  if (params.accountId) conditions.push(eq(scheduledSends.accountId, params.accountId));
  if (params.status) conditions.push(eq(scheduledSends.status, params.status));

  const rows =
    conditions.length > 0
      ? ctx.db
          .select()
          .from(scheduledSends)
          .where(and(...conditions))
          .orderBy(asc(scheduledSends.sendAt))
          .all()
      : ctx.db.select().from(scheduledSends).orderBy(asc(scheduledSends.sendAt)).all();

  return rows.map(toScheduledSendRecord);
}

export function cancelScheduledSend(id: string): {
  ok: boolean;
  statusCode: number;
  error?: string;
  record?: ScheduledSendRecord;
} {
  const ctx = getDbContext();
  const existing = ctx.db.select().from(scheduledSends).where(eq(scheduledSends.id, id)).get();
  if (!existing) {
    return { ok: false, statusCode: 404, error: "定时发送任务不存在" };
  }
  if (existing.status === "sending") {
    return { ok: false, statusCode: 409, error: "邮件正在发送中，无法取消" };
  }
  if (existing.status === "sent") {
    return { ok: false, statusCode: 409, error: "该定时邮件已完成发送" };
  }

  const payload = safeParsePayload(existing.payloadJson, existing.accountId);
  removeScheduledAttachmentFiles(payload.attachments);

  const now = Date.now();
  ctx.db
    .update(scheduledSends)
    .set({ status: "canceled", updatedAt: now })
    .where(eq(scheduledSends.id, id))
    .run();

  const updated = ctx.db.select().from(scheduledSends).where(eq(scheduledSends.id, id)).get()!;
  return { ok: true, statusCode: 200, record: toScheduledSendRecord(updated) };
}

function isPermanentSendFailure(err: unknown): boolean {
  if (err instanceof SsrfBlockedError) return true;
  const msg = err instanceof Error ? err.message : "";
  return (
    msg.includes("发件账号不存在") ||
    msg.includes("收件人") ||
    msg.includes("认证失败") ||
    msg.includes("附件安全") ||
    msg.includes("非法")
  );
}

function resolveScheduledAttachments(
  items?: ScheduledSendAttachmentPayload[]
): OutboundAttachmentInput[] {
  if (!items?.length) return [];
  const { attachmentsDir } = getStoragePaths();
  const resolvedDir = path.resolve(attachmentsDir);
  const out: OutboundAttachmentInput[] = [];

  for (const item of items) {
    if (item.storageKey) {
      const target = path.resolve(resolvedDir, path.basename(item.storageKey));
      if (!target.startsWith(`${resolvedDir}${path.sep}`)) {
        throw new Error("非法的定时发送附件路径。");
      }
      if (!fs.existsSync(target)) {
        throw new Error(`定时发送附件实体缺失：${item.filename}`);
      }
      out.push({
        filename: item.filename,
        mimeType: item.mimeType,
        content: fs.readFileSync(target),
      });
    } else if (item.contentBase64) {
      out.push({
        filename: item.filename,
        mimeType: item.mimeType,
        content: Buffer.from(item.contentBase64, "base64"),
      });
    }
  }
  return out;
}

export async function processDueScheduledSends(
  options: {
    nowMs?: number;
    limit?: number;
    sendOptions?: SendMailOptions;
  } = {}
): Promise<{
  processed: number;
  sent: number;
  failed: number;
  results: Array<{ id: string; status: ScheduledSendStatus; messageId?: string; error?: string }>;
}> {
  const ctx = getDbContext();
  const nowMs = options.nowMs ?? Date.now();
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);

  // Recover stale "sending" jobs interrupted mid-flight (> 10 minutes)
  const staleThreshold = nowMs - STALE_SENDING_TIMEOUT_MS;
  const staleRows = ctx.db
    .select()
    .from(scheduledSends)
    .where(and(eq(scheduledSends.status, "sending"), lt(scheduledSends.updatedAt, staleThreshold)))
    .all();

  for (const stale of staleRows) {
    const nextRetry = stale.retryCount + 1;
    const stalePayload = safeParsePayload(stale.payloadJson, stale.accountId);
    if (nextRetry >= MAX_RETRY_COUNT) {
      ctx.db
        .update(scheduledSends)
        .set({
          status: "failed",
          retryCount: nextRetry,
          errorMessage: "定时发送任务执行超时（超过 10 分钟未完成），已中止",
          updatedAt: nowMs,
        })
        .where(and(eq(scheduledSends.id, stale.id), eq(scheduledSends.status, "sending")))
        .run();
      removeScheduledAttachmentFiles(stalePayload.attachments);
    } else {
      ctx.db
        .update(scheduledSends)
        .set({
          status: "pending",
          retryCount: nextRetry,
          sendAt: nowMs,
          errorMessage: "上次发送任务超时中断，已重新加入队列",
          updatedAt: nowMs,
        })
        .where(and(eq(scheduledSends.id, stale.id), eq(scheduledSends.status, "sending")))
        .run();
    }
  }

  const dueRows = ctx.db
    .select()
    .from(scheduledSends)
    .where(and(eq(scheduledSends.status, "pending"), lte(scheduledSends.sendAt, nowMs)))
    .orderBy(asc(scheduledSends.sendAt))
    .limit(limit)
    .all();

  let processed = 0;
  let sent = 0;
  let failed = 0;
  const results: Array<{
    id: string;
    status: ScheduledSendStatus;
    messageId?: string;
    error?: string;
  }> = [];

  const claimStmt = ctx.sqlite.prepare(
    "UPDATE scheduled_sends SET status = 'sending', updated_at = ? WHERE id = ? AND status = 'pending'"
  );

  for (const row of dueRows) {
    const claimRes = claimStmt.run(Date.now(), row.id);
    if (claimRes.changes !== 1) continue;
    processed += 1;

    const payload = safeParsePayload(row.payloadJson, row.accountId);
    try {
      const attachments = resolveScheduledAttachments(payload.attachments);
      const sendRes = await sendMailViaAccount(
        {
          accountId: payload.accountId,
          to: payload.to,
          cc: payload.cc,
          bcc: payload.bcc,
          subject: payload.subject,
          textBody: payload.textBody,
          htmlBody: payload.htmlBody,
          inReplyTo: payload.inReplyTo,
          references: payload.references,
          attachments,
        },
        options.sendOptions
      );

      ctx.db
        .update(scheduledSends)
        .set({ status: "sent", errorMessage: null, updatedAt: Date.now() })
        .where(eq(scheduledSends.id, row.id))
        .run();

      removeScheduledAttachmentFiles(payload.attachments);
      if (payload.draftMessageId) {
        permanentlyDeleteMessage(payload.draftMessageId, { requireDraft: true });
      }

      sent += 1;
      results.push({ id: row.id, status: "sent", messageId: sendRes.messageId });
    } catch (err) {
      const safeErr = redactString(err instanceof Error ? err.message : "定时邮件发送失败").slice(
        0,
        400
      );
      const nextRetry = row.retryCount + 1;
      const permanent = isPermanentSendFailure(err) || nextRetry >= MAX_RETRY_COUNT;
      const nextStatus: ScheduledSendStatus = permanent ? "failed" : "pending";
      const nextSendAt = permanent ? row.sendAt : Date.now() + nextRetry * 60_000;

      ctx.db
        .update(scheduledSends)
        .set({
          status: nextStatus,
          retryCount: nextRetry,
          sendAt: nextSendAt,
          errorMessage: safeErr,
          updatedAt: Date.now(),
        })
        .where(eq(scheduledSends.id, row.id))
        .run();

      if (permanent) {
        removeScheduledAttachmentFiles(payload.attachments);
      }

      failed += 1;
      results.push({ id: row.id, status: nextStatus, error: safeErr });
    }
  }

  return { processed, sent, failed, results };
}
