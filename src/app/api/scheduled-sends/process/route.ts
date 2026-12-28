import { NextRequest, NextResponse } from "next/server";
import { guardDemoModeMutation } from "@/lib/demo-mode";
import { processDueScheduledSends } from "@/lib/mail/scheduled-send-service";
import { guardMutatingRequest } from "@/lib/security/http-guard";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const demoBlocked = guardDemoModeMutation("执行定时发送");
  if (demoBlocked) return demoBlocked;

  const res = await processDueScheduledSends();
  return NextResponse.json({ ok: true, ...res });
}
