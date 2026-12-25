import { NextRequest, NextResponse } from "next/server";
import { getDbContext } from "@/db";
import { logger } from "@/lib/logger";
import { guardHealthRequest } from "@/lib/security/http-guard";

export async function GET(req: NextRequest): Promise<NextResponse> {
  const denied = guardHealthRequest(req);
  if (denied) return denied;

  try {
    const ctx = getDbContext();
    ctx.sqlite.prepare("SELECT 1").get();
    return NextResponse.json({ status: "ok", app: "maildock" });
  } catch (err) {
    logger.error("Health check failed", { err });
    return NextResponse.json({ status: "error", error: "服务或数据库不可用" }, { status: 500 });
  }
}
