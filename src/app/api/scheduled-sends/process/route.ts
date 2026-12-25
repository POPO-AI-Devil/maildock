import { NextRequest, NextResponse } from "next/server";
import { processDueScheduledSends } from "@/lib/mail/scheduled-send-service";
import { guardMutatingRequest } from "@/lib/security/http-guard";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const res = await processDueScheduledSends();
  return NextResponse.json({ ok: true, ...res });
}
