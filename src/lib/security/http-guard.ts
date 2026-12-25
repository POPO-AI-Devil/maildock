import crypto from "node:crypto";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { deriveSubKey } from "./crypto";
import { isAllowedLocalHostHeader, validateLocalHostAndOrigin } from "./local-request";

export { isAllowedLocalHostHeader, validateLocalHostAndOrigin };

export const CSRF_COOKIE_NAME = "maildock_csrf_nonce";
export const CSRF_HEADER_NAME = "x-maildock-csrf";

export function computeCsrfToken(nonce: string): string {
  const hmacKey = deriveSubKey("csrf-token-v1");
  return crypto.createHmac("sha256", hmacKey).update(nonce, "utf8").digest("base64url");
}

export function generateCsrfPair(): { nonce: string; token: string } {
  const nonce = crypto.randomBytes(24).toString("base64url");
  return { nonce, token: computeCsrfToken(nonce) };
}

export function parseCookieValue(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function verifyCsrfRequest(
  req: Pick<Request, "headers" | "method"> | NextRequest
): { ok: true } | { ok: false; status: number; error: string } {
  const hostCheck = validateLocalHostAndOrigin(req);
  if (!hostCheck.ok) return hostCheck;

  const cookieNonce =
    "cookies" in req && typeof req.cookies?.get === "function"
      ? req.cookies.get(CSRF_COOKIE_NAME)?.value ?? null
      : parseCookieValue(req.headers.get("cookie"), CSRF_COOKIE_NAME);

  const headerToken = req.headers.get(CSRF_HEADER_NAME)?.trim();
  if (!cookieNonce || !headerToken) {
    return { ok: false, status: 403, error: "缺少 CSRF 安全令牌，请刷新页面后重试。" };
  }

  const expectedToken = computeCsrfToken(cookieNonce);
  const actualBuf = Buffer.from(headerToken, "utf8");
  const expectedBuf = Buffer.from(expectedToken, "utf8");

  if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    return { ok: false, status: 403, error: "CSRF 安全令牌校验失败。" };
  }

  return { ok: true };
}

export function guardReadRequest(req: Pick<Request, "headers" | "method">): NextResponse | null {
  const check = validateLocalHostAndOrigin(req);
  if (!check.ok) {
    return NextResponse.json({ error: check.error }, { status: check.status });
  }
  return null;
}

export function guardMutatingRequest(req: Pick<Request, "headers" | "method"> | NextRequest): NextResponse | null {
  const check = verifyCsrfRequest(req);
  if (!check.ok) {
    return NextResponse.json({ error: check.error }, { status: check.status });
  }
  return null;
}
