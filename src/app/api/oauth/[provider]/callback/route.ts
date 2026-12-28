import { NextRequest, NextResponse } from "next/server";
import { guardDemoModeMutation } from "@/lib/demo-mode";
import { logger, redactString } from "@/lib/logger";
import { recordAuthAuditLog } from "@/lib/security/audit";
import {
  authenticateRequestSession,
  getCookieFromRequest,
  guardReadRequest,
  loadRuntimeConfigSafe,
} from "@/lib/security/http-guard";
import {
  OAUTH_TX_COOKIE_NAME,
  OAuthError,
  buildOAuthTxCookieAttributes,
  exchangeOAuthCodeAndResolveProfile,
  parseOAuthProvider,
  readOAuthCredentials,
  resolveOAuthBaseOrigin,
  saveOAuthAccountConnection,
  verifyOAuthCallbackState,
} from "@/lib/security/oauth";
import { extractOnlineClientIp } from "@/lib/security/online-request";

function prefersHtmlRedirect(req: NextRequest): boolean {
  const dest = req.headers.get("sec-fetch-dest")?.toLowerCase();
  if (dest === "document") return true;
  const accept = req.headers.get("accept")?.toLowerCase() ?? "";
  return accept.includes("text/html") && !accept.includes("application/json");
}

function clearTxCookie(res: NextResponse, isOnline: boolean): NextResponse {
  res.cookies.set({
    name: OAUTH_TX_COOKIE_NAME,
    value: "",
    ...buildOAuthTxCookieAttributes(isOnline, true),
  });
  return res;
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ provider: string }> }
): Promise<NextResponse> {
  const denied = guardReadRequest(req);
  if (denied) return denied;

  const demoBlocked = guardDemoModeMutation("完成 OAuth2 授权回调");
  if (demoBlocked) return demoBlocked;

  const cfg = loadRuntimeConfigSafe();
  if (!cfg.ok) return cfg.response;

  const isOnline = cfg.config.mode === "online";
  const baseOrigin = resolveOAuthBaseOrigin(req, cfg.config);

  const { provider: rawProvider } = await context.params;
  const provider = parseOAuthProvider(rawProvider);
  if (!provider) {
    return clearTxCookie(
      NextResponse.json(
        { error: "不支持的 OAuth2 提供商。" },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      ),
      isOnline
    );
  }

  let sessionId: string | null = null;
  let sessionUsername: string | null = null;
  let clientIp = "direct";
  if (cfg.config.mode === "online") {
    const auth = authenticateRequestSession(req, cfg.config, { touchLastSeen: false });
    if (!auth.ok || !auth.session) {
      return auth.ok ? NextResponse.json({ error: "未登录" }, { status: 401 }) : auth.response;
    }
    sessionId = auth.session.id;
    sessionUsername = auth.session.username;
    clientIp = extractOnlineClientIp(req, cfg.config.trustProxy);
  }
  const userAgent = req.headers.get("user-agent");

  const rawCookie = getCookieFromRequest(req, OAUTH_TX_COOKIE_NAME);
  const returnedState = req.nextUrl.searchParams.get("state");
  const stateCheck = verifyOAuthCallbackState({
    rawCookie,
    expectedProvider: provider,
    returnedState,
    currentSessionId: sessionId,
    isOnline,
  });

  if (!stateCheck.ok) {
    recordAuthAuditLog({
      eventType: "oauth_csrf_blocked",
      username: sessionUsername,
      ip: clientIp,
      userAgent,
      detail: `provider=${provider}, reason=${stateCheck.reason}`,
    });
    return clearTxCookie(
      NextResponse.json(
        {
          error: "OAuth2 state 安全校验失败，请求已被 CSRF 防护拦截，请重新发起授权。",
          reason: stateCheck.reason,
        },
        { status: 403, headers: { "Cache-Control": "no-store" } }
      ),
      isOnline
    );
  }

  const providerError = req.nextUrl.searchParams.get("error")?.trim();
  if (providerError) {
    const safeProviderError = redactString(providerError);
    const errDesc = redactString(
      req.nextUrl.searchParams.get("error_description")?.trim() || safeProviderError
    );
    recordAuthAuditLog({
      eventType: "oauth_connect_failed",
      username: sessionUsername,
      ip: clientIp,
      userAgent,
      detail: `provider=${provider}, error=${safeProviderError.slice(0, 120)}`,
    });
    if (prefersHtmlRedirect(req)) {
      const target = new URL("/", baseOrigin);
      target.searchParams.set("oauthError", errDesc);
      target.searchParams.set("provider", provider);
      return clearTxCookie(
        NextResponse.redirect(target, { status: 302, headers: { "Cache-Control": "no-store" } }),
        isOnline
      );
    }
    return clearTxCookie(
      NextResponse.json(
        { error: `OAuth2 授权未完成：${errDesc}` },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      ),
      isOnline
    );
  }

  const code = req.nextUrl.searchParams.get("code")?.trim();
  if (!code) {
    return clearTxCookie(
      NextResponse.json(
        { error: "OAuth2 回调缺少授权码 code 参数。" },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      ),
      isOnline
    );
  }

  const creds = readOAuthCredentials(provider);
  if (!creds.configured) {
    return clearTxCookie(
      NextResponse.json(
        { error: "OAuth2 服务端凭据未配置。" },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      ),
      isOnline
    );
  }

  try {
    const exchanged = await exchangeOAuthCodeAndResolveProfile({
      provider,
      code,
      codeVerifier: stateCheck.tx.codeVerifier,
      redirectUri: stateCheck.tx.redirectUri,
    });

    const saved = saveOAuthAccountConnection({
      provider,
      email: exchanged.email,
      displayName: exchanged.displayName,
      tokens: exchanged.tokens,
      existingAccountId: stateCheck.tx.accountId,
    });

    recordAuthAuditLog({
      eventType: "oauth_connected",
      username: sessionUsername,
      ip: clientIp,
      userAgent,
      detail: `provider=${provider}, email=${saved.email}`,
    });

    logger.info("OAuth2 mailbox account connected", {
      provider,
      accountId: saved.accountId,
      email: saved.email,
      created: saved.created,
    });

    if (prefersHtmlRedirect(req)) {
      const target = new URL("/", baseOrigin);
      target.searchParams.set("oauth", "connected");
      target.searchParams.set("provider", provider);
      return clearTxCookie(
        NextResponse.redirect(target, { status: 302, headers: { "Cache-Control": "no-store" } }),
        isOnline
      );
    }

    return clearTxCookie(
      NextResponse.json(
        {
          ok: true,
          provider,
          accountId: saved.accountId,
          email: saved.email,
          created: saved.created,
        },
        { status: 200, headers: { "Cache-Control": "no-store" } }
      ),
      isOnline
    );
  } catch (err) {
    const rawMessage = err instanceof Error ? err.message : "OAuth2 授权回调处理失败";
    const safeMessage = redactString(rawMessage);
    const status = err instanceof OAuthError ? err.status : 400;

    recordAuthAuditLog({
      eventType: "oauth_connect_failed",
      username: sessionUsername,
      ip: clientIp,
      userAgent,
      detail: `provider=${provider}, reason=${safeMessage.slice(0, 120)}`,
    });
    logger.warn("OAuth2 callback exchange failed", { provider, error: safeMessage });

    if (prefersHtmlRedirect(req)) {
      const target = new URL("/", baseOrigin);
      target.searchParams.set("oauthError", safeMessage);
      target.searchParams.set("provider", provider);
      return clearTxCookie(
        NextResponse.redirect(target, { status: 302, headers: { "Cache-Control": "no-store" } }),
        isOnline
      );
    }

    return clearTxCookie(
      NextResponse.json(
        { error: safeMessage },
        { status, headers: { "Cache-Control": "no-store" } }
      ),
      isOnline
    );
  }
}
