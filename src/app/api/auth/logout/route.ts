import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/logger";
import { recordAuthAuditLog } from "@/lib/security/audit";
import {
  SESSION_COOKIE_NAME,
  buildSessionCookieAttributes,
  revokeAuthSessionToken,
  verifyAuthSessionToken,
} from "@/lib/security/auth";
import {
  getCookieFromRequest,
  guardMutatingRequest,
  loadRuntimeConfigSafe,
} from "@/lib/security/http-guard";
import { extractOnlineClientIp } from "@/lib/security/online-request";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = guardMutatingRequest(req, { allowUnauthenticated: true });
  if (denied) return denied;

  const cfg = loadRuntimeConfigSafe();
  if (!cfg.ok) return cfg.response;

  if (cfg.config.mode === "online") {
    const rawToken = getCookieFromRequest(req, SESSION_COOKIE_NAME);
    const verified = verifyAuthSessionToken(rawToken, cfg.config.sessionSecret, {
      touchLastSeen: false,
    });
    const revoked = revokeAuthSessionToken(rawToken, cfg.config.sessionSecret);
    if (revoked) {
      const clientIp = extractOnlineClientIp(req, cfg.config.trustProxy);
      recordAuthAuditLog({
        eventType: "logout",
        username: verified.valid ? verified.session.username : cfg.config.authUsername,
        ip: clientIp,
        userAgent: req.headers.get("user-agent"),
      });
      logger.info("Online session revoked on logout");
    }
  }

  const res = NextResponse.json(
    { ok: true },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
  res.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: "",
    ...buildSessionCookieAttributes(cfg.config.mode === "online", true),
  });
  return res;
}
