import { NextRequest, NextResponse } from "next/server";
import { getDbContext } from "@/db";
import { guardReadRequest } from "@/lib/security/http-guard";

export async function GET(req: NextRequest): Promise<NextResponse> {
  const denied = guardReadRequest(req);
  if (denied) return denied;

  try {
    const ctx = getDbContext();
    ctx.sqlite.prepare("SELECT 1").get();
    return NextResponse.json({ status: "ok", app: "maildock" });
  } catch (err) {
    const message = err instanceof Error ? err.message : "健康检查失败";
    return NextResponse.json({ status: "error", error: message }, { status: 500 });
  }
}
