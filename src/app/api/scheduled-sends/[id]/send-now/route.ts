import { NextRequest, NextResponse } from "next/server";
import { guardDemoModeMutation } from "@/lib/demo-mode";
import { sendScheduledSendNow } from "@/lib/mail/scheduled-send-service";
import { guardMutatingRequest } from "@/lib/security/http-guard";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const demoBlocked = guardDemoModeMutation("立即发送邮件");
  if (demoBlocked) return demoBlocked;

  const { id } = await context.params;
  const cleanId = id?.trim() ?? "";
  if (!cleanId || cleanId.length > 128) {
    return NextResponse.json({ error: "无效的发送任务 ID" }, { status: 400 });
  }

  const res = await sendScheduledSendNow(cleanId);
  if (!res.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: res.error || "立即发送邮件失败",
        code: res.code,
        ...(res.record ? { scheduledSend: res.record } : {}),
      },
      { status: res.statusCode }
    );
  }

  return NextResponse.json({
    ok: true,
    messageId: res.messageId,
    smtpMessageId: res.smtpMessageId,
    scheduledSend: res.record,
  });
}
