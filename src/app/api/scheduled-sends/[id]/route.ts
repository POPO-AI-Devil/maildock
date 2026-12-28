import { NextRequest, NextResponse } from "next/server";
import { guardDemoModeMutation } from "@/lib/demo-mode";
import {
  cancelScheduledSend,
  getScheduledSendById,
} from "@/lib/mail/scheduled-send-service";
import { guardMutatingRequest, guardReadRequest } from "@/lib/security/http-guard";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const denied = guardReadRequest(req);
  if (denied) return denied;

  const { id } = await context.params;
  const cleanId = id?.trim() ?? "";
  if (!cleanId || cleanId.length > 128) {
    return NextResponse.json({ error: "无效的发送任务 ID" }, { status: 400 });
  }

  const record = getScheduledSendById(cleanId);
  if (!record) {
    return NextResponse.json({ error: "待发送任务不存在" }, { status: 404 });
  }

  return NextResponse.json({ ok: true, scheduledSend: record });
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const demoBlocked = guardDemoModeMutation("撤回或取消发送任务");
  if (demoBlocked) return demoBlocked;

  const { id } = await context.params;
  const cleanId = id?.trim() ?? "";
  if (!cleanId || cleanId.length > 128) {
    return NextResponse.json({ error: "无效的发送任务 ID" }, { status: 400 });
  }

  const res = cancelScheduledSend(cleanId);
  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: res.statusCode });
  }

  return NextResponse.json({
    ok: true,
    scheduledSend: res.record,
    draft: res.draftPayload,
  });
}
