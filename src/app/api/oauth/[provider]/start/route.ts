import { NextRequest, NextResponse } from "next/server";
import { guardDemoModeMutation } from "@/lib/demo-mode";
import {
  authenticateRequestSession,
  guardReadRequest,
  loadRuntimeConfigSafe,
} from "@/lib/security/http-guard";
import {
  OAUTH_TX_COOKIE_NAME,
  OAuthError,
  buildOAuthCallbackUrl,
  buildOAuthTxCookieAttributes,
  getOAuthProviderPublicStatus,
  parseOAuthProvider,
  resolveOAuthBaseOrigin,
  startOAuthAuthorization,
} from "@/lib/security/oauth";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ provider: string }> }
): Promise<NextResponse> {
  const denied = guardReadRequest(req);
  if (denied) return denied;

  const demoBlocked = guardDemoModeMutation("OAuth2 外部授权");
  if (demoBlocked) return demoBlocked;

  const cfg = loadRuntimeConfigSafe();
  if (!cfg.ok) return cfg.response;

  const { provider: rawProvider } = await context.params;
  const provider = parseOAuthProvider(rawProvider);
  if (!provider) {
    return NextResponse.json(
      { error: "不支持的 OAuth2 提供商（仅支持 gmail 或 outlook）。" },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  let sessionId: string | null = null;
  if (cfg.config.mode === "online") {
    const auth = authenticateRequestSession(req, cfg.config, { touchLastSeen: false });
    if (!auth.ok || !auth.session) {
      return auth.ok ? NextResponse.json({ error: "未登录" }, { status: 401 }) : auth.response;
    }
    sessionId = auth.session.id;
  }

  const baseOrigin = resolveOAuthBaseOrigin(req, cfg.config);
  const status = getOAuthProviderPublicStatus(provider, baseOrigin);

  if (!status.configured) {
    return NextResponse.json(
      {
        error: `${status.label} OAuth2 环境变量尚未配置，请先参考配置指引设置 Client ID 与 Client Secret。`,
        code: "OAUTH_NOT_CONFIGURED",
        provider,
        callbackUrl: buildOAuthCallbackUrl(provider, baseOrigin),
        envVars: status.envVars,
        guideSteps: status.guideSteps,
      },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const accountId = req.nextUrl.searchParams.get("accountId")?.trim() || null;

  try {
    const started = startOAuthAuthorization({
      provider,
      baseOrigin,
      accountId,
      sessionId,
    });

    const res = NextResponse.redirect(started.authorizationUrl, {
      status: 302,
      headers: { "Cache-Control": "no-store" },
    });
    res.cookies.set({
      name: OAUTH_TX_COOKIE_NAME,
      value: started.sealedCookie,
      ...buildOAuthTxCookieAttributes(cfg.config.mode === "online", false),
    });
    return res;
  } catch (err) {
    if (err instanceof OAuthError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    throw err;
  }
}
