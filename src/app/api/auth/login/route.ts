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

const MAX_LOGIN_BODY_BYTES = 16 * 1024;

const loginSchema = z.object({
  username: z.string().trim().min(1, "请输入用户名").max(128),
  password: z.string().min(1, "请输入密码").max(512),
});

async function readBoundedLoginJson(req: NextRequest): Promise<
  | { ok: true; data: unknown }
  | { ok: false; status: number; error: string }
> {
  const contentLengthHeader = req.headers.get("content-length");
  if (contentLengthHeader) {
    const len = Number(contentLengthHeader);
    if (Number.isFinite(len) && len > MAX_LOGIN_BODY_BYTES) {
      return { ok: false, status: 413, error: "登录请求体过大。" };
    }
  }

  let rawText: string;
  if (req.body) {
    const reader = req.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > MAX_LOGIN_BODY_BYTES) {
            await reader.cancel();
            return { ok: false, status: 413, error: "登录请求体过大。" };
          }
          chunks.push(value);
        }
      }
    } finally {
      reader.releaseLock();
    }
    rawText = Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8");
  } else {
    rawText = await req.text();
    if (Buffer.byteLength(rawText, "utf8") > MAX_LOGIN_BODY_BYTES) {
      return { ok: false, status: 413, error: "登录请求体过大。" };
    }
  }

  try {
    return { ok: true, data: JSON.parse(rawText) };
  } catch {
    return { ok: false, status: 400, error: "请求体必须为合法 JSON" };
  }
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

  const rawBody = await readBoundedLoginJson(req);
  if (!rawBody.ok) {
    return NextResponse.json({ error: rawBody.error }, { status: rawBody.status });
  }

  let parsed: z.infer<typeof loginSchema>;
  try {
    parsed = loginSchema.parse(rawBody.data);
  } catch (err) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: err.issues[0]?.message || "用户名或密码格式无效" },
        { status: 400 }
      );
    }
    return NextResponse.json({ error: "用户名或密码格式无效" }, { status: 400 });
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
