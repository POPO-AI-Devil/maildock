import { NextRequest, NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { logger } from "@/lib/logger";
import { recordAuthAuditLog } from "@/lib/security/audit";
import {
  SESSION_COOKIE_NAME,
  buildSessionCookieAttributes,
  consumeTotpChallengeJti,
  createAuthSession,
  createTotpChallengeToken,
  getEffectivePasswordFingerprint,
  verifyOnlineLoginCredentials,
  verifyTotpChallengeToken,
} from "@/lib/security/auth";
import { mutateAuthOverride, readAuthOverride } from "@/lib/security/auth-override";
import { SecurityConfigError } from "@/lib/security/config-isolation";
import {
  guardMutatingRequest,
  loadRuntimeConfigSafe,
  readBoundedJsonBody,
} from "@/lib/security/http-guard";
import { extractOnlineClientIp } from "@/lib/security/online-request";
import {
  checkLoginRateLimit,
  clearLoginRateLimit,
  recordFailedLoginAttempt,
} from "@/lib/security/rate-limit";
import { verifyAndConsumeRecoveryCode, verifyTotpCode } from "@/lib/security/totp";

const MAX_LOGIN_BODY_BYTES = 16 * 1024;

const passwordStepSchema = z.object({
  username: z.string().trim().min(1, "请输入用户名").max(128),
  password: z.string().min(1, "请输入密码").max(512),
  totpCode: z.string().trim().min(1).max(64).optional(),
  recoveryCode: z.string().trim().min(1).max(64).optional(),
});

const challengeStepSchema = z
  .object({
    challengeToken: z.string().trim().min(1, "缺少二次验证令牌").max(2048),
    code: z.string().trim().min(1, "请输入动态验证码或恢复码").max(64).optional(),
    totpCode: z.string().trim().min(1).max(64).optional(),
    recoveryCode: z.string().trim().min(1).max(64).optional(),
  })
  .refine((v) => Boolean(v.code || v.totpCode || v.recoveryCode), {
    message: "请输入 6 位动态验证码或恢复码",
  });

const loginPayloadSchema = z.union([challengeStepSchema, passwordStepSchema]);

type SecondFactorOutcome =
  | { ok: true; method: "totp" | "recovery_code"; remainingRecoveryCodes?: number }
  | { ok: false; replayed: boolean; error: string };

function issueSessionResponse(params: {
  username: string;
  sessionSecret: Buffer;
  clientIp: string;
  userAgent: string | null;
  detail?: string | null;
  extraJson?: Record<string, unknown>;
}): NextResponse {
  const session = createAuthSession(params.username, params.sessionSecret, {
    ip: params.clientIp,
    userAgent: params.userAgent,
  });

  recordAuthAuditLog({
    eventType: "login_success",
    username: params.username,
    ip: params.clientIp,
    userAgent: params.userAgent,
    detail: params.detail ?? "password",
  });

  logger.info("Online authentication succeeded", {
    clientIp: params.clientIp,
    username: params.username,
  });

  const res = NextResponse.json(
    { ok: true, user: { username: params.username }, ...(params.extraJson ?? {}) },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
  res.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: session.rawToken,
    ...buildSessionCookieAttributes(true, false),
  });
  return res;
}

function buildSecondFactorExtra(
  outcome: Extract<SecondFactorOutcome, { ok: true }>
): Record<string, unknown> | undefined {
  if (outcome.method === "recovery_code") {
    return {
      usedRecoveryCode: true,
      remainingRecoveryCodes: outcome.remainingRecoveryCodes,
    };
  }
  return undefined;
}

function buildRateLimitedResponse(params: {
  clientIp: string;
  username: string;
  userAgent: string | null;
  retryAfterSeconds: number;
}): NextResponse {
  recordAuthAuditLog({
    eventType: "login_rate_limited",
    username: params.username,
    ip: params.clientIp,
    userAgent: params.userAgent,
    detail: `retry_after=${params.retryAfterSeconds}s`,
  });

  logger.warn("Online authentication rate-limited", {
    clientIp: params.clientIp,
    username: params.username,
    retryAfterSeconds: params.retryAfterSeconds,
  });

  return NextResponse.json(
    {
      error: `登录尝试过于频繁，请在 ${params.retryAfterSeconds} 秒后重试。`,
      retryAfterSeconds: params.retryAfterSeconds,
    },
    {
      status: 429,
      headers: {
        "Retry-After": String(params.retryAfterSeconds),
        "Cache-Control": "no-store",
      },
    }
  );
}

