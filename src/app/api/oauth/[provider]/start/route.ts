import { NextRequest, NextResponse } from "next/server";
import { guardReadRequest, loadRuntimeConfigSafe } from "@/lib/security/http-guard";
import {
  OAUTH_TX_COOKIE_NAME,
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
  const started = startOAuthAuthorization({
    provider,
    baseOrigin,
    accountId,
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
}
