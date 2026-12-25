import crypto from "node:crypto";
import net from "node:net";
import { and, desc, eq, gte, or, sql } from "drizzle-orm";
import { getDbContext } from "@/db";
import { authAuditLogs } from "@/db/schema";
import type { AuthAuditEntry, AuthAuditEventType } from "@/lib/v2-types";

const MAX_USER_AGENT_LENGTH = 256;
const MAX_DETAIL_LENGTH = 256;

/**
 * Masks the host/interface bits of an IPv4 or IPv6 address before persisting to SQLite.
 */
export function maskClientIp(rawIp: string | null | undefined): string {
  if (!rawIp) return "direct";
  const trimmed = rawIp.trim().toLowerCase();
  if (!trimmed || trimmed === "direct") return "direct";

  const ipv4Mapped = trimmed.startsWith("::ffff:") ? trimmed.slice(7) : trimmed;
  if (net.isIPv4(ipv4Mapped)) {
    const parts = ipv4Mapped.split(".");
    return `${parts[0]}.${parts[1]}.${parts[2]}.*`;
  }

  if (net.isIPv6(trimmed)) {
    const zoneIdx = trimmed.indexOf("%");
    const cleanV6 = zoneIdx >= 0 ? trimmed.slice(0, zoneIdx) : trimmed;
    const segments = cleanV6.split(":").filter(Boolean);
    if (segments.length === 0) return "ipv6:*";
    const prefix = segments.slice(0, 3).join(":");
    return `${prefix}:*`;
  }

  return "unknown";
}

export function sanitizeUserAgent(
  rawUa: string | null | undefined,
  maxLength: number = MAX_USER_AGENT_LENGTH
): string | null {
  if (!rawUa) return null;
  const cleaned = rawUa
    .replace(/[\r\n\0\x00-\x1f\x7f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength - 1)}…` : cleaned;
}

export function parseDeviceLabel(ua: string | null | undefined): string {
  if (!ua) return "未知设备";
  const lower = ua.toLowerCase();

  let browser = "浏览器";
  if (lower.includes("edg/")) browser = "Edge";
  else if (lower.includes("opr/") || lower.includes("opera")) browser = "Opera";
  else if (lower.includes("chrome/") || lower.includes("crios/")) browser = "Chrome";
  else if (lower.includes("firefox/") || lower.includes("fxios/")) browser = "Firefox";
  else if (lower.includes("safari/")) browser = "Safari";
  else if (lower.includes("curl/")) browser = "curl";
  else if (lower.includes("maildock")) browser = "Maildock Client";

  let os = "";
  if (lower.includes("iphone") || lower.includes("ipad")) os = "iOS";
  else if (lower.includes("android")) os = "Android";
  else if (lower.includes("mac os x") || lower.includes("macintosh")) os = "macOS";
  else if (lower.includes("windows")) os = "Windows";
  else if (lower.includes("linux")) os = "Linux";

  return os ? `${browser} · ${os}` : browser;
}

export function recordAuthAuditLog(input: {
  eventType: AuthAuditEventType;
  username?: string | null;
  ip?: string | null;
  userAgent?: string | null;
  detail?: string | null;
  nowMs?: number;
}): void {
  const ctx = getDbContext();
  const createdAt = input.nowMs ?? Date.now();
  const safeDetail = input.detail
    ? input.detail.replace(/[\r\n\0]/g, " ").trim().slice(0, MAX_DETAIL_LENGTH)
    : null;

  ctx.db
    .insert(authAuditLogs)
    .values({
      id: crypto.randomUUID(),
      eventType: input.eventType,
      username: input.username ? input.username.slice(0, 128) : null,
      ip: input.ip ? maskClientIp(input.ip) : null,
      userAgent: sanitizeUserAgent(input.userAgent),
      detail: safeDetail,
      createdAt,
    })
    .run();
}

export function listRecentAuthAuditLogs(limit = 50): AuthAuditEntry[] {
  const ctx = getDbContext();
  const boundedLimit = Math.max(1, Math.min(limit, 100));
  const rows = ctx.db
    .select()
    .from(authAuditLogs)
    .orderBy(desc(authAuditLogs.createdAt))
    .limit(boundedLimit)
    .all();

  return rows.map((row) => ({
    id: row.id,
    eventType: row.eventType as AuthAuditEventType,
    username: row.username,
    ip: row.ip,
    userAgent: row.userAgent,
    detail: row.detail,
    createdAt: row.createdAt,
  }));
}

export function getLastSuccessfulLoginAt(): number | null {
  const ctx = getDbContext();
  const row = ctx.db
    .select({ createdAt: authAuditLogs.createdAt })
    .from(authAuditLogs)
    .where(eq(authAuditLogs.eventType, "login_success"))
    .orderBy(desc(authAuditLogs.createdAt))
    .limit(1)
    .get();
  return row?.createdAt ?? null;
}

export function getFailedLoginCount24h(nowMs: number = Date.now()): number {
  const ctx = getDbContext();
  const cutoff = nowMs - 24 * 60 * 60 * 1000;
  const row = ctx.db
    .select({ cnt: sql<number>`COUNT(*)` })
    .from(authAuditLogs)
    .where(
      and(
        gte(authAuditLogs.createdAt, cutoff),
        or(
          eq(authAuditLogs.eventType, "login_failure"),
          eq(authAuditLogs.eventType, "login_rate_limited")
        )
      )
    )
    .get();
  return Number(row?.cnt ?? 0);
}
