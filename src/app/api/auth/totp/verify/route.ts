import { NextRequest, NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { recordAuthAuditLog } from "@/lib/security/audit";
import { readAuthOverride, updateAuthOverride } from "@/lib/security/auth-override";
import { SecurityConfigError } from "@/lib/security/config-isolation";
import {
  authenticateRequestSession,
  guardMutatingRequest,
  loadRuntimeConfigSafe,
  readBoundedJsonBody,
} from "@/lib/security/http-guard";
import { extractOnlineClientIp } from "@/lib/security/online-request";
import { generateRecoveryCodes, verifyTotpCode } from "@/lib/security/totp";

const verifySchema = z.object({
  code: z.string().trim().min(1, "请输入 6 位动态验证码").max(16),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const cfg = loadRuntimeConfigSafe();
  if (!cfg.ok) return cfg.response;

  if (cfg.config.mode !== "online") {
    return NextResponse.json(
      { error: "仅在线安全模式支持两步验证。" },
      { status: 400 }
    );
  }

  const auth = authenticateRequestSession(req, cfg.config, { touchLastSeen: false });
  if (!auth.ok || !auth.session) {
    return auth.ok ? NextResponse.json({ error: "未登录" }, { status: 401 }) : auth.response;
  }

  const rawBody = await readBoundedJsonBody(req, 8 * 1024);
  if (!rawBody.ok) {
    return NextResponse.json({ error: rawBody.error }, { status: rawBody.status });
  }

  let parsed: z.infer<typeof verifySchema>;
  try {
    parsed = verifySchema.parse(rawBody.data);
  } catch (err) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: err.issues[0]?.message || "验证码格式无效" },
        { status: 400 }
      );
    }
    return NextResponse.json({ error: "验证码格式无效" }, { status: 400 });
  }

  const clientIp = extractOnlineClientIp(req, cfg.config.trustProxy);
  const userAgent = req.headers.get("user-agent");

  try {
    const existing = readAuthOverride();
    if (existing?.totpEnabled) {
      return NextResponse.json(
        { error: "两步验证已开启。" },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    const pendingSecret = existing?.pendingTotpSecret;
    if (!pendingSecret) {
      return NextResponse.json(
        { error: "尚未初始化两步验证密钥，请先生成绑定二维码。" },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    const check = verifyTotpCode(pendingSecret, parsed.code);
    if (!check.valid) {
      recordAuthAuditLog({
        eventType: "totp_enable_failure",
        username: auth.session.username,
        ip: clientIp,
        userAgent,
        detail: check.reason,
      });
      return NextResponse.json(
        { error: "6 位动态验证码错误，请确认验证器时间同步后重试。" },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    const { plainCodes, hashes } = generateRecoveryCodes(8);
    updateAuthOverride((cur) => ({
      ...cur,
      totpSecret: pendingSecret,
      pendingTotpSecret: null,
      totpEnabled: true,
      totpLastUsedStep: check.matchedStep,
      recoveryCodeHashes: hashes,
    }));

    recordAuthAuditLog({
      eventType: "totp_enabled",
      username: auth.session.username,
      ip: clientIp,
      userAgent,
    });

    return NextResponse.json(
      {
        ok: true,
        totpEnabled: true,
        recoveryCodes: plainCodes,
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
