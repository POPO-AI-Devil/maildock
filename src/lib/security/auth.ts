import crypto from "node:crypto";
import { and, desc, eq, gt, isNull, lt, ne, or } from "drizzle-orm";
import { getDbContext } from "@/db";
import { sessions } from "@/db/schema";
import type { SessionDeviceInfo } from "@/lib/v2-types";
import { maskClientIp, parseDeviceLabel, sanitizeUserAgent } from "./audit";
import { readAuthOverride } from "./auth-override";
import { parseScryptHash, verifyScryptPassword, type ParsedScryptHash } from "./password";
import type { OnlineRuntimeConfig } from "./runtime-config";

export const SESSION_COOKIE_NAME = "maildock_session";
export const SESSION_ABSOLUTE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const SESSION_IDLE_TTL_MS = 24 * 60 * 60 * 1000;
export const TOTP_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const SESSION_TOUCH_INTERVAL_MS = 60 * 1000;
const RAW_TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/;
const MAX_CONSUMED_CHALLENGES = 10_000;

const consumedChallengeJtis = new Map<string, number>();

export interface AuthenticatedSession {
  id: string;
  username: string;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
}

export interface CreateAuthSessionOptions {
  nowMs?: number;
  ip?: string | null;
  userAgent?: string | null;
}

export function hashSessionToken(rawToken: string, sessionSecret: Buffer): string {
  return crypto.createHmac("sha256", sessionSecret).update(rawToken, "utf8").digest("hex");
}

function timingSafeCompareStrings(a: string, b: string): boolean {
  const hashA = crypto.createHash("sha256").update(a, "utf8").digest();
  const hashB = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Resolves the active password verifier, preferring `keyDir/auth-override.enc`
 * over environment configuration when present.
 */
export function resolveEffectivePasswordHash(config: OnlineRuntimeConfig): ParsedScryptHash {
  const override = readAuthOverride();
  if (override?.passwordHash) {
    return parseScryptHash(override.passwordHash);
  }
  return config.passwordHash;
}

export function getEffectivePasswordFingerprint(config: OnlineRuntimeConfig): string {
  const parsed = resolveEffectivePasswordHash(config);
  return crypto
    .createHash("sha256")
    .update(parsed.salt)
    .update(":")
    .update(parsed.digest)
    .digest("hex")
    .slice(0, 24);
}

export function verifyOnlineLoginCredentials(
  username: string,
  password: string,
  config: OnlineRuntimeConfig
): boolean {
  const usernameMatched = timingSafeCompareStrings(username.trim(), config.authUsername);
  const effectiveHash = resolveEffectivePasswordHash(config);
  // Always execute scrypt verification regardless of username match to resist timing attacks
  const passwordMatched = verifyScryptPassword(password, effectiveHash);
  return usernameMatched && passwordMatched;
}

export function createAuthSession(
  username: string,
  sessionSecret: Buffer,
  optionsOrNowMs: number | CreateAuthSessionOptions = Date.now()
): { rawToken: string; sessionId: string; expiresAt: number } {
  const options: CreateAuthSessionOptions =
    typeof optionsOrNowMs === "number" ? { nowMs: optionsOrNowMs } : optionsOrNowMs;
  const nowMs = options.nowMs ?? Date.now();
  const maskedIp = options.ip ? maskClientIp(options.ip) : null;
  const safeUserAgent = sanitizeUserAgent(options.userAgent);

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
      userAgent: safeUserAgent,
      ip: maskedIp,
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

export function listActiveAuthSessions(
  currentSessionId: string | null,
  nowMs: number = Date.now()
): SessionDeviceInfo[] {
  const ctx = getDbContext();
  const idleCutoff = nowMs - SESSION_IDLE_TTL_MS;
  const rows = ctx.db
    .select({
      id: sessions.id,
      username: sessions.username,
      ip: sessions.ip,
      userAgent: sessions.userAgent,
      createdAt: sessions.createdAt,
      lastSeenAt: sessions.lastSeenAt,
      expiresAt: sessions.expiresAt,
      revokedAt: sessions.revokedAt,
    })
    .from(sessions)
    .where(
      and(
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, nowMs),
        gt(sessions.lastSeenAt, idleCutoff)
      )
    )
    .orderBy(desc(sessions.lastSeenAt))
    .all();

  return rows.map((row) => ({
    id: row.id,
    username: row.username,
    ip: row.ip,
    userAgent: row.userAgent,
    deviceLabel: parseDeviceLabel(row.userAgent),
    createdAt: row.createdAt,
    lastSeenAt: row.lastSeenAt,
    expiresAt: row.expiresAt,
    isCurrent: currentSessionId !== null && row.id === currentSessionId,
    revokedAt: row.revokedAt,
  }));
}

export function revokeAuthSessionById(sessionId: string, nowMs: number = Date.now()): boolean {
  const ctx = getDbContext();
  const res = ctx.db
    .update(sessions)
    .set({ revokedAt: nowMs })
    .where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)))
    .run();
  return res.changes > 0;
}

