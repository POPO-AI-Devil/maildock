import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { getDbContext } from "@/db";
import { sessions } from "@/db/schema";
import { recordAuthAuditLog } from "@/lib/security/audit";
import {
  revokeAuthSessionById,
  revokeOtherAuthSessions,
} from "@/lib/security/auth";
import {
  authenticateRequestSession,
  guardMutatingRequest,
  loadRuntimeConfigSafe,
} from "@/lib/security/http-guard";
import { extractOnlineClientIp } from "@/lib/security/online-request";

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const cfg = loadRuntimeConfigSafe();
  if (!cfg.ok) return cfg.response;

  if (cfg.config.mode !== "online") {
    return NextResponse.json(
      { error: "仅在线安全模式支持会话设备管理。" },
      { status: 400 }
    );
  }

  const auth = authenticateRequestSession(req, cfg.config, { touchLastSeen: false });
  if (!auth.ok || !auth.session) {
    return auth.ok ? NextResponse.json({ error: "未登录" }, { status: 401 }) : auth.response;
  }

  const { id } = await context.params;
  const targetId = id.trim();
  if (!targetId || targetId.length > 128) {
    return NextResponse.json({ error: "会话标识无效" }, { status: 400 });
  }

  const clientIp = extractOnlineClientIp(req, cfg.config.trustProxy);
  const userAgent = req.headers.get("user-agent");

  if (targetId === "others") {
    const revokedCount = revokeOtherAuthSessions(auth.session.id);
    recordAuthAuditLog({
      eventType: "sessions_revoked_all",
      username: auth.session.username,
      ip: clientIp,
      userAgent,
      detail: `revoked_count=${revokedCount}`,
    });
    return NextResponse.json(
      { ok: true, revokedCount },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  }

  if (targetId === auth.session.id) {
    return NextResponse.json(
      { error: "不能强制下线当前正在使用的设备，请点击右上角「退出登录」。" },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const ctx = getDbContext();
  const targetRow = ctx.db
    .select({ id: sessions.id, revokedAt: sessions.revokedAt })
    .from(sessions)
    .where(eq(sessions.id, targetId))
    .get();

  if (!targetRow || targetRow.revokedAt !== null) {
    return NextResponse.json(
      { error: "目标会话不存在或已下线。" },
      { status: 404, headers: { "Cache-Control": "no-store" } }
    );
  }

  revokeAuthSessionById(targetId);
  recordAuthAuditLog({
    eventType: "session_revoked",
    username: auth.session.username,
    ip: clientIp,
    userAgent,
    detail: `target_session=${targetId}`,
  });

  return NextResponse.json(
    { ok: true, revokedCount: 1 },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
