import { NextRequest, NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { redactString } from "@/lib/logger";
import { updateMessageState } from "@/lib/mail/imap-sync";
import { getMessageDetail, permanentlyDeleteMessage } from "@/lib/mail/message-service";
import { guardMutatingRequest, guardReadRequest } from "@/lib/security/http-guard";
import { resolveStrictThemeId } from "@/lib/themes";

const patchMessageSchema = z.object({
  isRead: z.boolean().optional(),
  isStarred: z.boolean().optional(),
  archive: z.boolean().optional(),
  moveToTrash: z.boolean().optional(),
});

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const denied = guardReadRequest(req);
  if (denied) return denied;

  const { id } = await context.params;
  const url = new URL(req.url);
  const allowRemoteImages = url.searchParams.get("allowRemote") === "1";
  const theme = resolveStrictThemeId(url.searchParams.get("theme"));

  const detail = getMessageDetail(id, { allowRemoteImages, theme });
  if (!detail) {
    return NextResponse.json({ error: "邮件不存在" }, { status: 404 });
  }
  return NextResponse.json({ message: detail });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const { id } = await context.params;
  try {
    const body = patchMessageSchema.parse(await req.json());
    const result = await updateMessageState(id, body);
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof ZodError) {
      return NextResponse.json({ error: "参数格式错误" }, { status: 400 });
    }
    const msg = err instanceof Error ? redactString(err.message) : "更新邮件状态失败";
    const status = msg === "邮件不存在" ? 404 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const { id } = await context.params;
  const existing = getMessageDetail(id);
  if (!existing) {
    return NextResponse.json({ error: "邮件不存在" }, { status: 404 });
  }

  try {
    if (existing.folderRole !== "trash" && existing.folderRole !== "drafts") {
      await updateMessageState(id, { moveToTrash: true });
      return NextResponse.json({ ok: true, movedToTrash: true });
    }

    const res = permanentlyDeleteMessage(id);
    return NextResponse.json({ ok: res.deleted, permanentlyDeleted: true });
  } catch (err) {
    const msg = err instanceof Error ? redactString(err.message) : "删除邮件失败";
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
