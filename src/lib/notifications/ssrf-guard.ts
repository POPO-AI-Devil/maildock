import dns from "node:dns/promises";
import https from "node:https";
import net from "node:net";
import type { LookupFunction } from "node:net";
import { redactString } from "@/lib/logger";

export const NOTIFICATION_FETCH_TIMEOUT_MS = 10_000;
const MAX_NOTIFICATION_URL_LENGTH = 2048;

export class NotificationSsrfError extends Error {
  public readonly code = "NOTIFICATION_SSRF_BLOCKED";

  constructor(message: string) {
    super(message);
    this.name = "NotificationSsrfError";
  }
}

export type NotificationDnsLookupFn = (
  hostname: string
) => Promise<Array<{ address: string; family: number }>>;

export type NotificationFetchFn = (
  input: string | URL,
  init?: RequestInit
) => Promise<Response>;

export type NotificationHttpsRequestFn = typeof https.request;

export interface SafeNotificationFetchOptions {
  lookupFn?: NotificationDnsLookupFn;
  fetchFn?: NotificationFetchFn;
  httpsRequestFn?: NotificationHttpsRequestFn;
  timeoutMs?: number;
}

export interface SafeNotificationFetchResult {
  ok: boolean;
  status: number;
  statusText: string;
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata",
  "metadata.goog",
  "metadata.google.internal",
  "instance-data",
  "169.254.169.254",
  "169.254.170.2",
  "fd00:ec2::254",
]);

const NUMERIC_OR_OBFUSCATED_IPV4_RE = /^(?:(?:\d+|0x[0-9a-f]+)\.)*(?:\d+|0x[0-9a-f]+)$/i;
const VALID_HOSTNAME_RE =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/;

function parseIpv4Bytes(ip: string): [number, number, number, number] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    nums.push(n);
  }
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
}

function isBlockedIpv4Bytes(bytes: [number, number, number, number]): boolean {
  const [a, b, c] = bytes;
  if (a === 0) return true; // 0.0.0.0/8 unspecified
  if (a === 10) return true; // 10.0.0.0/8 RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT + Alibaba metadata 100.100.100.200
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & AWS/GCP/Azure/ECS metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 IETF protocol assignments
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true; // 224.0.0.0/4 multicast & 240.0.0.0/4 reserved & broadcast
  return false;
}

function parseIpv6Groups(rawIp: string): number[] | null {
  const zoneIdx = rawIp.indexOf("%");
  const ip = (zoneIdx >= 0 ? rawIp.slice(0, zoneIdx) : rawIp).toLowerCase();
  if (!net.isIPv6(ip)) return null;

  const halves = ip.split("::");
  if (halves.length > 2) return null;

  const expandPart = (part: string): number[] | null => {
    if (!part) return [];
    const tokens = part.split(":");
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]!;
      if (token.includes(".")) {
        if (i !== tokens.length - 1) return null;
        const v4 = parseIpv4Bytes(token);
        if (!v4) return null;
        out.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
        out.push(parseInt(token, 16));
      }
    }
    return out;
  };

  const left = expandPart(halves[0] ?? "");
  if (!left) return null;

  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }

  const right = expandPart(halves[1] ?? "");
  if (!right) return null;

  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;

  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function extractEmbeddedIpv4FromIpv6(groups: number[]): [number, number, number, number] | null {
  const g0 = groups[0]!;
  const g1 = groups[1]!;

  // IPv4-mapped (::ffff:0:0/96), IPv4-translated SIIT (::ffff:0:0:0/96),
  // and IPv4-compatible (::/96 excluding :: and ::1)
  if (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    ((groups[4] === 0 &&
      (groups[5] === 0xffff ||
        (groups[5] === 0 && (groups[6] !== 0 || (groups[7] !== 0 && groups[7] !== 1))))) ||
      (groups[4] === 0xffff && groups[5] === 0))
  ) {
    return [
      (groups[6]! >> 8) & 0xff,
      groups[6]! & 0xff,
      (groups[7]! >> 8) & 0xff,
      groups[7]! & 0xff,
    ];
  }

  // NAT64 well-known prefix (64:ff9b::/96, RFC 6052)
  if (
    g0 === 0x0064 &&
    g1 === 0xff9b &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0
  ) {
    return [
      (groups[6]! >> 8) & 0xff,
      groups[6]! & 0xff,
      (groups[7]! >> 8) & 0xff,
      groups[7]! & 0xff,
    ];
  }

  // 6to4 (2002::/16)
  if (g0 === 0x2002) {
    return [
      (groups[1]! >> 8) & 0xff,
      groups[1]! & 0xff,
      (groups[2]! >> 8) & 0xff,
      groups[2]! & 0xff,
    ];
  }

  return null;
}

