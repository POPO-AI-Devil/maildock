import { NextRequest, NextResponse } from "next/server";
import { computeStorageStats } from "@/lib/mail/storage-service";
import { guardReadRequest } from "@/lib/security/http-guard";

export async function GET(req: NextRequest): Promise<NextResponse> {
  const denied = guardReadRequest(req);
  if (denied) return denied;

  const stats = computeStorageStats();
  return NextResponse.json({ ok: true, ...stats });
}
