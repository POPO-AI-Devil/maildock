import { NextRequest, NextResponse } from "next/server";
import { recordAuthAuditLog } from "@/lib/security/audit";
import { mutateAuthOverride } from "@/lib/security/auth-override";
import { SecurityConfigError } from "@/lib/security/config-isolation";
import {
  authenticateRequestSession,
  guardMutatingRequest,
  loadRuntimeConfigSafe,
} from "@/lib/security/http-guard";
import { extractOnlineClientIp } from "@/lib/security/online-request";
import { generateQrSvg } from "@/lib/security/qr-svg";
import { buildOtpauthUri, generateTotpSecret } from "@/lib/security/totp";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const cfg = loadRuntimeConfigSafe();
  if (!cfg.ok) return cfg.response;

  if (cfg.config.mode !== "online") {
    return NextResponse.json(
      { error: "仅在线安全模式支持开启两步验证。" },
      { status: 400 }
    );
  }

  const auth = authenticateRequestSession(req, cfg.config, { touchLastSeen: false });
  if (!auth.ok || !auth.session) {
    return auth.ok ? NextResponse.json({ error: "未登录" }, { status: 401 }) : auth.response;
  }

  const clientIp = extractOnlineClientIp(req, cfg.config.trustProxy);
  const userAgent = req.headers.get("user-agent");

  try {
    const setupOutcome = mutateAuthOverride((cur) => {
      if (cur.totpEnabled) {
        return { result: { ok: false as const } };
      }
      const secret = generateTotpSecret();
      return {
        next: {
          ...cur,
          pendingTotpSecret: secret,
        },
        result: { ok: true as const, secret },
      };
    });

    if (!setupOutcome.ok) {
      return NextResponse.json(
        { error: "两步验证已处于开启状态，如需重新绑定请先关闭当前两步验证。" },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    const otpauthUri = buildOtpauthUri({
      issuer: "Maildock",
      accountName: auth.session.username,
      secret: setupOutcome.secret,
    });
    const qrSvg = generateQrSvg(otpauthUri);

    recordAuthAuditLog({
      eventType: "totp_setup_initiated",
      username: auth.session.username,
      ip: clientIp,
      userAgent,
    });

    return NextResponse.json(
      {
        ok: true,
        secret: setupOutcome.secret,
        otpauthUri,
        qrSvg,
      },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    if (err instanceof SecurityConfigError) {
      return NextResponse.json({ error: err.message }, { status: 503 });
    }
    throw err;
  }
}
