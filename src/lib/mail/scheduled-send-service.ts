import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { and, asc, eq, lt, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { getDbContext } from "@/db";
import { accounts, scheduledSends } from "@/db/schema";
import { isDemoMode } from "@/lib/demo-mode";
import { redactString } from "@/lib/logger";
import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_COUNT,
  MAX_TOTAL_ATTACHMENTS_BYTES,
  sanitizeFilename,
  validateBatchAttachments,
} from "@/lib/security/attachments";
import {
  MAX_INLINE_IMAGE_BYTES,
  MAX_INLINE_IMAGE_COUNT,
  htmlToPlainTextFallback,
  sanitizeComposeHtml,
  validateInlineCidImagesBatch,
} from "@/lib/security/compose-sanitizer";
import { getStoragePaths } from "@/lib/security/config-isolation";
import { SsrfBlockedError } from "@/lib/security/ssrf";
import type {
  ScheduledSendAttachmentPayload,
  ScheduledSendPayload,
  ScheduledSendRecord,
  ScheduledSendStatus,
} from "@/lib/v2-types";
import {
  parseScheduledSendKind,
  type InlineAttachmentMeta,
  type ScheduledSendKind,
} from "@/lib/v22-types";
import { getDownloadableAttachment, permanentlyDeleteMessage } from "./message-service";
import {
  sendMailViaAccount,
  type OutboundAttachmentInput,
  type OutboundInlineAttachmentInput,
  type SendMailOptions,
} from "./smtp-send";
import { resolveSafeAttachmentPath } from "./storage-service";

const MAX_SCHEDULE_HORIZON_MS = 365 * 24 * 60 * 60 * 1000;
const MAX_RETRY_COUNT = 3;
export const MAX_PENDING_SCHEDULED_SENDS = 50;
export const STALE_SENDING_TIMEOUT_MS = 10 * 60 * 1000;
export const ALLOWED_UNDO_GRACE_DELAYS = [30, 60, 120] as const;
const ALLOWED_UNDO_GRACE_DELAY_SET = new Set<number>(ALLOWED_UNDO_GRACE_DELAYS);

export class ScheduledQueueLimitError extends Error {
  public readonly statusCode = 429;

  constructor(message: string) {
    super(message);
    this.name = "ScheduledQueueLimitError";
  }
}

export interface ScheduledSendRecordV22 extends ScheduledSendRecord {
  kind: ScheduledSendKind;
  htmlBody: string | null;
  inlineAttachments: InlineAttachmentMeta[];
}

export interface RestoredUndoAttachmentPayload {
  filename: string;
  mimeType: string;
  contentBase64: string;
}

export interface RestoredUndoInlineImagePayload {
  cid: string;
  filename: string;
  mimeType: string;
  contentBase64: string;
}

export interface RestoredUndoDraftPayload {
  accountId: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  textBody: string;
  htmlBody?: string;
  inReplyTo?: string;
  references?: string;
  draftMessageId?: string;
  restoredAttachments?: RestoredUndoAttachmentPayload[];
  restoredInlineImages?: RestoredUndoInlineImagePayload[];
  droppedAttachments?: string[];
  droppedInlineImagesCount?: number;
  kind: ScheduledSendKind;
}

const MAX_UNDO_RESTORE_TOTAL_BYTES = 4 * 1024 * 1024; // 4 MiB total binary restore budget per undo

