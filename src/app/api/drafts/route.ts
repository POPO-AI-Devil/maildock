import { NextRequest, NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { permanentlyDeleteMessage, saveLocalDraft } from "@/lib/mail/message-service";
import { guardMutatingRequest } from "@/lib/security/http-guard";

const draftSchema = z.object({
  draftId: z.string().optional(),
  accountId: z.string().min(1),
  to: z.array(z.string()).default([]),
  cc: z.array(z.string()).optional(),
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
  if (!id) {
    return NextResponse.json({ error: "缺少草稿 ID" }, { status: 400 });
  }
  const res = permanentlyDeleteMessage(id);
  return NextResponse.json({ ok: res.deleted });
}