function verifySecondFactorForUser(params: {
  totpCode?: string;
  recoveryCode?: string;
  unifiedCode?: string;
}): SecondFactorOutcome {
  return mutateAuthOverride((cur) => {
    if (!cur.totpEnabled || !cur.totpSecret) {
      return {
        result: { ok: false as const, replayed: false, error: "当前账号未开启两步验证。" },
      };
    }

    const normalizedUnified = params.unifiedCode?.trim().replace(/\s+/g, "");
    const isSixDigits = Boolean(normalizedUnified && /^\d{6}$/.test(normalizedUnified));

    // Prefer TOTP when totpCode is given or unified code is 6 digits
    const candidateTotp = params.totpCode ?? (isSixDigits ? normalizedUnified : undefined);
    if (candidateTotp !== undefined) {
      const totpResult = verifyTotpCode(cur.totpSecret, candidateTotp, {
        lastUsedStep: cur.totpLastUsedStep,
      });
      if (totpResult.valid) {
        return {
          next: {
            ...cur,
            totpLastUsedStep: totpResult.matchedStep,
          },
          result: { ok: true as const, method: "totp" as const },
        };
      }
      if (totpResult.reason === "replayed") {
        return {
          result: {
            ok: false as const,
            replayed: true,
            error: "该动态验证码已被使用，请等待下一个 30 秒周期后重试。",
          },
        };
      }
      if (params.totpCode !== undefined || isSixDigits) {
        return {
          result: { ok: false as const, replayed: false, error: "动态验证码或恢复码错误" },
        };
      }
    }

    const candidateRecovery = params.recoveryCode ?? (!isSixDigits ? normalizedUnified : undefined);
    if (candidateRecovery !== undefined) {
      const recoveryResult = verifyAndConsumeRecoveryCode(
        candidateRecovery,
        cur.recoveryCodeHashes
      );
      if (recoveryResult.valid) {
        return {
          next: {
            ...cur,
            recoveryCodeHashes: recoveryResult.remainingHashes,
          },
          result: {
            ok: true as const,
            method: "recovery_code" as const,
            remainingRecoveryCodes: recoveryResult.remainingHashes.length,
          },
        };
      }
    }

    return {
      result: { ok: false as const, replayed: false, error: "动态验证码或恢复码错误" },
    };
  });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = guardMutatingRequest(req, { allowUnauthenticated: true });
  if (denied) return denied;

  const cfg = loadRuntimeConfigSafe();
  if (!cfg.ok) return cfg.response;

  if (cfg.config.mode !== "online") {
    return NextResponse.json(
      { error: "当前处于本地免登录模式（MAILDOCK_MODE=local），无需密码登录。" },
      { status: 400 }
    );
  }

  const rawBody = await readBoundedJsonBody(req, MAX_LOGIN_BODY_BYTES);
  if (!rawBody.ok) {
    return NextResponse.json({ error: rawBody.error }, { status: rawBody.status });
  }

  let parsed: z.infer<typeof loginPayloadSchema>;
  try {
    parsed = loginPayloadSchema.parse(rawBody.data);
  } catch (err) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: err.issues[0]?.message || "登录参数格式无效" },
        { status: 400 }
      );
    }
    return NextResponse.json({ error: "登录参数格式无效" }, { status: 400 });
  }

  const clientIp = extractOnlineClientIp(req, cfg.config.trustProxy);
  const userAgent = req.headers.get("user-agent");

  try {
    // Step 2: Challenge token + TOTP / recovery code verification
    if ("challengeToken" in parsed) {
      const rateUser = cfg.config.authUsername;
      const rateCheck = checkLoginRateLimit(clientIp, rateUser);
      if (!rateCheck.allowed) {
        return buildRateLimitedResponse({
          clientIp,
          username: rateUser,
          userAgent,
          retryAfterSeconds: rateCheck.retryAfterSeconds,
        });
      }

      const pwdFingerprint = getEffectivePasswordFingerprint(cfg.config);
      const challengeCheck = verifyTotpChallengeToken(
        parsed.challengeToken,
        cfg.config.sessionSecret,
        cfg.config.authUsername,
        pwdFingerprint
      );

      if (!challengeCheck.valid) {
        recordFailedLoginAttempt(clientIp, rateUser);
        recordAuthAuditLog({
          eventType: "login_failure",
          username: rateUser,
          ip: clientIp,
          userAgent,
          detail: `totp_challenge_${challengeCheck.reason}`,
        });
        return NextResponse.json(
          { error: "二次验证令牌无效或已过期，请重新输入用户名和密码。" },
          { status: 401, headers: { "Cache-Control": "no-store" } }
        );
      }

      const secondFactor = verifySecondFactorForUser({
        totpCode: parsed.totpCode,
        recoveryCode: parsed.recoveryCode,
        unifiedCode: parsed.code,
      });

      if (!secondFactor.ok) {
        recordFailedLoginAttempt(clientIp, cfg.config.authUsername);
        recordAuthAuditLog({
          eventType: "login_failure",
          username: cfg.config.authUsername,
          ip: clientIp,
          userAgent,
          detail: secondFactor.replayed ? "totp_replayed" : "invalid_totp_or_recovery",
        });
        return NextResponse.json(
          { error: secondFactor.error },
          { status: 401, headers: { "Cache-Control": "no-store" } }
        );
      }

      consumeTotpChallengeJti(challengeCheck.jti, challengeCheck.exp);
      clearLoginRateLimit(clientIp, cfg.config.authUsername);

      return issueSessionResponse({
        username: cfg.config.authUsername,
        sessionSecret: cfg.config.sessionSecret,
        clientIp,
        userAgent,
        detail: secondFactor.method,
        extraJson: buildSecondFactorExtra(secondFactor),
      });
    }

    // Step 1: Username + password verification
    const rateCheck = checkLoginRateLimit(clientIp, parsed.username);
    if (!rateCheck.allowed) {
      return buildRateLimitedResponse({
        clientIp,
        username: parsed.username,
        userAgent,
        retryAfterSeconds: rateCheck.retryAfterSeconds,
      });
    }

    const valid = verifyOnlineLoginCredentials(parsed.username, parsed.password, cfg.config);
    if (!valid) {
      recordFailedLoginAttempt(clientIp, parsed.username);
      recordAuthAuditLog({
        eventType: "login_failure",
        username: parsed.username,
        ip: clientIp,
        userAgent,
        detail: "invalid_credentials",
      });
      logger.warn("Online authentication failed", { clientIp, username: parsed.username });
      return NextResponse.json(
        { error: "用户名或密码错误" },
        { status: 401, headers: { "Cache-Control": "no-store" } }
      );
    }

    const override = readAuthOverride();
    if (override?.totpEnabled && override.totpSecret) {
      // Optional direct 2FA submission in same payload
      if (parsed.totpCode || parsed.recoveryCode) {
        const secondFactor = verifySecondFactorForUser({
          totpCode: parsed.totpCode,
          recoveryCode: parsed.recoveryCode,
        });
        if (!secondFactor.ok) {
          recordFailedLoginAttempt(clientIp, cfg.config.authUsername);
          recordAuthAuditLog({
            eventType: "login_failure",
            username: cfg.config.authUsername,
            ip: clientIp,
            userAgent,
            detail: secondFactor.replayed ? "totp_replayed" : "invalid_totp_or_recovery",
          });
          return NextResponse.json(
            { error: secondFactor.error },
            { status: 401, headers: { "Cache-Control": "no-store" } }
          );
        }

        clearLoginRateLimit(clientIp, parsed.username);
        return issueSessionResponse({
          username: cfg.config.authUsername,
          sessionSecret: cfg.config.sessionSecret,
          clientIp,
          userAgent,
          detail: secondFactor.method,
          extraJson: buildSecondFactorExtra(secondFactor),
        });
      }

      const challengeToken = createTotpChallengeToken(
        cfg.config.authUsername,
        cfg.config.sessionSecret,
        getEffectivePasswordFingerprint(cfg.config)
      );

      return NextResponse.json(
        {
          ok: false,
          requiresTotp: true,
          challengeToken,
        },
        { status: 200, headers: { "Cache-Control": "no-store" } }
      );
    }

    clearLoginRateLimit(clientIp, parsed.username);
    return issueSessionResponse({
      username: cfg.config.authUsername,
      sessionSecret: cfg.config.sessionSecret,
      clientIp,
      userAgent,
      detail: "password",
    });
  } catch (err) {
    if (err instanceof SecurityConfigError) {
      logger.error("Fail-closed security error during login", { err });
      return NextResponse.json(
        { error: err.message },
        { status: 503, headers: { "Cache-Control": "no-store" } }
      );
    }
    throw err;
  }
}
