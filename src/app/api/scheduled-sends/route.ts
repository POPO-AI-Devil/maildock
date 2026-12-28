import { NextRequest, NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { guardDemoModeMutation } from "@/lib/demo-mode";
import {
  cancelScheduledSend,
  createScheduledSend,
  listScheduledSends,
  ScheduledQueueLimitError,
} from "@/lib/mail/scheduled-send-service";
import type {
  OutboundAttachmentInput,
  OutboundInlineAttachmentInput,
} from "@/lib/mail/smtp-send";
import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_COUNT,
  MAX_TOTAL_ATTACHMENTS_BYTES,
} from "@/lib/security/attachments";
import {
  MAX_INLINE_IMAGE_BYTES,
  MAX_INLINE_IMAGE_COUNT,
} from "@/lib/security/compose-sanitizer";
import { guardMutatingRequest, guardReadRequest } from "@/lib/security/http-guard";
import type { ScheduledSendStatus } from "@/lib/v2-types";
import type { ScheduledSendKind } from "@/lib/v22-types";

const ALLOWED_STATUSES = new Set<ScheduledSendStatus>([
  "pending",
  "sending",
  "sent",
  "failed",
  "canceled",
]);

const ALLOWED_KINDS = new Set<ScheduledSendKind>(["scheduled", "undo_grace"]);

