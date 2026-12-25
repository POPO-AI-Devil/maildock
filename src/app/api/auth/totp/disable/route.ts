import { NextRequest, NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { recordAuthAuditLog } from "@/lib/security/audit";
import { verifyOnlineLoginCredentials } from "@/lib/security/auth";
import { mutateAuthOverride } from "@/lib/security/auth-override";
import { SecurityConfigError } from "@/lib/security/config-isolation";
import {
  authenticateRequestSession,
  guardMutatingRequest,
  loadRuntimeConfigSafe,
  readBoundedJsonBody,
} from "@/lib/security/http-guard";
import { extractOnlineClientIp } from "@/lib/security/online-request";
import {
  checkSensitiveAuthRateLimit,
  clearSensitiveAuthRateLimit,
  recordFailedSensitiveAuthAttempt,
} from "@/lib/security/rate-limit";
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

  const clientIp = extractOnlineClientIp(req, cfg.config.trustProxy);
  const userAgent = req.headers.get("user-agent");

  const rateCheck = checkSensitiveAuthRateLimit(clientIp, auth.session.id);
  if (!rateCheck.allowed) {
    recordAuthAuditLog({
      eventType: "totp_disable_rate_limited",
      username: auth.session.username,
      ip: clientIp,
      userAgent,
      detail: `retry_after=${rateCheck.retryAfterSeconds}s`,
    });
    return NextResponse.json(
      {
        error: `关闭两步验证失败次数过多，请在 ${rateCheck.retryAfterSeconds} 秒后重试。`,
        retryAfterSeconds: rateCheck.retryAfterSeconds,
      },
      {
        status: 429,
        headers: {
          "Retry-After": String(rateCheck.retryAfterSeconds),
          "Cache-Control": "no-store",
        },
      }
    );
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

  try {
    const passwordOk = verifyOnlineLoginCredentials(
      auth.session.username,
      parsed.currentPassword,
      cfg.config
    );
    if (!passwordOk) {
      recordFailedSensitiveAuthAttempt(clientIp, auth.session.id);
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

    const outcome = mutateAuthOverride((cur) => {
      if (!cur.totpEnabled || !cur.totpSecret) {
        return { result: { ok: false as const, reason: "not_enabled" as const } };
      }

      let factorVerified = false;
      let replayed = false;

      if (parsed.totpCode || isSixDigits) {
        const totpRes = verifyTotpCode(cur.totpSecret, rawCode, {
          lastUsedStep: cur.totpLastUsedStep,
        });
        if (totpRes.valid) {
          factorVerified = true;
        } else if (totpRes.reason === "replayed") {
          replayed = true;
        }
      }

      if (!factorVerified && !replayed && (parsed.recoveryCode || !isSixDigits)) {
        const recRes = verifyAndConsumeRecoveryCode(rawCode, cur.recoveryCodeHashes);
        if (recRes.valid) {
          factorVerified = true;
        }
      }

      if (!factorVerified) {
        return {
          result: {
            ok: false as const,
            reason: replayed ? ("replayed" as const) : ("invalid_code" as const),
          },
        };
      }

      return {
        next: {
          ...cur,
          totpSecret: null,
          pendingTotpSecret: null,
          totpEnabled: false,
          totpLastUsedStep: null,
          recoveryCodeHashes: [],
        },
        result: { ok: true as const },
      };
    });

    if (!outcome.ok) {
      if (outcome.reason === "not_enabled") {
        return NextResponse.json(
          { error: "当前尚未开启两步验证。" },
          { status: 400, headers: { "Cache-Control": "no-store" } }
        );
      }

      recordFailedSensitiveAuthAttempt(clientIp, auth.session.id);
      recordAuthAuditLog({
        eventType: "totp_disable_failure",
        username: auth.session.username,
        ip: clientIp,
        userAgent,
        detail: outcome.reason === "replayed" ? "totp_replayed" : "invalid_code",
      });
      return NextResponse.json(
        {
          error:
            outcome.reason === "replayed"
              ? "该动态验证码已被使用，请等待下一个 30 秒周期或改用恢复码。"
              : "动态验证码或恢复码错误。",
        },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    clearSensitiveAuthRateLimit(clientIp, auth.session.id);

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
