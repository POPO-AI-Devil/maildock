import { NextRequest, NextResponse } from "next/server";
import { SecurityConfigError } from "@/lib/security/config-isolation";
import {
  CSRF_COOKIE_NAME,
  computeCsrfToken,
  generateCsrfPair,
  guardReadRequest,
  parseCookieValue,
} from "@/lib/security/http-guard";
import { isOnlineMode } from "@/lib/security/runtime-config";

export async function GET(req: NextRequest): Promise<NextResponse> {
  const denied = guardReadRequest(req, { allowUnauthenticated: true });
  if (denied) return denied;

  try {
    const existingNonce =
      req.cookies?.get(CSRF_COOKIE_NAME)?.value ??
      parseCookieValue(req.headers.get("cookie"), CSRF_COOKIE_NAME);

    if (existingNonce && /^[A-Za-z0-9_-]{16,64}$/.test(existingNonce)) {
      return NextResponse.json(
        { csrfToken: computeCsrfToken(existingNonce) },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    const { nonce, token } = generateCsrfPair();
    const res = NextResponse.json(
      { csrfToken: token },
      { headers: { "Cache-Control": "no-store" } }
    );
    res.cookies.set({
      name: CSRF_COOKIE_NAME,
      value: nonce,
      httpOnly: true,
      sameSite: "strict",
      secure: isOnlineMode(),
      path: "/",
    });
    return res;
  } catch (err) {
    const message =
      err instanceof SecurityConfigError
        ? err.message
        : "安全密钥初始化失败，服务拒绝发放安全令牌（Fail-Closed）。";
    return NextResponse.json(
      { error: message },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}
