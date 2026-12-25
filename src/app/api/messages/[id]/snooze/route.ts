import { NextRequest, NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { AttachmentAccessError, snoozeMessage } from "@/lib/mail/message-service";
import { guardMutatingRequest } from "@/lib/security/http-guard";

const snoozeSchema = z.object({
  snoozedUntil: z.number().int().finite().nullable(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const { id } = await context.params;
  try {
    const body = snoozeSchema.parse(await req.json());
    const res = snoozeMessage(id, body.snoozedUntil);
    return NextResponse.json(res);
  } catch (err) {
    if (err instanceof AttachmentAccessError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    if (err instanceof ZodError || err instanceof SyntaxError) {
      return NextResponse.json({ error: "稍后提醒时间参数无效" }, { status: 400 });
    }
    const msg = err instanceof Error ? err.message : "设置稍后提醒失败";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
