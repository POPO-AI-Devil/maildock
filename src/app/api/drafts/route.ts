import { NextRequest, NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { permanentlyDeleteMessage, saveLocalDraft } from "@/lib/mail/message-service";
import { guardMutatingRequest } from "@/lib/security/http-guard";

const draftSchema = z.object({
  draftId: z.string().max(128).optional(),
  accountId: z.string().min(1).max(128),
  to: z.array(z.string().trim().max(254)).max(50).default([]),
  cc: z.array(z.string().trim().max(254)).max(50).optional(),
  subject: z.string().max(500).default(""),
  textBody: z.string().max(2_000_000).default(""),
  inReplyTo: z.string().max(500).optional(),
  references: z.string().max(2000).optional(),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  try {
    const body = draftSchema.parse(await req.json());
    const saved = saveLocalDraft(body);
    return NextResponse.json({ ok: true, ...saved });
  } catch (err) {
    if (err instanceof ZodError) {
      return NextResponse.json({ error: "草稿参数无效" }, { status: 400 });
    }
    const msg = err instanceof Error ? err.message : "保存草稿失败";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const url = new URL(req.url);
  const id = url.searchParams.get("id");
  if (!id || id.length > 128) {
    return NextResponse.json({ error: "缺少或无效的草稿 ID" }, { status: 400 });
  }
  const res = permanentlyDeleteMessage(id, { requireDraft: true });
  if (!res.deleted) {
    return NextResponse.json({ error: "草稿不存在或不允许直接永久删除非草稿邮件" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
