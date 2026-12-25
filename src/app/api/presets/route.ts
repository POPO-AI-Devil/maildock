import { NextRequest, NextResponse } from "next/server";
import { MAIL_PROVIDER_LIST } from "@/lib/presets";
import { guardReadRequest } from "@/lib/security/http-guard";

export async function GET(req: NextRequest): Promise<NextResponse> {
  const denied = guardReadRequest(req);
  if (denied) return denied;
  return NextResponse.json({ presets: MAIL_PROVIDER_LIST });
}
