import { NextRequest, NextResponse } from "next/server";
import { isDemoMode } from "@/lib/demo-mode";
import { guardReadRequest } from "@/lib/security/http-guard";

export async function GET(req: NextRequest): Promise<NextResponse> {
  const denied = guardReadRequest(req);
  if (denied) return denied;

  return NextResponse.json(
    { demoMode: isDemoMode() },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
}