function splitAddressString(raw: FormDataEntryValue | null): string[] {
  if (typeof raw !== "string") return [];
  return raw
    .split(/[,;，；\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const forwardAttachmentListSchema = z
  .array(
    z.object({
      messageId: z.string().min(1).max(128),
      attachmentId: z.string().min(1).max(128),
    })
  )
  .max(MAX_ATTACHMENT_COUNT);

const inlineAttachmentCidsSchema = z.array(z.string().min(1).max(128)).max(MAX_INLINE_IMAGE_COUNT);

export async function GET(req: NextRequest): Promise<NextResponse> {
  const denied = guardReadRequest(req);
  if (denied) return denied;

  const url = new URL(req.url);
  const accountId = url.searchParams.get("accountId") ?? undefined;
  const statusRaw = url.searchParams.get("status") ?? undefined;
  const kindRaw = url.searchParams.get("kind") ?? undefined;

  if (accountId && accountId.length > 128) {
    return NextResponse.json({ error: "账号参数无效" }, { status: 400 });
  }
  if (statusRaw && !ALLOWED_STATUSES.has(statusRaw as ScheduledSendStatus)) {
    return NextResponse.json({ error: "定时发送状态过滤参数无效" }, { status: 400 });
  }
  if (kindRaw && !ALLOWED_KINDS.has(kindRaw as ScheduledSendKind)) {
    return NextResponse.json({ error: "定时发送类型过滤参数无效" }, { status: 400 });
  }

  const items = listScheduledSends({
    accountId: accountId || undefined,
    status: statusRaw as ScheduledSendStatus | undefined,
    kind: kindRaw as ScheduledSendKind | undefined,
  });

  return NextResponse.json({ scheduledSends: items });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const demoBlocked = guardDemoModeMutation("创建定时发送任务");
  if (demoBlocked) return demoBlocked;

  const contentLengthHeader = req.headers.get("content-length");
  if (contentLengthHeader) {
    const len = Number(contentLengthHeader);
    if (Number.isFinite(len) && len > MAX_TOTAL_ATTACHMENTS_BYTES + 5 * 1024 * 1024) {
      return NextResponse.json(
        { error: "请求体过大，超出邮件与附件大小限制。" },
        { status: 413 }
      );
    }
  }

  try {
    const contentType = req.headers.get("content-type")?.toLowerCase() ?? "";

    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      const accountId = String(form.get("accountId") ?? "").trim();
      const kindEntry = form.get("kind");
      const kindRaw = typeof kindEntry === "string" && kindEntry.trim() ? kindEntry.trim() : undefined;
      if (kindRaw && !ALLOWED_KINDS.has(kindRaw as ScheduledSendKind)) {
        return NextResponse.json({ error: "无效的发送队列类型" }, { status: 400 });
      }
      const kind = kindRaw as ScheduledSendKind | undefined;

      const sendAtEntry = form.get("sendAt");
      const sendAt =
        typeof sendAtEntry === "string" && sendAtEntry.trim() ? Number(sendAtEntry) : undefined;
      const delayEntry = form.get("delaySeconds");
      const delaySeconds =
        typeof delayEntry === "string" && delayEntry.trim() ? Number(delayEntry) : undefined;

      const draftIdRaw = form.get("draftId") ?? form.get("draftMessageId");
      const to = splitAddressString(form.get("to"));
      const cc = splitAddressString(form.get("cc"));
      const bcc = splitAddressString(form.get("bcc"));
      const subject = String(form.get("subject") ?? "");
      const textBody = String(form.get("textBody") ?? "");
      const htmlBodyRaw = form.get("htmlBody");
      const htmlBody = typeof htmlBodyRaw === "string" && htmlBodyRaw ? htmlBodyRaw : undefined;
      const inReplyToRaw = form.get("inReplyTo");
      const inReplyTo = typeof inReplyToRaw === "string" && inReplyToRaw ? inReplyToRaw : undefined;
      const referencesRaw = form.get("references");
      const references =
        typeof referencesRaw === "string" && referencesRaw ? referencesRaw : undefined;

      const fwdRaw = form.get("forwardAttachments");
      const forwardAttachments =
        typeof fwdRaw === "string" && fwdRaw.trim()
          ? forwardAttachmentListSchema.parse(JSON.parse(fwdRaw))
          : undefined;

      const fileEntries = form.getAll("attachments");
      if (fileEntries.length + (forwardAttachments?.length ?? 0) > MAX_ATTACHMENT_COUNT) {
        return NextResponse.json(
          { error: `最多支持携带 ${MAX_ATTACHMENT_COUNT} 个附件。` },
          { status: 400 }
        );
      }

      const attachments: OutboundAttachmentInput[] = [];
      let totalSize = 0;
      for (const entry of fileEntries) {
        if (!(entry instanceof File)) continue;
        if (entry.size > MAX_ATTACHMENT_BYTES) {
          return NextResponse.json(
            { error: `附件 ${entry.name} 超过单文件 10MB 限制。` },
            { status: 400 }
          );
        }
        totalSize += entry.size;
        if (totalSize > MAX_TOTAL_ATTACHMENTS_BYTES) {
          return NextResponse.json(
            { error: "附件总大小超过 25MB 限制。" },
            { status: 400 }
          );
        }
        attachments.push({
          filename: entry.name || "attachment.bin",
          mimeType: entry.type || "application/octet-stream",
          content: Buffer.from(await entry.arrayBuffer()),
        });
      }

      const inlineEntries = form.getAll("inlineAttachments").filter((e): e is File => e instanceof File);
      if (inlineEntries.length > MAX_INLINE_IMAGE_COUNT) {
        return NextResponse.json(
          { error: `最多支持插入 ${MAX_INLINE_IMAGE_COUNT} 张行内图片。` },
          { status: 400 }
        );
      }

      const inlineCidsRaw = form.get("inlineAttachmentCids");
      const inlineCids =
        typeof inlineCidsRaw === "string" && inlineCidsRaw.trim()
          ? inlineAttachmentCidsSchema.parse(JSON.parse(inlineCidsRaw))
          : [];

      const inlineAttachments: OutboundInlineAttachmentInput[] = [];
      for (let i = 0; i < inlineEntries.length; i++) {
        const entry = inlineEntries[i]!;
        const cid = inlineCids[i];
        if (!cid) {
          return NextResponse.json(
            { error: "行内图片缺少对应的 Content-ID 标识。" },
            { status: 400 }
          );
        }
        if (entry.size > MAX_INLINE_IMAGE_BYTES) {
          return NextResponse.json(
            { error: `行内图片 ${entry.name} 超过单张 5MB 限制。` },
            { status: 400 }
          );
        }
        totalSize += entry.size;
        if (totalSize > MAX_TOTAL_ATTACHMENTS_BYTES) {
          return NextResponse.json(
            { error: "行内图片与附件总大小超过 25MB 限制。" },
            { status: 400 }
          );
        }
        inlineAttachments.push({
          cid,
          filename: entry.name || `${cid}.png`,
          mimeType: entry.type || "image/png",
          content: Buffer.from(await entry.arrayBuffer()),
        });
      }

      const record = createScheduledSend({
        accountId,
        kind,
        delaySeconds,
        sendAt,
        draftMessageId: typeof draftIdRaw === "string" && draftIdRaw ? draftIdRaw : undefined,
        to,
        cc,
        bcc,
        subject,
        textBody,
        htmlBody,
        inReplyTo,
        references,
        attachments,
        inlineAttachments,
        forwardAttachments,
      });

      return NextResponse.json({ ok: true, scheduledSend: record }, { status: 201 });
    }

    const body = await req.json();
    const record = createScheduledSend(body);
    return NextResponse.json({ ok: true, scheduledSend: record }, { status: 201 });
  } catch (err) {
    if (err instanceof ScheduledQueueLimitError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    if (err instanceof ZodError || err instanceof SyntaxError) {
      return NextResponse.json(
        {
          error:
            err instanceof ZodError
              ? err.issues[0]?.message || "定时发送参数无效"
              : "请求 JSON 格式无效",
        },
        { status: 400 }
      );
    }
    const msg = err instanceof Error ? err.message : "创建定时发送失败";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const demoBlocked = guardDemoModeMutation("撤回或取消发送任务");
  if (demoBlocked) return demoBlocked;

  const url = new URL(req.url);
  let id = url.searchParams.get("id")?.trim() ?? "";

  if (!id) {
    try {
      const rawText = await req.text();
      if (rawText.trim()) {
        const parsed = z.object({ id: z.string().trim().min(1).max(128) }).parse(JSON.parse(rawText));
        id = parsed.id;
      }
    } catch {
      return NextResponse.json({ error: "缺少或无效的定时任务 ID" }, { status: 400 });
    }
  }

  if (!id || id.length > 128) {
    return NextResponse.json({ error: "缺少或无效的定时任务 ID" }, { status: 400 });
  }

  const res = cancelScheduledSend(id);
  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: res.statusCode });
  }
  return NextResponse.json({
    ok: true,
    scheduledSend: res.record,
    draft: res.draftPayload,
  });
}
