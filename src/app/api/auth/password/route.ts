import { NextRequest, NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { logger } from "@/lib/logger";
import { recordAuthAuditLog } from "@/lib/security/audit";
import {
  revokeOtherAuthSessions,
  verifyOnlineLoginCredentials,
} from "@/lib/security/auth";
import { updateAuthOverride } from "@/lib/security/auth-override";
import { SecurityConfigError } from "@/lib/security/config-isolation";
import {
  authenticateRequestSession,
  guardMutatingRequest,
  loadRuntimeConfigSafe,
  readBoundedJsonBody,
} from "@/lib/security/http-guard";
import { extractOnlineClientIp } from "@/lib/security/online-request";
import { MIN_AUTH_PASSWORD_LENGTH, hashPasswordScrypt } from "@/lib/security/password";
import {
  checkSensitiveAuthRateLimit,
  clearSensitiveAuthRateLimit,
  recordFailedSensitiveAuthAttempt,
} from "@/lib/security/rate-limit";

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "请输入当前登录密码").max(512),
  newPassword: z
    .string()
    .min(MIN_AUTH_PASSWORD_LENGTH, `新密码长度不能少于 ${MIN_AUTH_PASSWORD_LENGTH} 个字符`)
    .max(512)
    .refine((v) => !/\0/.test(v) && v.trim().length > 0, "新密码包含非法字符或不能为空白"),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const cfg = loadRuntimeConfigSafe();
  if (!cfg.ok) return cfg.response;

  if (cfg.config.mode !== "online") {
    return NextResponse.json(
      { error: "仅在线安全模式支持修改网页登录密码。" },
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
      eventType: "password_change_rate_limited",
      username: auth.session.username,
      ip: clientIp,
      userAgent,
      detail: `retry_after=${rateCheck.retryAfterSeconds}s`,
    });
    return NextResponse.json(
      {
        error: `修改密码验证失败次数过多，请在 ${rateCheck.retryAfterSeconds} 秒后重试。`,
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

  let parsed: z.infer<typeof changePasswordSchema>;
  try {
    parsed = changePasswordSchema.parse(rawBody.data);
  } catch (err) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: err.issues[0]?.message || "密码参数格式无效" },
        { status: 400 }
      );
    }
    return NextResponse.json({ error: "密码参数格式无效" }, { status: 400 });
  }

  try {
    const currentValid = verifyOnlineLoginCredentials(
      auth.session.username,
      parsed.currentPassword,
      cfg.config
    );

    if (!currentValid) {
      recordFailedSensitiveAuthAttempt(clientIp, auth.session.id);
      recordAuthAuditLog({
        eventType: "password_change_failure",
        username: auth.session.username,
        ip: clientIp,
        userAgent,
        detail: "invalid_current_password",
      });
      return NextResponse.json(
        { error: "当前登录密码验证失败，请检查后重试。" },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    clearSensitiveAuthRateLimit(clientIp, auth.session.id);

    const nextHash = hashPasswordScrypt(parsed.newPassword);
    updateAuthOverride((cur) => ({
      ...cur,
      passwordHash: nextHash,
    }));

    const revokedOtherSessions = revokeOtherAuthSessions(auth.session.id);

    recordAuthAuditLog({
      eventType: "password_changed",
      username: auth.session.username,
      ip: clientIp,
      userAgent,
      detail: `revoked_other_sessions=${revokedOtherSessions}`,
    });

    logger.info("Online login password changed via web security center", {
      username: auth.session.username,
      revokedOtherSessions,
    });

    return NextResponse.json(
      { ok: true, revokedOtherSessions },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    if (err instanceof SecurityConfigError) {
      return NextResponse.json(
        { error: err.message },
        { status: err.code === "INVALID_AUTH_OVERRIDE" ? 503 : 400 }
      );
    }
    throw err;
  }
}
