import { NextRequest, NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { redactString } from "@/lib/logger";
import { updateMessageState } from "@/lib/mail/imap-sync";
import { getMessageDetail, permanentlyDeleteMessage } from "@/lib/mail/message-service";
import { guardMutatingRequest } from "@/lib/security/http-guard";

const batchSchema = z.object({
  messageIds: z.array(z.string().min(1)).min(1).max(100),
  action: z.enum(["markRead", "markUnread", "archive", "moveToTrash", "star", "unstar"]),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  try {
    const parsed = batchSchema.parse(await req.json());
    let processed = 0;

    for (const id of parsed.messageIds) {
      if (parsed.action === "markRead") {
        await updateMessageState(id, { isRead: true });
      } else if (parsed.action === "markUnread") {
        await updateMessageState(id, { isRead: false });
      } else if (parsed.action === "star") {
        await updateMessageState(id, { isStarred: true });
      } else if (parsed.action === "unstar") {
        await updateMessageState(id, { isStarred: false });
      } else if (parsed.action === "archive") {
        await updateMessageState(id, { archive: true });
      } else if (parsed.action === "moveToTrash") {
        const detail = getMessageDetail(id);
        if (detail?.folderRole === "trash" || detail?.folderRole === "drafts") {
          permanentlyDeleteMessage(id);
        } else {
          await updateMessageState(id, { moveToTrash: true });
        }
      }
      processed += 1;
    }

    return NextResponse.json({ ok: true, processed });
  } catch (err) {
    if (err instanceof ZodError) {
      return NextResponse.json({ error: "批量操作参数无效" }, { status: 400 });
    }
    const msg = err instanceof Error ? redactString(err.message) : "批量操作失败";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
