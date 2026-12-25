import crypto from "node:crypto";
import { eq, lt, or } from "drizzle-orm";
import { getDbContext } from "@/db";
import { sessions } from "@/db/schema";
import { verifyScryptPassword } from "./password";
import type { OnlineRuntimeConfig } from "./runtime-config";

export const SESSION_COOKIE_NAME = "maildock_session";
export const SESSION_ABSOLUTE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const SESSION_IDLE_TTL_MS = 24 * 60 * 60 * 1000;
const SESSION_TOUCH_INTERVAL_MS = 60 * 1000;
const RAW_TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/;

export interface AuthenticatedSession {
  id: string;
  username: string;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
}

export function hashSessionToken(rawToken: string, sessionSecret: Buffer): string {
  return crypto.createHmac("sha256", sessionSecret).update(rawToken, "utf8").digest("hex");
}

function timingSafeCompareStrings(a: string, b: string): boolean {
  const hashA = crypto.createHash("sha256").update(a, "utf8").digest();
  const hashB = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function verifyOnlineLoginCredentials(
  username: string,
  password: string,
  config: OnlineRuntimeConfig
): boolean {
  const usernameMatched = timingSafeCompareStrings(username.trim(), config.authUsername);
  // Always execute scrypt verification regardless of username match to resist timing attacks
  const passwordMatched = verifyScryptPassword(password, config.passwordHash);
  return usernameMatched && passwordMatched;
}

export function createAuthSession(
  username: string,
  sessionSecret: Buffer,
  nowMs: number = Date.now()
): { rawToken: string; sessionId: string; expiresAt: number } {
  const ctx = getDbContext();
  const rawToken = crypto.randomBytes(32).toString("base64url");
  const tokenHash = hashSessionToken(rawToken, sessionSecret);
  const sessionId = crypto.randomUUID();
  const expiresAt = nowMs + SESSION_ABSOLUTE_TTL_MS;

  // Opportunistic cleanup of expired or old revoked sessions
  ctx.db
    .delete(sessions)
    .where(or(lt(sessions.expiresAt, nowMs), lt(sessions.revokedAt, nowMs - SESSION_IDLE_TTL_MS)))
    .run();

  ctx.db
    .insert(sessions)
    .values({
      id: sessionId,
      tokenHash,
      username,
      createdAt: nowMs,
      lastSeenAt: nowMs,
      expiresAt,
      revokedAt: null,
    })
    .run();

  return { rawToken, sessionId, expiresAt };
}

export function verifyAuthSessionToken(
  rawToken: string | null | undefined,
  sessionSecret: Buffer,
  options: { touchLastSeen?: boolean; nowMs?: number } = {}
): { valid: true; session: AuthenticatedSession } | { valid: false; reason: string } {
  if (!rawToken || !RAW_TOKEN_RE.test(rawToken)) {
    return { valid: false, reason: "missing_or_malformed" };
  }

  const nowMs = options.nowMs ?? Date.now();
  const tokenHash = hashSessionToken(rawToken, sessionSecret);
  const ctx = getDbContext();

  const row = ctx.db
    .select()
    .from(sessions)
    .where(eq(sessions.tokenHash, tokenHash))
    .limit(1)
    .get();

  if (!row) {
    return { valid: false, reason: "not_found" };
  }
  if (row.revokedAt !== null) {
    return { valid: false, reason: "revoked" };
  }
  if (nowMs >= row.expiresAt) {
    return { valid: false, reason: "expired" };
  }
  if (nowMs - row.lastSeenAt >= SESSION_IDLE_TTL_MS) {
    return { valid: false, reason: "idle_expired" };
  }

  let effectiveLastSeen = row.lastSeenAt;
  if (options.touchLastSeen !== false && nowMs - row.lastSeenAt >= SESSION_TOUCH_INTERVAL_MS) {
    ctx.db
      .update(sessions)
      .set({ lastSeenAt: nowMs })
      .where(eq(sessions.id, row.id))
      .run();
    effectiveLastSeen = nowMs;
  }

  return {
    valid: true,
    session: {
      id: row.id,
      username: row.username,
      createdAt: row.createdAt,
      lastSeenAt: effectiveLastSeen,
      expiresAt: row.expiresAt,
    },
  };
}

export function revokeAuthSessionToken(
  rawToken: string | null | undefined,
  sessionSecret: Buffer,
  nowMs: number = Date.now()
): boolean {
  if (!rawToken || !RAW_TOKEN_RE.test(rawToken)) {
    return false;
  }
  const tokenHash = hashSessionToken(rawToken, sessionSecret);
  const ctx = getDbContext();
  const res = ctx.db
    .update(sessions)
    .set({ revokedAt: nowMs })
    .where(eq(sessions.tokenHash, tokenHash))
    .run();
  return res.changes > 0;
}

export function buildSessionCookieAttributes(isOnline: boolean, clear = false) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: isOnline,
    maxAge: clear ? 0 : Math.floor(SESSION_ABSOLUTE_TTL_MS / 1000),
  };
}
