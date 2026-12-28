import { NextRequest, NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { guardDemoModeMutation } from "@/lib/demo-mode";
import {
  cancelScheduledSend,
  createScheduledSend,
  listScheduledSends,
  ScheduledQueueLimitError,
} from "@/lib/mail/scheduled-send-service";
import { type OutboundAttachmentInput } from "@/lib/mail/smtp-send";
import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_COUNT,
  MAX_TOTAL_ATTACHMENTS_BYTES,
} from "@/lib/security/attachments";
import { guardMutatingRequest, guardReadRequest } from "@/lib/security/http-guard";
import type { ScheduledSendStatus } from "@/lib/v2-types";

const ALLOWED_STATUSES = new Set<ScheduledSendStatus>([
  "pending",
  "sending",
  "sent",
  "failed",
  "canceled",
]);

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

export async function GET(req: NextRequest): Promise<NextResponse> {
  const denied = guardReadRequest(req);
  if (denied) return denied;

  const url = new URL(req.url);
  const accountId = url.searchParams.get("accountId") ?? undefined;
  const statusRaw = url.searchParams.get("status") ?? undefined;

  if (accountId && accountId.length > 128) {
    return NextResponse.json({ error: "账号参数无效" }, { status: 400 });
  }
  if (statusRaw && !ALLOWED_STATUSES.has(statusRaw as ScheduledSendStatus)) {
    return NextResponse.json({ error: "定时发送状态过滤参数无效" }, { status: 400 });
  }

  const items = listScheduledSends({
    accountId: accountId || undefined,
    status: statusRaw as ScheduledSendStatus | undefined,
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
      const sendAtRaw = Number(form.get("sendAt"));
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

      const record = createScheduledSend({
        accountId,
        sendAt: sendAtRaw,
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
  return NextResponse.json({ ok: true, scheduledSend: res.record });
}
