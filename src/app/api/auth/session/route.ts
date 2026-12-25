import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME, verifyAuthSessionToken } from "@/lib/security/auth";
import {
  getCookieFromRequest,
  guardReadRequest,
  loadRuntimeConfigSafe,
} from "@/lib/security/http-guard";

export async function GET(req: NextRequest): Promise<NextResponse> {
  const denied = guardReadRequest(req, { allowUnauthenticated: true });
  if (denied) return denied;

  const cfg = loadRuntimeConfigSafe();
  if (!cfg.ok) return cfg.response;

  if (cfg.config.mode === "local") {
    return NextResponse.json(
      { mode: "local", authenticated: true, username: null },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  const rawToken = getCookieFromRequest(req, SESSION_COOKIE_NAME);
  const check = verifyAuthSessionToken(rawToken, cfg.config.sessionSecret, {
    touchLastSeen: false,
  });

  if (!check.valid) {
    return NextResponse.json(
      { mode: "online", authenticated: false, username: null },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  return NextResponse.json(
    { mode: "online", authenticated: true, username: check.session.username },
    { headers: { "Cache-Control": "no-store" } }
  );
}
