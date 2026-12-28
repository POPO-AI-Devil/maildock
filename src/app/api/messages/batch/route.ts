import { NextRequest, NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { redactString } from "@/lib/logger";
import { batchUpdateMessageState } from "@/lib/mail/message-service";
import { guardMutatingRequest } from "@/lib/security/http-guard";

const batchSchema = z.object({
  messageIds: z.array(z.string().trim().min(1).max(128)).min(1).max(100),
  action: z.enum([
    "markRead",
    "markUnread",
    "archive",
    "moveToTrash",
    "moveToJunk",
    "star",
    "unstar",
    "markNotJunk",
    "moveToInbox",
  ]),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  try {
    const parsed = batchSchema.parse(await req.json());
    const result = await batchUpdateMessageState(parsed.messageIds, parsed.action);

    return NextResponse.json({
      ok: result.ok,
      processed: result.updated,
      updated: result.updated,
      failed: result.failed,
      errors: result.errors,
    });
  } catch (err) {
    if (err instanceof ZodError) {
      return NextResponse.json({ error: "批量操作参数无效" }, { status: 400 });
    }
    const msg = err instanceof Error ? redactString(err.message) : "批量操作失败";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
