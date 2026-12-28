import { NextRequest, NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { guardDemoModeMutation } from "@/lib/demo-mode";
import { permanentlyDeleteMessage } from "@/lib/mail/message-service";
import { sendMailViaAccount, type OutboundAttachmentInput } from "@/lib/mail/smtp-send";
import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_COUNT,
  MAX_TOTAL_ATTACHMENTS_BYTES,
} from "@/lib/security/attachments";
import { guardMutatingRequest } from "@/lib/security/http-guard";
import { SsrfBlockedError } from "@/lib/security/ssrf";

const forwardAttachmentRefSchema = z.object({
  messageId: z.string().min(1).max(128),
  attachmentId: z.string().min(1).max(128),
});

const jsonSendSchema = z.object({
  accountId: z.string().min(1, "请选择发件账号").max(128),
  draftId: z.string().max(128).optional(),
  to: z.array(z.string().trim().min(1).max(254)).min(1, "请填写至少一个收件人").max(50),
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
  forwardAttachments: z.array(forwardAttachmentRefSchema).max(MAX_ATTACHMENT_COUNT).optional(),
});

function splitAddressString(raw: FormDataEntryValue | null): string[] {
  if (typeof raw !== "string") return [];
  return raw
    .split(/[,;，；\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const demoBlocked = guardDemoModeMutation("发送邮件");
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
      const draftIdRaw = form.get("draftId");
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

      if (!accountId || accountId.length > 128) {
        return NextResponse.json({ error: "发件账号参数无效" }, { status: 400 });
      }
      if (to.length === 0 || to.length > 50 || cc.length > 50 || bcc.length > 50) {
        return NextResponse.json({ error: "收件人/抄送/密送数量必须在有效范围内（1~50）" }, { status: 400 });
      }
      if (to.some((a) => a.length > 254) || cc.some((a) => a.length > 254) || bcc.some((a) => a.length > 254)) {
        return NextResponse.json({ error: "邮箱地址长度超出上限" }, { status: 400 });
      }
      if (subject.length > 500 || textBody.length > 2_000_000 || (htmlBody && htmlBody.length > 2_000_000)) {
        return NextResponse.json({ error: "邮件主题或正文超出大小限制" }, { status: 400 });
      }
      if ((inReplyTo && inReplyTo.length > 500) || (references && references.length > 2000)) {
        return NextResponse.json({ error: "邮件回复线程头长度超出限制" }, { status: 400 });
      }

      const fwdRaw = form.get("forwardAttachments");
      const forwardAttachments =
        typeof fwdRaw === "string" && fwdRaw.trim()
          ? z.array(forwardAttachmentRefSchema).max(MAX_ATTACHMENT_COUNT).parse(JSON.parse(fwdRaw))
          : undefined;

      const fileEntries = form.getAll("attachments");
      if (fileEntries.length + (forwardAttachments?.length ?? 0) > MAX_ATTACHMENT_COUNT) {
        return NextResponse.json(
          { error: `最多支持上传 ${MAX_ATTACHMENT_COUNT} 个附件。` },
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
        const buf = Buffer.from(await entry.arrayBuffer());
        attachments.push({
          filename: entry.name || "attachment.bin",
          mimeType: entry.type || "application/octet-stream",
          content: buf,
        });
      }

      const result = await sendMailViaAccount({
        accountId,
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

      if (typeof draftIdRaw === "string" && draftIdRaw && draftIdRaw.length <= 128) {
        permanentlyDeleteMessage(draftIdRaw, { requireDraft: true });
      }

      return NextResponse.json({ ok: true, ...result }, { status: 201 });
    }

    const parsed = jsonSendSchema.parse(await req.json());
    const attachments: OutboundAttachmentInput[] = (parsed.attachments ?? []).map((a) => ({
      filename: a.filename,
      mimeType: a.mimeType,
      content: Buffer.from(a.contentBase64, "base64"),
    }));

    const result = await sendMailViaAccount({
      accountId: parsed.accountId,
      to: parsed.to,
      cc: parsed.cc,
      bcc: parsed.bcc,
      subject: parsed.subject,
      textBody: parsed.textBody,
      htmlBody: parsed.htmlBody,
      inReplyTo: parsed.inReplyTo,
      references: parsed.references,
      attachments,
      forwardAttachments: parsed.forwardAttachments,
    });

    if (parsed.draftId) {
      permanentlyDeleteMessage(parsed.draftId, { requireDraft: true });
    }

    return NextResponse.json({ ok: true, ...result }, { status: 201 });
  } catch (err) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: err.issues[0]?.message || "发信参数无效" },
        { status: 400 }
      );
    }
    if (err instanceof SyntaxError) {
      return NextResponse.json(
        { error: "请求 JSON 或附件引用格式无效" },
        { status: 400 }
      );
    }
    if (err instanceof SsrfBlockedError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 400 });
    }
    const msg = err instanceof Error ? err.message : "发送邮件失败";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
