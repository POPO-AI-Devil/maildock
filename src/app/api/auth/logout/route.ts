import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/logger";
import {
  SESSION_COOKIE_NAME,
  buildSessionCookieAttributes,
  revokeAuthSessionToken,
} from "@/lib/security/auth";
import {
  getCookieFromRequest,
  guardMutatingRequest,
  loadRuntimeConfigSafe,
} from "@/lib/security/http-guard";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = guardMutatingRequest(req, { allowUnauthenticated: true });
  if (denied) return denied;

  const cfg = loadRuntimeConfigSafe();
  if (!cfg.ok) return cfg.response;

  if (cfg.config.mode === "online") {
    const rawToken = getCookieFromRequest(req, SESSION_COOKIE_NAME);
    const revoked = revokeAuthSessionToken(rawToken, cfg.config.sessionSecret);
    if (revoked) {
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
