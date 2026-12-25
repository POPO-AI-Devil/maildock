import { NextRequest, NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { logger } from "@/lib/logger";
import {
  SESSION_COOKIE_NAME,
  buildSessionCookieAttributes,
  createAuthSession,
  verifyOnlineLoginCredentials,
} from "@/lib/security/auth";
import { guardMutatingRequest, loadRuntimeConfigSafe } from "@/lib/security/http-guard";
import { extractOnlineClientIp } from "@/lib/security/online-request";
import {
  checkLoginRateLimit,
  clearLoginRateLimit,
  recordFailedLoginAttempt,
} from "@/lib/security/rate-limit";

const loginSchema = z.object({
  username: z.string().trim().min(1, "请输入用户名").max(128),
  password: z.string().min(1, "请输入密码").max(512),
});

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

  let parsed: z.infer<typeof loginSchema>;
  try {
    parsed = loginSchema.parse(await req.json());
  } catch (err) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: err.issues[0]?.message || "用户名或密码格式无效" },
        { status: 400 }
      );
    }
    return NextResponse.json({ error: "请求体必须为合法 JSON" }, { status: 400 });
  }

  const clientIp = extractOnlineClientIp(req, cfg.config.trustProxy);
  const rateCheck = checkLoginRateLimit(clientIp, parsed.username);
  if (!rateCheck.allowed) {
    logger.warn("Online authentication rate-limited", {
      clientIp,
      username: parsed.username,
      retryAfterSeconds: rateCheck.retryAfterSeconds,
    });
    return NextResponse.json(
      {
        error: `登录尝试过于频繁，请在 ${rateCheck.retryAfterSeconds} 秒后重试。`,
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

  const valid = verifyOnlineLoginCredentials(parsed.username, parsed.password, cfg.config);
  if (!valid) {
    recordFailedLoginAttempt(clientIp, parsed.username);
    logger.warn("Online authentication failed", { clientIp, username: parsed.username });
    return NextResponse.json(
      { error: "用户名或密码错误" },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }

  clearLoginRateLimit(clientIp, parsed.username);
  const session = createAuthSession(cfg.config.authUsername, cfg.config.sessionSecret);
  logger.info("Online authentication succeeded", { clientIp, username: cfg.config.authUsername });

  const res = NextResponse.json(
    { ok: true, user: { username: cfg.config.authUsername } },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
  res.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: session.rawToken,
    ...buildSessionCookieAttributes(true, false),
  });
  return res;
}