export const createScheduledSendSchema = z.object({
  accountId: z.string().trim().min(1, "请选择发件账号").max(128),
  kind: z.enum(["scheduled", "undo_grace"]).optional(),
  delaySeconds: z.coerce.number().int().finite("撤回缓冲秒数无效").optional(),
  sendAt: z.coerce.number().int().finite("定时发送时间无效").optional(),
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
  inlineAttachments: z
    .array(
      z.object({
        cid: z.string().min(1).max(128),
        filename: z.string().min(1).max(255),
        mimeType: z.string().min(1).max(120),
        contentBase64: z.string().max(Math.ceil((MAX_INLINE_IMAGE_BYTES * 4) / 3) + 64),
      })
    )
    .max(MAX_INLINE_IMAGE_COUNT)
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

function saveScheduledBinaryFile(prefix: "sched-" | "sched-inline-", content: Buffer): string {
  const { attachmentsDir } = getStoragePaths();
  fs.mkdirSync(attachmentsDir, { recursive: true, mode: 0o700 });
  const key = `${prefix}${crypto.randomUUID()}.bin`;
  fs.writeFileSync(path.join(attachmentsDir, key), content, { mode: 0o600 });
  return key;
}

function removeScheduledStorageKeys(keys: Array<string | undefined>): void {
  if (!keys.length) return;
  const { attachmentsDir } = getStoragePaths();

  for (const rawKey of keys) {
    if (!rawKey) continue;
    const trimmed = rawKey.trim();
    if (!trimmed.startsWith("sched-")) continue;
    const resolved = resolveSafeAttachmentPath(attachmentsDir, trimmed);
    if (!resolved.ok) continue;
    try {
      fs.unlinkSync(resolved.filePath);
    } catch {
      // Ignore cleanup errors
    }
  }
}

function removeScheduledAttachmentFiles(attachmentsList?: ScheduledSendAttachmentPayload[]): void {
  if (!attachmentsList?.length) return;
  removeScheduledStorageKeys(attachmentsList.map((a) => a.storageKey));
}

function removeScheduledInlineFiles(inlineList?: InlineAttachmentMeta[]): void {
  if (!inlineList?.length) return;
  removeScheduledStorageKeys(inlineList.map((a) => a.storageKey));
}

function safeParseInlineAttachments(rawJson: string | null | undefined): InlineAttachmentMeta[] {
  if (!rawJson) return [];
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: InlineAttachmentMeta[] = [];
    for (const item of parsed) {
      if (
        item &&
        typeof item === "object" &&
        typeof (item as InlineAttachmentMeta).cid === "string" &&
        typeof (item as InlineAttachmentMeta).filename === "string" &&
        typeof (item as InlineAttachmentMeta).mimeType === "string" &&
        typeof (item as InlineAttachmentMeta).size === "number"
      ) {
        out.push({
          cid: (item as InlineAttachmentMeta).cid,
          filename: (item as InlineAttachmentMeta).filename,
          mimeType: (item as InlineAttachmentMeta).mimeType,
          size: (item as InlineAttachmentMeta).size,
          ...(typeof (item as InlineAttachmentMeta).storageKey === "string"
            ? { storageKey: (item as InlineAttachmentMeta).storageKey }
            : {}),
        });
      }
    }
    return out;
  } catch {
    return [];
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

function toScheduledSendRecord(row: typeof scheduledSends.$inferSelect): ScheduledSendRecordV22 {
  const payload = safeParsePayload(row.payloadJson, row.accountId);
  const effectiveHtmlBody = row.htmlBody ?? payload.htmlBody ?? null;
  if (effectiveHtmlBody && !payload.htmlBody) {
    payload.htmlBody = effectiveHtmlBody;
  }
  const inlineMetas = safeParseInlineAttachments(row.inlineAttachmentsJson).map((m) => ({
    cid: m.cid,
    filename: m.filename,
    mimeType: m.mimeType,
    size: m.size,
  }));

  return {
    id: row.id,
    accountId: row.accountId,
    payload,
    sendAt: row.sendAt,
    status: row.status as ScheduledSendStatus,
    kind: parseScheduledSendKind(row.kind),
    htmlBody: effectiveHtmlBody,
    inlineAttachments: inlineMetas,
    errorMessage: row.errorMessage,
    retryCount: row.retryCount,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export interface CreateScheduledSendDirectInput {
  accountId: string;
  kind?: ScheduledSendKind;
  delaySeconds?: number;
  sendAt?: number;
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
  inlineAttachments?: OutboundInlineAttachmentInput[];
  forwardAttachments?: Array<{ messageId: string; attachmentId: string }>;
}

export function createScheduledSend(
  rawInput: CreateScheduledSendDirectInput | z.input<typeof createScheduledSendSchema>,
  options: { nowMs?: number; allowLoopbackMock?: boolean } = {}
): ScheduledSendRecordV22 {
  const now = options.nowMs ?? Date.now();
  const allowMock = Boolean(
    options.allowLoopbackMock || process.env.MAILDOCK_ALLOW_LOCAL_MOCK_MAIL === "1"
  );

  const rawAttachmentsInput = (rawInput.attachments ?? []) as Array<
    OutboundAttachmentInput | { filename: string; mimeType: string; contentBase64: string }
  >;
  const rawInlineInput = (rawInput.inlineAttachments ?? []) as Array<
    | OutboundInlineAttachmentInput
    | { cid: string; filename: string; mimeType: string; contentBase64: string }
  >;

  const hasBufferAttachments = rawAttachmentsInput.some(
    (a) => "content" in a && Buffer.isBuffer(a.content)
  );
  const hasBufferInline = rawInlineInput.some(
    (a) => "content" in a && Buffer.isBuffer(a.content)
  );

  const normalizedMeta = createScheduledSendSchema.parse({
    ...rawInput,
    attachments: hasBufferAttachments ? undefined : rawAttachmentsInput,
    inlineAttachments: hasBufferInline ? undefined : rawInlineInput,
  });

  const kind: ScheduledSendKind = parseScheduledSendKind(normalizedMeta.kind);

  let resolvedSendAt: number;
  if (kind === "undo_grace") {
    if (normalizedMeta.delaySeconds !== undefined) {
      if (!ALLOWED_UNDO_GRACE_DELAY_SET.has(normalizedMeta.delaySeconds)) {
        throw new Error("邮件撤回延迟仅支持 30、60 或 120 秒。");
      }
      resolvedSendAt = now + normalizedMeta.delaySeconds * 1000;
    } else if (normalizedMeta.sendAt !== undefined) {
      if (normalizedMeta.sendAt <= now || normalizedMeta.sendAt > now + 125_000) {
        throw new Error("撤回缓冲到期时间必须在 1 秒至 120 秒之间。");
      }
      resolvedSendAt = normalizedMeta.sendAt;
    } else {
      throw new Error("创建撤回缓冲任务必须指定 30、60 或 120 秒的 delaySeconds。");
    }
  } else {
    if (normalizedMeta.sendAt === undefined) {
      throw new Error("定时发送时间无效。");
    }
    if (normalizedMeta.sendAt <= now) {
      throw new Error("定时发送时间必须晚于当前时间。");
    }
    if (normalizedMeta.sendAt > now + MAX_SCHEDULE_HORIZON_MS) {
      throw new Error("定时发送时间不能超过未来 365 天。");
    }
    resolvedSendAt = normalizedMeta.sendAt;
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

  const resolvedInlineBuffers: OutboundInlineAttachmentInput[] = [];
  for (const item of rawInlineInput) {
    if ("content" in item && Buffer.isBuffer(item.content)) {
      resolvedInlineBuffers.push(item);
    } else if ("contentBase64" in item) {
      resolvedInlineBuffers.push({
        cid: item.cid,
        filename: item.filename,
        mimeType: item.mimeType,
        content: Buffer.from(item.contentBase64, "base64"),
      });
    }
  }

  const regularBytesTotal = resolvedBuffers.reduce((sum, a) => sum + a.content.length, 0);
  const validatedInline = validateInlineCidImagesBatch(
    resolvedInlineBuffers,
    Math.max(0, MAX_TOTAL_ATTACHMENTS_BYTES - regularBytesTotal)
  );
  const allowedCidsSet = new Set(validatedInline.map((v) => v.cid));

  const sanitizedHtml = normalizedMeta.htmlBody?.trim()
    ? sanitizeComposeHtml(normalizedMeta.htmlBody, { allowedCids: allowedCidsSet }) || undefined
    : undefined;

  const effectiveTextBody =
    normalizedMeta.textBody.trim().length > 0
      ? normalizedMeta.textBody
      : sanitizedHtml
        ? htmlToPlainTextFallback(sanitizedHtml)
        : normalizedMeta.textBody;

  const storedAttachments: ScheduledSendAttachmentPayload[] = [];
  const storedInlineMetas: InlineAttachmentMeta[] = [];

  try {
    for (let idx = 0; idx < resolvedBuffers.length; idx++) {
      const item = resolvedBuffers[idx]!;
      const safeName = policyCheck.items[idx]?.safeFilename ?? sanitizeFilename(item.filename);
      const safeMime = policyCheck.items[idx]?.normalizedMime ?? "application/octet-stream";
      const storageKey = saveScheduledBinaryFile("sched-", item.content);
      storedAttachments.push({
        filename: safeName,
        mimeType: safeMime,
        storageKey,
        size: item.content.length,
      });
    }

    for (const inlineItem of validatedInline) {
      const storageKey = saveScheduledBinaryFile("sched-inline-", inlineItem.content);
      storedInlineMetas.push({
        cid: inlineItem.cid,
        filename: inlineItem.safeFilename,
        mimeType: inlineItem.normalizedMime,
        size: inlineItem.size,
        storageKey,
      });
    }

    const draftId = normalizedMeta.draftMessageId || normalizedMeta.draftId;
    const payload: ScheduledSendPayload = {
      accountId: normalizedMeta.accountId,
      to,
      ...(cc.length > 0 ? { cc } : {}),
      ...(bcc.length > 0 ? { bcc } : {}),
      subject: normalizedMeta.subject,
      textBody: effectiveTextBody,
      ...(sanitizedHtml ? { htmlBody: sanitizedHtml } : {}),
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
        sendAt: resolvedSendAt,
        status: "pending",
        kind,
        htmlBody: sanitizedHtml ?? null,
        inlineAttachmentsJson: JSON.stringify(storedInlineMetas),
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
    removeScheduledInlineFiles(storedInlineMetas);
    throw err;
  }
}

export function getScheduledSendById(id: string): ScheduledSendRecordV22 | null {
  const ctx = getDbContext();
  const row = ctx.db.select().from(scheduledSends).where(eq(scheduledSends.id, id)).get();
  if (!row) return null;
  return toScheduledSendRecord(row);
}

export function listScheduledSends(params: {
  accountId?: string;
  status?: ScheduledSendStatus;
  kind?: ScheduledSendKind;
} = {}): ScheduledSendRecordV22[] {
  const ctx = getDbContext();
  const conditions = [];
  if (params.accountId) conditions.push(eq(scheduledSends.accountId, params.accountId));
  if (params.status) conditions.push(eq(scheduledSends.status, params.status));
  if (params.kind) conditions.push(eq(scheduledSends.kind, params.kind));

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
  record?: ScheduledSendRecordV22;
  draftPayload?: RestoredUndoDraftPayload;
} {
  if (isDemoMode()) {
    return {
      ok: false,
      statusCode: 403,
      error: "演示沙箱模式已禁用「撤回或取消发送任务」操作（仅本地模拟数据，严禁发起外部网络连接）。",
    };
  }

  const ctx = getDbContext();
  const existing = ctx.db.select().from(scheduledSends).where(eq(scheduledSends.id, id)).get();
  if (!existing) {
    return { ok: false, statusCode: 404, error: "定时发送任务不存在" };
  }

  const kind = parseScheduledSendKind(existing.kind);
  const now = Date.now();
  const cancelStmt = ctx.sqlite.prepare(
    "UPDATE scheduled_sends SET status = 'canceled', updated_at = ? WHERE id = ? AND status IN ('pending', 'failed')"
  );

  const res = cancelStmt.run(now, id);
  if (res.changes !== 1) {
    const latest = ctx.db.select().from(scheduledSends).where(eq(scheduledSends.id, id)).get();
    if (!latest) {
      return { ok: false, statusCode: 404, error: "定时发送任务不存在" };
    }
    if (latest.status === "sending") {
      return { ok: false, statusCode: 409, error: "邮件正在发送中，无法撤回" };
    }
    if (latest.status === "sent") {
      return { ok: false, statusCode: 409, error: "该邮件已完成发送，无法撤回" };
    }
    if (latest.status === "canceled") {
      return { ok: false, statusCode: 409, error: "该发送任务已取消" };
    }
    return { ok: false, statusCode: 409, error: "当前状态无法撤回该发送任务" };
  }

  const payload = safeParsePayload(existing.payloadJson, existing.accountId);
  const inlineMetas = safeParseInlineAttachments(existing.inlineAttachmentsJson);

  // Only undo_grace cancellations need binary attachment/inline restoration for ComposeModal.
  // Check file size via fs.statSync BEFORE reading bytes to avoid buffering oversized files.
  const restoredInlineImages: RestoredUndoInlineImagePayload[] = [];
  const restoredAttachments: RestoredUndoAttachmentPayload[] = [];
  const droppedAttachments: string[] = [];
  let droppedInlineImagesCount = 0;

  if (kind === "undo_grace") {
    const { attachmentsDir } = getStoragePaths();
    let restoredBytesBudget = 0;

    for (const meta of inlineMetas) {
      const key = meta.storageKey?.trim();
      if (!key || !key.startsWith("sched-")) {
        droppedInlineImagesCount += 1;
        continue;
      }
      const resolved = resolveSafeAttachmentPath(attachmentsDir, key);
      if (!resolved.ok) {
        droppedInlineImagesCount += 1;
        continue;
      }
      try {
        const stat = fs.statSync(resolved.filePath);
        if (stat.size <= 0 || restoredBytesBudget + stat.size > MAX_UNDO_RESTORE_TOTAL_BYTES) {
          droppedInlineImagesCount += 1;
          continue;
        }
        const buf = fs.readFileSync(resolved.filePath);
        if (buf.length > 0 && restoredBytesBudget + buf.length <= MAX_UNDO_RESTORE_TOTAL_BYTES) {
          restoredBytesBudget += buf.length;
          restoredInlineImages.push({
            cid: meta.cid,
            filename: meta.filename,
            mimeType: meta.mimeType,
            contentBase64: buf.toString("base64"),
          });
        } else {
          droppedInlineImagesCount += 1;
        }
      } catch {
        droppedInlineImagesCount += 1;
      }
    }

    for (const att of payload.attachments ?? []) {
      const key = att.storageKey?.trim();
      if (!key || !key.startsWith("sched-")) {
        droppedAttachments.push(att.filename);
        continue;
      }
      const resolved = resolveSafeAttachmentPath(attachmentsDir, key);
      if (!resolved.ok) {
        droppedAttachments.push(att.filename);
        continue;
      }
      try {
        const stat = fs.statSync(resolved.filePath);
        if (restoredBytesBudget + stat.size > MAX_UNDO_RESTORE_TOTAL_BYTES) {
          droppedAttachments.push(att.filename);
          continue;
        }
        const buf = fs.readFileSync(resolved.filePath);
        if (restoredBytesBudget + buf.length <= MAX_UNDO_RESTORE_TOTAL_BYTES) {
          restoredBytesBudget += buf.length;
          restoredAttachments.push({
            filename: att.filename,
            mimeType: att.mimeType,
            contentBase64: buf.toString("base64"),
          });
        } else {
          droppedAttachments.push(att.filename);
        }
      } catch {
        droppedAttachments.push(att.filename);
      }
    }
  }

  removeScheduledAttachmentFiles(payload.attachments);
  removeScheduledInlineFiles(inlineMetas);

  const updated = ctx.db.select().from(scheduledSends).where(eq(scheduledSends.id, id)).get()!;
  const htmlBody = updated.htmlBody ?? payload.htmlBody;

  const draftPayload: RestoredUndoDraftPayload = {
    accountId: payload.accountId,
    to: payload.to,
    cc: payload.cc ?? [],
    bcc: payload.bcc ?? [],
    subject: payload.subject,
    textBody: payload.textBody,
    ...(htmlBody ? { htmlBody } : {}),
    ...(payload.inReplyTo ? { inReplyTo: payload.inReplyTo } : {}),
    ...(payload.references ? { references: payload.references } : {}),
    ...(payload.draftMessageId ? { draftMessageId: payload.draftMessageId } : {}),
    ...(restoredAttachments.length > 0 ? { restoredAttachments } : {}),
    ...(restoredInlineImages.length > 0 ? { restoredInlineImages } : {}),
    ...(droppedAttachments.length > 0 ? { droppedAttachments } : {}),
    ...(droppedInlineImagesCount > 0 ? { droppedInlineImagesCount } : {}),
    kind,
  };

  return {
    ok: true,
    statusCode: 200,
    record: toScheduledSendRecord(updated),
    draftPayload,
  };
}

function isPermanentSendFailure(err: unknown): boolean {
  if (err instanceof SsrfBlockedError) return true;
  const msg = err instanceof Error ? err.message : "";
  return (
    msg.includes("发件账号不存在") ||
    msg.includes("收件人") ||
    msg.includes("认证失败") ||
    msg.includes("附件安全") ||
    msg.includes("内联图片") ||
    msg.includes("非法")
  );
}

function resolveScheduledAttachments(
  items?: ScheduledSendAttachmentPayload[]
): OutboundAttachmentInput[] {
  if (!items?.length) return [];
  const { attachmentsDir } = getStoragePaths();
  const out: OutboundAttachmentInput[] = [];

  for (const item of items) {
    if (item.storageKey) {
      const trimmedKey = item.storageKey.trim();
      if (!trimmedKey.startsWith("sched-")) {
        throw new Error("非法的定时发送附件路径。");
      }
      const resolved = resolveSafeAttachmentPath(attachmentsDir, trimmedKey);
      if (!resolved.ok) {
        if (resolved.reason === "missing") {
          throw new Error(`定时发送附件实体缺失：${item.filename}`);
        }
        throw new Error("非法的定时发送附件路径（拒绝符号链接或越界路径）。");
      }
      out.push({
        filename: item.filename,
        mimeType: item.mimeType,
        content: fs.readFileSync(resolved.filePath),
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

function resolveScheduledInlineAttachments(
  items: InlineAttachmentMeta[]
): OutboundInlineAttachmentInput[] {
  if (!items.length) return [];
  const { attachmentsDir } = getStoragePaths();
  const out: OutboundInlineAttachmentInput[] = [];

  for (const item of items) {
    if (!item.storageKey) continue;
    const trimmedKey = item.storageKey.trim();
    if (!trimmedKey.startsWith("sched-inline-")) {
      throw new Error("非法的定时发送内联图片路径。");
    }
    const resolved = resolveSafeAttachmentPath(attachmentsDir, trimmedKey);
    if (!resolved.ok) {
      if (resolved.reason === "missing") {
        throw new Error(`定时发送内联图片缺失：${item.filename}`);
      }
      throw new Error("非法的定时发送内联图片路径（拒绝符号链接或越界路径）。");
    }
    out.push({
      cid: item.cid,
      filename: item.filename,
      mimeType: item.mimeType,
      content: fs.readFileSync(resolved.filePath),
    });
  }
  return out;
}

export interface SendScheduledNowResult {
  ok: boolean;
  statusCode: number;
  code?: "NOT_FOUND" | "ALREADY_SENDING" | "ALREADY_SENT" | "ALREADY_CANCELED" | "ALREADY_FAILED" | "DEMO_BLOCKED" | "SEND_FAILED";
  error?: string;
  messageId?: string;
  smtpMessageId?: string;
  record?: ScheduledSendRecordV22;
}

/**
 * Atomically claims a pending scheduled/undo_grace send job (`pending` -> `sending`)
 * and immediately dispatches it via SMTP. Concurrent calls on the same job are guaranteed
 * to send at most once.
 */
export async function sendScheduledSendNow(
  id: string,
  options: {
    sendOptions?: SendMailOptions;
    sendMailFn?: typeof sendMailViaAccount;
  } = {}
): Promise<SendScheduledNowResult> {
  if (isDemoMode()) {
    return {
      ok: false,
      statusCode: 403,
      code: "DEMO_BLOCKED",
      error: "演示沙箱模式已禁用「立即发送邮件」操作（仅本地模拟数据，严禁发起外部网络连接）。",
    };
  }

  const ctx = getDbContext();
  const claimStmt = ctx.sqlite.prepare(
    "UPDATE scheduled_sends SET status = 'sending', updated_at = ? WHERE id = ? AND (status = 'pending' OR (status = 'failed' AND kind = 'undo_grace' AND retry_count < ?))"
  );
  const claimRes = claimStmt.run(Date.now(), id, MAX_RETRY_COUNT);

  if (claimRes.changes !== 1) {
    const existing = ctx.db.select().from(scheduledSends).where(eq(scheduledSends.id, id)).get();
    if (!existing) {
      return {
        ok: false,
        statusCode: 404,
        code: "NOT_FOUND",
        error: "待发送任务不存在",
      };
    }
    const record = toScheduledSendRecord(existing);
    if (existing.status === "sending") {
      return {
        ok: false,
        statusCode: 409,
        code: "ALREADY_SENDING",
        error: "邮件正在发送中，请勿重复触发",
        record,
      };
    }
    if (existing.status === "sent") {
      return {
        ok: false,
        statusCode: 409,
        code: "ALREADY_SENT",
        error: "该邮件已发送完成",
        record,
      };
    }
    if (existing.status === "canceled") {
      return {
        ok: false,
        statusCode: 409,
        code: "ALREADY_CANCELED",
        error: "该邮件已撤回取消",
        record,
      };
    }
    return {
      ok: false,
      statusCode: 409,
      code: "ALREADY_FAILED",
      error: existing.errorMessage || "该邮件发送已失败",
      record,
    };
  }

  const claimedRow = ctx.db.select().from(scheduledSends).where(eq(scheduledSends.id, id)).get()!;
  const payload = safeParsePayload(claimedRow.payloadJson, claimedRow.accountId);
  const inlineMetas = safeParseInlineAttachments(claimedRow.inlineAttachmentsJson);
  const htmlBody = claimedRow.htmlBody ?? payload.htmlBody;
  const dispatchFn = options.sendMailFn ?? sendMailViaAccount;

  try {
    const attachments = resolveScheduledAttachments(payload.attachments);
    const inlineAttachments = resolveScheduledInlineAttachments(inlineMetas);
    const sendRes = await dispatchFn(
      {
        accountId: payload.accountId,
        to: payload.to,
        cc: payload.cc,
        bcc: payload.bcc,
        subject: payload.subject,
        textBody: payload.textBody,
        htmlBody,
        inReplyTo: payload.inReplyTo,
        references: payload.references,
        attachments,
        inlineAttachments,
      },
      options.sendOptions
    );

    ctx.db
      .update(scheduledSends)
      .set({ status: "sent", errorMessage: null, updatedAt: Date.now() })
      .where(eq(scheduledSends.id, id))
      .run();

    removeScheduledAttachmentFiles(payload.attachments);
    removeScheduledInlineFiles(inlineMetas);
    if (payload.draftMessageId) {
      permanentlyDeleteMessage(payload.draftMessageId, { requireDraft: true });
    }

    const updated = ctx.db.select().from(scheduledSends).where(eq(scheduledSends.id, id)).get()!;
    return {
      ok: true,
      statusCode: 200,
      messageId: sendRes.messageId,
      smtpMessageId: sendRes.smtpMessageId,
      record: toScheduledSendRecord(updated),
    };
  } catch (err) {
    const safeErr = redactString(err instanceof Error ? err.message : "立即发送邮件失败").slice(
      0,
      400
    );
    const nextRetry = claimedRow.retryCount + 1;
    ctx.db
      .update(scheduledSends)
      .set({
        status: "failed",
        retryCount: nextRetry,
        errorMessage: safeErr,
        updatedAt: Date.now(),
      })
      .where(eq(scheduledSends.id, id))
      .run();

    const keepForUndoRetry =
      parseScheduledSendKind(claimedRow.kind) === "undo_grace" && nextRetry < MAX_RETRY_COUNT;
    if (!keepForUndoRetry) {
      removeScheduledAttachmentFiles(payload.attachments);
      removeScheduledInlineFiles(inlineMetas);
    }

    const updated = ctx.db.select().from(scheduledSends).where(eq(scheduledSends.id, id)).get()!;
    return {
      ok: false,
      statusCode: err instanceof SsrfBlockedError ? 400 : 500,
      code: "SEND_FAILED",
      error: safeErr,
      record: toScheduledSendRecord(updated),
    };
  }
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
    const staleInline = safeParseInlineAttachments(stale.inlineAttachmentsJson);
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
      removeScheduledInlineFiles(staleInline);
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
    const inlineMetas = safeParseInlineAttachments(row.inlineAttachmentsJson);
    const htmlBody = row.htmlBody ?? payload.htmlBody;
    try {
      const attachments = resolveScheduledAttachments(payload.attachments);
      const inlineAttachments = resolveScheduledInlineAttachments(inlineMetas);
      const sendRes = await sendMailViaAccount(
        {
          accountId: payload.accountId,
          to: payload.to,
          cc: payload.cc,
          bcc: payload.bcc,
          subject: payload.subject,
          textBody: payload.textBody,
          htmlBody,
          inReplyTo: payload.inReplyTo,
          references: payload.references,
          attachments,
          inlineAttachments,
        },
        options.sendOptions
      );

      ctx.db
        .update(scheduledSends)
        .set({ status: "sent", errorMessage: null, updatedAt: Date.now() })
        .where(eq(scheduledSends.id, row.id))
        .run();

      removeScheduledAttachmentFiles(payload.attachments);
      removeScheduledInlineFiles(inlineMetas);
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
        removeScheduledInlineFiles(inlineMetas);
      }

      failed += 1;
      results.push({ id: row.id, status: nextStatus, error: safeErr });
    }
  }

  return { processed, sent, failed, results };
}