function isBlockedIpv6Groups(groups: number[]): boolean {
  // :: unspecified
  if (groups.every((g) => g === 0)) return true;

  // ::1 loopback
  if (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0 &&
    groups[6] === 0 &&
    groups[7] === 1
  ) {
    return true;
  }

  // Check any embedded IPv4 (IPv4-mapped, SIIT, IPv4-compatible, NAT64, 6to4)
  const embeddedV4 = extractEmbeddedIpv4FromIpv6(groups);
  if (embeddedV4 && isBlockedIpv4Bytes(embeddedV4)) {
    return true;
  }

  const g0 = groups[0]!;
  const g1 = groups[1]!;

  if (g0 === 0x0064 && g1 === 0xff9b && groups[2] === 0x0001) return true; // 64:ff9b:1::/48 RFC 8215 local-use NAT64
  if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA (includes AWS fd00:ec2::254)
  if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((g0 & 0xffc0) === 0xfec0) return true; // fec0::/10 deprecated site-local
  if ((g0 & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (g0 === 0x0100 && g1 === 0) return true; // 100::/64 discard
  if (g0 === 0x2001 && g1 === 0x0db8) return true; // 2001:db8::/32 documentation
  if (g0 === 0x2001 && g1 === 0x0000) return true; // 2001::/32 Teredo

  return false;
}

/**
 * Strictly determines whether an IP address is disallowed for outbound notification delivery.
 * NEVER consults MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS or MAILDOCK_ALLOW_LOCAL_MOCK_MAIL.
 */
export function isBlockedNotificationIp(ip: string): boolean {
  const clean = ip.trim().replace(/^\[|\]$/g, "");
  if (!clean) return true;
  const v4 = parseIpv4Bytes(clean);
  if (v4) return isBlockedIpv4Bytes(v4);
  const v6 = parseIpv6Groups(clean);
  if (v6) return isBlockedIpv6Groups(v6);
  return true;
}

function extractRawAuthorityHost(rawUrl: string): string | null {
  const match = /^https:\/\/([^/?#]+)/i.exec(rawUrl.trim());
  if (!match?.[1]) return null;
  let authority = match[1];
  const atIdx = authority.lastIndexOf("@");
  if (atIdx >= 0) {
    authority = authority.slice(atIdx + 1);
  }
  if (authority.startsWith("[")) {
    const closeIdx = authority.indexOf("]");
    if (closeIdx < 0) return null;
    return authority.slice(1, closeIdx).toLowerCase();
  }
  const colonIdx = authority.indexOf(":");
  return (colonIdx >= 0 ? authority.slice(0, colonIdx) : authority).toLowerCase();
}

/**
 * Synchronously validates that a notification endpoint URL strictly uses HTTPS,
 * contains no embedded credentials, and targets a valid public hostname or public IP.
 * Completely independent of MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS.
 */
export function assertSafeNotificationUrl(rawUrl: string): URL {
  if (typeof rawUrl !== "string") {
    throw new NotificationSsrfError("通知目标地址必须为字符串。");
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_NOTIFICATION_URL_LENGTH) {
    throw new NotificationSsrfError("通知目标地址为空或超出长度限制。");
  }
  if (/[\r\n\0\t]/.test(trimmed)) {
    throw new NotificationSsrfError("通知目标地址包含非法控制字符。");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new NotificationSsrfError("通知目标地址格式无效。");
  }

  if (parsed.protocol !== "https:") {
    throw new NotificationSsrfError("通知目标仅允许使用 HTTPS 协议（已拒绝非加密协议）。");
  }

  if (parsed.username || parsed.password) {
    throw new NotificationSsrfError("通知目标地址禁止内嵌用户名或密码凭据。");
  }

  if (parsed.port) {
    const portNum = Number(parsed.port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      throw new NotificationSsrfError("通知目标端口无效。");
    }
  }

  // Inspect raw authority host before URL canonicalization to reject obfuscated IPv4 forms
  const rawHost = extractRawAuthorityHost(trimmed);
  if (
    rawHost &&
    NUMERIC_OR_OBFUSCATED_IPV4_RE.test(rawHost) &&
    (!net.isIPv4(rawHost) || /(^|\.)0[0-9]+/i.test(rawHost) || /0x/i.test(rawHost))
  ) {
    throw new NotificationSsrfError("通知目标禁止使用短缩、八进制或十六进制混淆 IP 地址。");
  }

  const unbracketedHost = parsed.hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "");

  if (!unbracketedHost) {
    throw new NotificationSsrfError("通知目标主机名不能为空。");
  }

  if (BLOCKED_HOSTNAMES.has(unbracketedHost)) {
    throw new NotificationSsrfError("安全策略已拦截受限主机名（回环或云元数据地址）。");
  }

  if (
    unbracketedHost.endsWith(".local") ||
    unbracketedHost.endsWith(".internal") ||
    unbracketedHost.endsWith(".localhost") ||
    unbracketedHost.endsWith(".home.arpa")
  ) {
    throw new NotificationSsrfError("安全策略已拦截内网保留域名。");
  }

  if (net.isIP(unbracketedHost)) {
    if (isBlockedNotificationIp(unbracketedHost)) {
      throw new NotificationSsrfError("安全策略已拦截内网、回环或保留 IP 地址。");
    }
    return parsed;
  }

  if (!VALID_HOSTNAME_RE.test(unbracketedHost) || !unbracketedHost.includes(".")) {
    throw new NotificationSsrfError("通知目标主机名必须为合法公网域名。");
  }

  return parsed;
}

/**
 * Validates URL and resolves DNS records, asserting EVERY resolved IP is public/safe.
 * Completely independent of MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS.
 */
export async function resolveAndValidateNotificationUrl(
  rawUrl: string,
  lookupFn?: NotificationDnsLookupFn
): Promise<{ url: URL; addresses: Array<{ address: string; family: 4 | 6 }> }> {
  const url = assertSafeNotificationUrl(rawUrl);
  const host = url.hostname.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");

  if (net.isIP(host)) {
    if (isBlockedNotificationIp(host)) {
      throw new NotificationSsrfError("安全策略已拦截受限 IP 地址。");
    }
    return {
      url,
      addresses: [{ address: host, family: net.isIPv6(host) ? 6 : 4 }],
    };
  }

  const resolver: NotificationDnsLookupFn =
    lookupFn ?? ((hostname) => dns.lookup(hostname, { all: true, verbatim: true }));

  let records: Array<{ address: string; family: number }>;
  try {
    records = await resolver(host);
  } catch {
    throw new NotificationSsrfError("无法解析通知目标域名。");
  }

  if (!Array.isArray(records) || records.length === 0) {
    throw new NotificationSsrfError("通知目标域名未返回可用 IP 地址。");
  }

  const safeAddresses: Array<{ address: string; family: 4 | 6 }> = [];
  for (const record of records) {
    if (!record || typeof record.address !== "string" || isBlockedNotificationIp(record.address)) {
      throw new NotificationSsrfError(
        "通知目标域名解析到了回环、内网或云元数据 IP，已被 SSRF 防护拦截。"
      );
    }
    safeAddresses.push({
      address: record.address,
      family: record.family === 6 ? 6 : 4,
    });
  }

  return { url, addresses: safeAddresses };
}

/**
 * Redacts webhook URLs, bot tokens, Bark keys, query parameters, and credentials
 * before logging or persisting `lastError`.
 */
export function sanitizeNotificationError(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : "通知发送失败";

  let cleaned = redactString(raw);
  // Mask any full URL down to scheme + host + /****
  cleaned = cleaned.replace(/https?:\/\/[^\s"'<>]+/gi, (match) => {
    try {
      const parsed = new URL(match);
      return `${parsed.protocol}//${parsed.host}/****`;
    } catch {
      return "[REDACTED_URL]";
    }
  });
  // Mask Telegram bot token fragments even outside URLs (covers 5+ digit bot IDs)
  cleaned = cleaned.replace(/\bbot\d+:[A-Za-z0-9_-]{8,}\b/gi, "bot[REDACTED]");
  cleaned = cleaned.replace(/\b\d{5,}:[A-Za-z0-9_-]{20,}\b/g, "[REDACTED_TOKEN]");

  const normalized = cleaned.replace(/\s+/g, " ").trim();
  if (!normalized) return "通知发送失败";
  return normalized.slice(0, 240);
}

function normalizeRequestHeaders(
  rawHeaders: RequestInit["headers"] | undefined,
  hostHeader: string,
  bodyBuffer: Buffer | null
): Record<string, string> {
  const out: Record<string, string> = {};
  if (rawHeaders) {
    if (rawHeaders instanceof Headers) {
      rawHeaders.forEach((value, key) => {
        out[key] = value;
      });
    } else if (Array.isArray(rawHeaders)) {
      for (const [key, value] of rawHeaders) {
        out[key] = value;
      }
    } else {
      for (const [key, value] of Object.entries(rawHeaders)) {
        if (value !== undefined) {
          out[key] = String(value);
        }
      }
    }
  }

  // Always enforce Host header matching the validated target origin
  const hasHost = Object.keys(out).some((k) => k.toLowerCase() === "host");
  if (!hasHost) {
    out.Host = hostHeader;
  }

  if (bodyBuffer !== null) {
    const hasContentLength = Object.keys(out).some((k) => k.toLowerCase() === "content-length");
    if (!hasContentLength) {
      out["Content-Length"] = String(bodyBuffer.byteLength);
    }
  }

  return out;
}

function serializeRequestBody(body: RequestInit["body"] | undefined): Buffer | null {
  if (body === undefined || body === null) return null;
  if (typeof body === "string") return Buffer.from(body, "utf8");
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof Uint8Array) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  throw new Error("不支持的通知请求体类型。");
}

/**
 * Executes an outbound notification HTTPS request with:
 * - Strict HTTPS-only + DNS-verified public IP SSRF validation (ignoring private mail host allowlists)
 * - DNS pinning via node:https custom lookup (eliminates DNS Rebinding TOCTOU)
 * - TLS SNI servername + Host header + rejectUnauthorized: true
 * - No automatic redirects (3xx immediately rejected and stream destroyed)
 * - Hard 10s timeout via AbortSignal.timeout(10_000)
 * - Immediate response stream destruction / cancellation to prevent memory exhaustion
 * - Redacted errors on failure
 */
export async function safeNotificationFetch(
  rawUrl: string,
  init: Omit<RequestInit, "redirect" | "signal"> = {},
  options: SafeNotificationFetchOptions = {}
): Promise<SafeNotificationFetchResult> {
  const { url, addresses } = await resolveAndValidateNotificationUrl(rawUrl, options.lookupFn);

  const timeoutMs = Math.min(
    Math.max(100, options.timeoutMs ?? NOTIFICATION_FETCH_TIMEOUT_MS),
    NOTIFICATION_FETCH_TIMEOUT_MS
  );

  // Test hook: if caller explicitly injects fetchFn, keep strict manual redirect + timeout + cancel
  if (options.fetchFn) {
    let res: Response;
    try {
      res = await options.fetchFn(url.toString(), {
        ...init,
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      if (err instanceof NotificationSsrfError) {
        throw err;
      }
      const name = err instanceof Error ? err.name : "";
      if (name === "TimeoutError" || name === "AbortError") {
        throw new Error("通知推送请求超时（超过 10 秒）。");
      }
      throw new Error(sanitizeNotificationError(err));
    }

    try {
      if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) {
        throw new NotificationSsrfError("安全策略已拦截通知目标的重定向响应（3xx）。");
      }

      return {
        ok: res.ok,
        status: res.status,
        statusText: res.statusText || "",
      };
    } finally {
      try {
        await res.body?.cancel();
      } catch {
        // Ignore stream cancel errors
      }
    }
  }

  // Production transport: node:https with pinned lookup to prevent DNS Rebinding TOCTOU
  const expectedHost = url.hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "");
  const primary = addresses[0]!;
  const pinnedLookup: LookupFunction = (requestedHost, opts, cb) => {
    const normalizedRequested = requestedHost
      .trim()
      .toLowerCase()
      .replace(/^\[|\]$/g, "")
      .replace(/\.+$/, "");
    if (normalizedRequested !== expectedHost) {
      cb(new NotificationSsrfError("意外的通知目标域名解析请求，已被 SSRF 防护拦截。"), "", 4);
      return;
    }
    if (opts && opts.all) {
      cb(null, addresses);
      return;
    }
    if (opts && (opts.family === 4 || opts.family === 6)) {
      const matched = addresses.find((a) => a.family === opts.family);
      if (matched) {
        cb(null, matched.address, matched.family);
        return;
      }
    }
    cb(null, primary.address, primary.family);
  };

  const bodyBuffer = serializeRequestBody(init.body);
  const headers = normalizeRequestHeaders(init.headers, url.host, bodyBuffer);
  const requestImpl = options.httpsRequestFn ?? https.request;
  const signal = AbortSignal.timeout(timeoutMs);

  return new Promise<SafeNotificationFetchResult>((resolve, reject) => {
    let settled = false;
    const finishResolve = (result: SafeNotificationFetchResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const finishReject = (err: Error) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    const req = requestImpl(
      {
        protocol: "https:",
        hostname: expectedHost,
        port: url.port ? Number(url.port) : 443,
        path: `${url.pathname}${url.search}`,
        method: (init.method ?? "GET").toUpperCase(),
        headers,
        lookup: pinnedLookup,
        servername: net.isIP(expectedHost) ? undefined : expectedHost,
        rejectUnauthorized: true,
        agent: false,
        signal,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const statusText = res.statusMessage ?? "";

        // Immediately destroy the response stream so large bodies never consume memory
        res.on("error", () => {
          // Ignore post-destroy stream errors
        });
        res.destroy();

        if (status >= 300 && status < 400) {
          finishReject(new NotificationSsrfError("安全策略已拦截通知目标的重定向响应（3xx）。"));
          return;
        }

        finishResolve({
          ok: status >= 200 && status < 300,
          status,
          statusText,
        });
      }
    );

    req.on("error", (err) => {
      if (err instanceof NotificationSsrfError) {
        finishReject(err);
        return;
      }
      const code = (err as NodeJS.ErrnoException).code;
      if (err.name === "AbortError" || err.name === "TimeoutError" || code === "ABORT_ERR") {
        finishReject(new Error("通知推送请求超时（超过 10 秒）。"));
        return;
      }
      finishReject(new Error(sanitizeNotificationError(err)));
    });

    if (bodyBuffer !== null && bodyBuffer.byteLength > 0) {
      req.write(bodyBuffer);
    }
    req.end();
  });
}
