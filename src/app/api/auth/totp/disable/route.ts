import { NextRequest, NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { recordAuthAuditLog } from "@/lib/security/audit";
import { verifyOnlineLoginCredentials } from "@/lib/security/auth";
import { readAuthOverride, updateAuthOverride } from "@/lib/security/auth-override";
import { SecurityConfigError } from "@/lib/security/config-isolation";
import {
  authenticateRequestSession,
  guardMutatingRequest,
  loadRuntimeConfigSafe,
  readBoundedJsonBody,
} from "@/lib/security/http-guard";
import { extractOnlineClientIp } from "@/lib/security/online-request";
import { verifyAndConsumeRecoveryCode, verifyTotpCode } from "@/lib/security/totp";

const disableSchema = z
  .object({
    currentPassword: z.string().min(1, "请输入当前登录密码").max(512),
    code: z.string().trim().min(1, "请输入动态验证码或恢复码").max(64).optional(),
    totpCode: z.string().trim().min(1).max(64).optional(),
    recoveryCode: z.string().trim().min(1).max(64).optional(),
  })
  .refine((v) => Boolean(v.code || v.totpCode || v.recoveryCode), {
    message: "请输入 6 位动态验证码或恢复码",
  });

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const cfg = loadRuntimeConfigSafe();
  if (!cfg.ok) return cfg.response;

  if (cfg.config.mode !== "online") {
    return NextResponse.json(
      { error: "仅在线安全模式支持关闭两步验证。" },
      { status: 400 }
    );
  }

  const auth = authenticateRequestSession(req, cfg.config, { touchLastSeen: false });
  if (!auth.ok || !auth.session) {
    return auth.ok ? NextResponse.json({ error: "未登录" }, { status: 401 }) : auth.response;
  }

  const rawBody = await readBoundedJsonBody(req, 16 * 1024);
  if (!rawBody.ok) {
    return NextResponse.json({ error: rawBody.error }, { status: rawBody.status });
  }

  let parsed: z.infer<typeof disableSchema>;
  try {
    parsed = disableSchema.parse(rawBody.data);
  } catch (err) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: err.issues[0]?.message || "参数格式无效" },
        { status: 400 }
      );
    }
    return NextResponse.json({ error: "参数格式无效" }, { status: 400 });
  }

  const clientIp = extractOnlineClientIp(req, cfg.config.trustProxy);
  const userAgent = req.headers.get("user-agent");

  try {
    const existing = readAuthOverride();
    if (!existing?.totpEnabled || !existing.totpSecret) {
      return NextResponse.json(
        { error: "当前尚未开启两步验证。" },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    const passwordOk = verifyOnlineLoginCredentials(
      auth.session.username,
      parsed.currentPassword,
      cfg.config
    );
    if (!passwordOk) {
      recordAuthAuditLog({
        eventType: "totp_disable_failure",
        username: auth.session.username,
        ip: clientIp,
        userAgent,
        detail: "invalid_password",
      });
      return NextResponse.json(
        { error: "当前登录密码验证失败。" },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    const rawCode = (parsed.totpCode ?? parsed.recoveryCode ?? parsed.code ?? "").trim();
    const isSixDigits = /^\d{6}$/.test(rawCode.replace(/\s+/g, ""));

    let factorVerified = false;
    let replayed = false;

    if (parsed.totpCode || isSixDigits) {
      const totpRes = verifyTotpCode(existing.totpSecret, rawCode, {
        lastUsedStep: existing.totpLastUsedStep,
      });
      if (totpRes.valid) {
        factorVerified = true;
      } else if (totpRes.reason === "replayed") {
        replayed = true;
      }
    }

    if (!factorVerified && !replayed && (parsed.recoveryCode || !isSixDigits)) {
      const recRes = verifyAndConsumeRecoveryCode(rawCode, existing.recoveryCodeHashes);
      if (recRes.valid) {
        factorVerified = true;
      }
    }

    if (!factorVerified) {
      recordAuthAuditLog({
        eventType: "totp_disable_failure",
        username: auth.session.username,
        ip: clientIp,
        userAgent,
        detail: replayed ? "totp_replayed" : "invalid_code",
      });
      return NextResponse.json(
        {
          error: replayed
            ? "该动态验证码已被使用，请等待下一个 30 秒周期或改用恢复码。"
            : "动态验证码或恢复码错误。",
        },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    updateAuthOverride((cur) => ({
      ...cur,
      totpSecret: null,
      pendingTotpSecret: null,
      totpEnabled: false,
      totpLastUsedStep: null,
      recoveryCodeHashes: [],
    }));

    recordAuthAuditLog({
      eventType: "totp_disabled",
      username: auth.session.username,
      ip: clientIp,
      userAgent,
    });

    return NextResponse.json(
      { ok: true, totpEnabled: false },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    if (err instanceof SecurityConfigError) {
      return NextResponse.json({ error: err.message }, { status: 503 });
    }
    throw err;
  }
}