export function revokeOtherAuthSessions(
  currentSessionId: string,
  nowMs: number = Date.now()
): number {
  const ctx = getDbContext();
  const res = ctx.db
    .update(sessions)
    .set({ revokedAt: nowMs })
    .where(and(ne(sessions.id, currentSessionId), isNull(sessions.revokedAt)))
    .run();
  return res.changes;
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

function deriveTotpChallengeKey(sessionSecret: Buffer): Buffer {
  return crypto
    .createHmac("sha256", sessionSecret)
    .update("maildock:totp-challenge:v1", "utf8")
    .digest();
}

function pruneConsumedChallenges(nowMs: number): void {
  for (const [jti, exp] of consumedChallengeJtis.entries()) {
    if (exp <= nowMs) {
      consumedChallengeJtis.delete(jti);
    }
  }
  while (consumedChallengeJtis.size >= MAX_CONSUMED_CHALLENGES) {
    const oldest = consumedChallengeJtis.keys().next().value;
    if (oldest === undefined) break;
    consumedChallengeJtis.delete(oldest);
  }
}

export function createTotpChallengeToken(
  username: string,
  sessionSecret: Buffer,
  passwordFingerprint: string,
  nowMs: number = Date.now()
): string {
  const payload = {
    v: 1,
    sub: username,
    iat: nowMs,
    exp: nowMs + TOTP_CHALLENGE_TTL_MS,
    jti: crypto.randomUUID(),
    pwd: passwordFingerprint,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", deriveTotpChallengeKey(sessionSecret))
    .update(payloadB64, "utf8")
    .digest("base64url");
  return `t1.${payloadB64}.${sig}`;
}

export function verifyTotpChallengeToken(
  rawToken: string,
  sessionSecret: Buffer,
  expectedUsername: string,
  expectedPasswordFingerprint: string,
  nowMs: number = Date.now()
): { valid: true; jti: string; exp: number; username: string } | { valid: false; reason: string } {
  const parts = rawToken.trim().split(".");
  if (parts.length !== 3 || parts[0] !== "t1") {
    return { valid: false, reason: "malformed" };
  }
  const [, payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) {
    return { valid: false, reason: "malformed" };
  }

  const expectedSig = crypto
    .createHmac("sha256", deriveTotpChallengeKey(sessionSecret))
    .update(payloadB64, "utf8")
    .digest("base64url");

  const actualBuf = Buffer.from(sigB64, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    return { valid: false, reason: "bad_signature" };
  }

  let parsed: { v?: unknown; sub?: unknown; iat?: unknown; exp?: unknown; jti?: unknown; pwd?: unknown };
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  } catch {
    return { valid: false, reason: "invalid_json" };
  }

  if (
    parsed.v !== 1 ||
    typeof parsed.sub !== "string" ||
    typeof parsed.iat !== "number" ||
    typeof parsed.exp !== "number" ||
    typeof parsed.jti !== "string" ||
    typeof parsed.pwd !== "string"
  ) {
    return { valid: false, reason: "invalid_claims" };
  }

  if (nowMs >= parsed.exp || parsed.iat > nowMs + 5000) {
    return { valid: false, reason: "expired" };
  }
  if (!timingSafeCompareStrings(parsed.sub, expectedUsername)) {
    return { valid: false, reason: "subject_mismatch" };
  }
  if (!timingSafeCompareStrings(parsed.pwd, expectedPasswordFingerprint)) {
    return { valid: false, reason: "password_changed" };
  }

  pruneConsumedChallenges(nowMs);
  if (consumedChallengeJtis.has(parsed.jti)) {
    return { valid: false, reason: "replayed" };
  }

  return { valid: true, jti: parsed.jti, exp: parsed.exp, username: parsed.sub };
}

export function consumeTotpChallengeJti(
  jti: string,
  exp: number,
  nowMs: number = Date.now()
): void {
  pruneConsumedChallenges(nowMs);
  consumedChallengeJtis.set(jti, exp);
}

export function resetConsumedTotpChallenges(): void {
  consumedChallengeJtis.clear();
}
