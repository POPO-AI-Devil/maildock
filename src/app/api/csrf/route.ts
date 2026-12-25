import { NextRequest, NextResponse } from "next/server";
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

  const existingNonce =
    req.cookies?.get(CSRF_COOKIE_NAME)?.value ??
    parseCookieValue(req.headers.get("cookie"), CSRF_COOKIE_NAME);

  if (existingNonce && /^[A-Za-z0-9_-]{16,64}$/.test(existingNonce)) {
    return NextResponse.json({ csrfToken: computeCsrfToken(existingNonce) });
  }

  const { nonce, token } = generateCsrfPair();
  const res = NextResponse.json({ csrfToken: token });
  res.cookies.set({
    name: CSRF_COOKIE_NAME,
    value: nonce,
    httpOnly: true,
    sameSite: "strict",
    secure: isOnlineMode(),
    path: "/",
  });
  return res;
}
