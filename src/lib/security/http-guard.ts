import crypto from "node:crypto";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { logger } from "@/lib/logger";
import {
  SESSION_COOKIE_NAME,
  verifyAuthSessionToken,
  type AuthenticatedSession,
} from "./auth";
import { SecurityConfigError } from "./config-isolation";
import { deriveSubKey } from "./crypto";
import { isAllowedLocalHostHeader, validateLocalHostAndOrigin } from "./local-request";
import { validateOnlineHostAndOrigin } from "./online-request";
import { getRuntimeSecurityConfig, type RuntimeSecurityConfig } from "./runtime-config";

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

export async function readBoundedJsonBody(
  req: NextRequest,
  maxBytes = 16 * 1024
): Promise<{ ok: true; data: unknown } | { ok: false; status: number; error: string }> {
  const contentLengthHeader = req.headers.get("content-length");
  if (contentLengthHeader) {
    const len = Number(contentLengthHeader);
    if (Number.isFinite(len) && len > maxBytes) {
      return { ok: false, status: 413, error: "请求体过大。" };
    }
  }

  let rawText: string;
  if (req.body) {
    const reader = req.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel();
            return { ok: false, status: 413, error: "请求体过大。" };
          }
          chunks.push(value);
        }
      }
    } finally {
      reader.releaseLock();
    }
    rawText = Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8");
  } else {
    rawText = await req.text();
    if (Buffer.byteLength(rawText, "utf8") > maxBytes) {
      return { ok: false, status: 413, error: "请求体过大。" };
    }
  }

  try {
    return { ok: true, data: JSON.parse(rawText) };
  } catch {
    return { ok: false, status: 400, error: "请求体必须为合法 JSON" };
  }
}

export function getCookieFromRequest(
  req: Pick<Request, "headers"> | NextRequest,
  name: string
): string | null {
  if ("cookies" in req && typeof req.cookies?.get === "function") {
    return req.cookies.get(name)?.value ?? null;
  }
  return parseCookieValue(req.headers.get("cookie"), name);
}

export function loadRuntimeConfigSafe():
  | { ok: true; config: RuntimeSecurityConfig }
  | { ok: false; response: NextResponse } {
  try {
    return { ok: true, config: getRuntimeSecurityConfig() };
  } catch (err) {
    const message =
      err instanceof SecurityConfigError
        ? err.message
        : "在线模式安全配置校验失败，服务拒绝放行请求（Fail-Closed）。";
    logger.error("Fail-closed security config error", { err });
    return {
      ok: false,
      response: NextResponse.json({ error: message }, { status: 503 }),
    };
  }
}

export function validateModeHostAndOrigin(
  req: (Pick<Request, "headers" | "method"> & { url?: string }) | NextRequest,
  config: RuntimeSecurityConfig,
  options?: { isHealthCheck?: boolean; isApiRequest?: boolean }
): { ok: true } | { ok: false; status: number; error: string } {
  if (config.mode === "local") {
    return validateLocalHostAndOrigin(req);
  }
  return validateOnlineHostAndOrigin(req, config, options);
}

export function verifyCsrfTokenOnly(
  req: Pick<Request, "headers" | "method"> | NextRequest
): { ok: true } | { ok: false; status: number; error: string } {
  const cookieNonce = getCookieFromRequest(req, CSRF_COOKIE_NAME);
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

export function verifyCsrfRequest(
  req: (Pick<Request, "headers" | "method"> & { url?: string }) | NextRequest
): { ok: true } | { ok: false; status: number; error: string } {
  let config: RuntimeSecurityConfig;
  try {
    config = getRuntimeSecurityConfig();
  } catch (err) {
    return {
      ok: false,
      status: 503,
      error: err instanceof SecurityConfigError ? err.message : "安全配置无效。",
    };
  }

  const hostCheck = validateModeHostAndOrigin(req, config, { isApiRequest: true });
  if (!hostCheck.ok) return hostCheck;

  return verifyCsrfTokenOnly(req);
}

export function authenticateRequestSession(
  req: Pick<Request, "headers"> | NextRequest,
  config: RuntimeSecurityConfig,
  options?: { touchLastSeen?: boolean }
): { ok: true; session: AuthenticatedSession | null } | { ok: false; response: NextResponse } {
  if (config.mode === "local") {
    return { ok: true, session: null };
  }

  const rawToken = getCookieFromRequest(req, SESSION_COOKIE_NAME);
  const verified = verifyAuthSessionToken(rawToken, config.sessionSecret, {
    touchLastSeen: options?.touchLastSeen,
  });

  if (!verified.valid) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "未登录或会话已过期，请先登录。" },
        { status: 401 }
      ),
    };
  }

  return { ok: true, session: verified.session };
}

export function guardHealthRequest(
  req: (Pick<Request, "headers" | "method"> & { url?: string }) | NextRequest
): NextResponse | null {
  const cfg = loadRuntimeConfigSafe();
  if (!cfg.ok) return cfg.response;

  const hostCheck = validateModeHostAndOrigin(req, cfg.config, {
    isHealthCheck: true,
    isApiRequest: true,
  });
  if (!hostCheck.ok) {
    return NextResponse.json({ error: hostCheck.error }, { status: hostCheck.status });
  }
  return null;
}

export function guardReadRequest(
  req: (Pick<Request, "headers" | "method"> & { url?: string }) | NextRequest,
  options?: { allowUnauthenticated?: boolean }
): NextResponse | null {
  const cfg = loadRuntimeConfigSafe();
  if (!cfg.ok) return cfg.response;

  const hostCheck = validateModeHostAndOrigin(req, cfg.config, { isApiRequest: true });
  if (!hostCheck.ok) {
    return NextResponse.json({ error: hostCheck.error }, { status: hostCheck.status });
  }

  if (!options?.allowUnauthenticated) {
    const auth = authenticateRequestSession(req, cfg.config);
    if (!auth.ok) return auth.response;
  }

  return null;
}

export function guardMutatingRequest(
  req: (Pick<Request, "headers" | "method"> & { url?: string }) | NextRequest,
  options?: { allowUnauthenticated?: boolean }
): NextResponse | null {
  const cfg = loadRuntimeConfigSafe();
  if (!cfg.ok) return cfg.response;

  const hostCheck = validateModeHostAndOrigin(req, cfg.config, { isApiRequest: true });
  if (!hostCheck.ok) {
    return NextResponse.json({ error: hostCheck.error }, { status: hostCheck.status });
  }

  // Verify authenticated session before CSRF on protected APIs so unauthenticated calls return 401
  if (!options?.allowUnauthenticated) {
    const auth = authenticateRequestSession(req, cfg.config);
    if (!auth.ok) return auth.response;
  }

  const csrfCheck = verifyCsrfTokenOnly(req);
  if (!csrfCheck.ok) {
    return NextResponse.json({ error: csrfCheck.error }, { status: csrfCheck.status });
  }

  return null;
}
