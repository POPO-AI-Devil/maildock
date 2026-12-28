import dns from "node:dns/promises";
import net from "node:net";
import type { LookupFunction } from "node:net";

export class SsrfBlockedError extends Error {
  public readonly code = "SSRF_BLOCKED";

  constructor(message: string) {
    super(message);
    this.name = "SsrfBlockedError";
  }
}

export interface SsrfValidationOptions {
  allowLoopbackMock?: boolean;
  purpose?: "imap" | "smtp" | "remote-resource";
}

const CLOUD_METADATA_HOSTNAMES = new Set([
  "metadata.google.internal",
  "metadata.goog",
  "metadata",
  "169.254.169.254",
  "169.254.170.2",
  "fd00:ec2::254",
]);

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  ...CLOUD_METADATA_HOSTNAMES,
]);

const VALID_EXACT_HOSTNAME_RE =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/;

const NUMERIC_OR_OBFUSCATED_IPV4_RE = /^(?:(?:\d+|0x[0-9a-f]+)\.)*(?:\d+|0x[0-9a-f]+)$/i;

const BLOCKED_MAIL_PORTS = new Set([
  21, 22, 23, 53, 67, 68, 69, 80, 111, 135, 137, 138, 139, 161, 389, 443, 445,
  512, 513, 514, 631, 873, 1433, 1521, 2049, 2375, 2376, 3306, 3389, 5432,
  5900, 6379, 6443, 8080, 8443, 9000, 9200, 11211, 27017,
]);

function isLocalMockAllowed(options?: SsrfValidationOptions): boolean {
  if (options?.allowLoopbackMock !== undefined) {
    return options.allowLoopbackMock;
  }
  return process.env.MAILDOCK_ALLOW_LOCAL_MOCK_MAIL === "1";
}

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

function isLoopbackIpv4Bytes([a]: [number, number, number, number]): boolean {
  return a === 127;
}

function isCloudMetadataIpv4Bytes([a, b, c, d]: [number, number, number, number]): boolean {
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & AWS/GCP/Azure/ECS metadata
  if (a === 100 && b === 100 && c === 100 && d === 200) return true; // Alibaba Cloud metadata
  return false;
}

function isUnroutableSystemIpv4Bytes([a]: [number, number, number, number]): boolean {
  if (a === 0) return true; // 0.0.0.0/8 unspecified
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isBlockedIpv4Bytes(bytes: [number, number, number, number], allowLoopback: boolean): boolean {
  const [a, b, c] = bytes;
  if (a === 127) return !allowLoopback; // 127.0.0.0/8 loopback
  if (a === 0) return true; // 0.0.0.0/8 "this network"
  if (a === 10) return true; // 10.0.0.0/8 RFC1918
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 IETF protocol assignments
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true; // 224.0.0.0/4 multicast & 240.0.0.0/4 reserved
  return false;
}

function parseIpv6Groups(rawIp: string): number[] | null {
  const zoneIndex = rawIp.indexOf("%");
  const ip = (zoneIndex >= 0 ? rawIp.slice(0, zoneIndex) : rawIp).toLowerCase();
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

function isLoopbackIpv6Groups(groups: number[]): boolean {
  return (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0 &&
    groups[6] === 0 &&
    groups[7] === 1
  );
}

function extractEmbeddedIpv4FromIpv6(groups: number[]): [number, number, number, number] | null {
  const g0 = groups[0]!;
  const g1 = groups[1]!;

  // IPv4-mapped (::ffff:0:0/96) or IPv4-compatible (::/96, excluding :: and ::1)
  if (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    (groups[5] === 0xffff || (groups[5] === 0 && (groups[6] !== 0 || (groups[7] !== 0 && groups[7] !== 1))))
  ) {
    return [
      (groups[6]! >> 8) & 0xff,
      groups[6]! & 0xff,
      (groups[7]! >> 8) & 0xff,
      groups[7]! & 0xff,
    ];
  }

  // NAT64 64:ff9b::/96 and 64:ff9b:1::/48
  if (g0 === 0x0064 && (g1 === 0xff9b || g1 === 0xff9c)) {
    return [
      (groups[6]! >> 8) & 0xff,
      groups[6]! & 0xff,
      (groups[7]! >> 8) & 0xff,
      groups[7]! & 0xff,
    ];
  }

  // 6to4 2002::/16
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

function isCloudMetadataIpv6Groups(groups: number[]): boolean {
  // AWS EC2 IMDSv2 IPv6 endpoint (fd00:ec2::254 and fd00:ec2::/32 metadata range)
  if (groups[0] === 0xfd00 && groups[1] === 0x0ec2) {
    return true;
  }
  const embeddedV4 = extractEmbeddedIpv4FromIpv6(groups);
  if (embeddedV4 && isCloudMetadataIpv4Bytes(embeddedV4)) {
    return true;
  }
  return false;
}

function isUnroutableSystemIpv6Groups(groups: number[]): boolean {
  if (groups.every((g) => g === 0)) return true; // :: unspecified
  const g0 = groups[0]!;
  if ((g0 & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  const embeddedV4 = extractEmbeddedIpv4FromIpv6(groups);
  if (embeddedV4 && isUnroutableSystemIpv4Bytes(embeddedV4)) {
    return true;
  }
  return false;
}

export function isCloudMetadataIp(ip: string): boolean {
  const cleanIp = ip.trim().replace(/^\[|\]$/g, "");
  const v4 = parseIpv4Bytes(cleanIp);
  if (v4) return isCloudMetadataIpv4Bytes(v4);
  const v6 = parseIpv6Groups(cleanIp);
  if (v6) return isCloudMetadataIpv6Groups(v6);
  return false;
}

function isUnroutableSystemIp(ip: string): boolean {
  const cleanIp = ip.trim().replace(/^\[|\]$/g, "");
  const v4 = parseIpv4Bytes(cleanIp);
  if (v4) return isUnroutableSystemIpv4Bytes(v4);
  const v6 = parseIpv6Groups(cleanIp);
  if (v6) return isUnroutableSystemIpv6Groups(v6);
  return true;
}

function canonicalizeIpAddress(ip: string): string | null {
  const cleanIp = ip.trim().replace(/^\[|\]$/g, "");
  const v4 = parseIpv4Bytes(cleanIp);
  if (v4) {
    return `${v4[0]}.${v4[1]}.${v4[2]}.${v4[3]}`;
  }
  const v6 = parseIpv6Groups(cleanIp);
  if (v6) {
    return v6.map((g) => g.toString(16).padStart(4, "0")).join(":");
  }
  return null;
}

function isMailPurpose(options?: SsrfValidationOptions): boolean {
  return options?.purpose === "imap" || options?.purpose === "smtp";
}

/**
 * Parses MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS (comma-separated exact hostnames or IPv4/IPv6 literals).
 * Strictly ignores wildcards (*, ?), CIDR masks (/), obfuscated IPs, cloud metadata endpoints,
 * and malformed entries. Only applies to IMAP/SMTP connections (never HTTP webhooks or remote URLs).
 */
export function getAllowedPrivateMailHosts(
  rawEnv: string | undefined = process.env.MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS
): { hosts: Set<string>; ips: Set<string> } {
  const hosts = new Set<string>();
  const ips = new Set<string>();
  if (!rawEnv || !rawEnv.trim()) {
    return { hosts, ips };
  }

  for (const part of rawEnv.split(",")) {
    const trimmed = part.trim().toLowerCase();
    if (!trimmed) continue;
    // Reject wildcards, CIDRs, URLs, paths, userinfo, or whitespace
    if (trimmed.includes("*") || trimmed.includes("?") || trimmed.includes("://") || /[\s/?#@\\]/.test(trimmed)) {
      continue;
    }
    const unbracketed =
      trimmed.startsWith("[") && trimmed.endsWith("]") ? trimmed.slice(1, -1) : trimmed;
    const normalized = unbracketed.replace(/\.+$/, "");
    if (!normalized) continue;

    if (CLOUD_METADATA_HOSTNAMES.has(normalized)) {
      continue;
    }

    // Reject obfuscated/shortened numeric IPv4 forms
    if (
      NUMERIC_OR_OBFUSCATED_IPV4_RE.test(normalized) &&
      (!net.isIPv4(normalized) || /(^|\.)0[0-9]+/i.test(normalized) || /0x/i.test(normalized))
    ) {
      continue;
    }

    if (net.isIP(normalized)) {
      if (isCloudMetadataIp(normalized) || isUnroutableSystemIp(normalized)) {
        continue;
      }
      const canonical = canonicalizeIpAddress(normalized);
      if (canonical) {
        ips.add(canonical);
      }
      continue;
    }

    if (VALID_EXACT_HOSTNAME_RE.test(normalized)) {
      hosts.add(normalized);
    }
  }

  return { hosts, ips };
}

function isExplicitlyAllowedPrivateMailIp(ip: string, options?: SsrfValidationOptions): boolean {
  if (!isMailPurpose(options)) return false;
  if (isCloudMetadataIp(ip) || isUnroutableSystemIp(ip)) return false;
  const canonical = canonicalizeIpAddress(ip);
  if (!canonical) return false;
  const { ips } = getAllowedPrivateMailHosts();
  return ips.has(canonical);
}

function isExplicitlyAllowedPrivateMailHost(host: string, options?: SsrfValidationOptions): boolean {
  if (!isMailPurpose(options)) return false;
  if (CLOUD_METADATA_HOSTNAMES.has(host)) return false;
  const { hosts } = getAllowedPrivateMailHosts();
  return hosts.has(host);
}

function isBlockedIpv6Groups(groups: number[], allowLoopback: boolean): boolean {
  const isAllZero = groups.every((g) => g === 0);
  if (isAllZero) return true; // :: unspecified

  if (isLoopbackIpv6Groups(groups)) {
    return !allowLoopback;
  }

  const g0 = groups[0]!;
  const g1 = groups[1]!;

  // IPv4-mapped (::ffff:0:0/96) or IPv4-compatible (::/96)
  if (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    (groups[5] === 0xffff || groups[5] === 0)
  ) {
    const v4: [number, number, number, number] = [
      (groups[6]! >> 8) & 0xff,
      groups[6]! & 0xff,
      (groups[7]! >> 8) & 0xff,
      groups[7]! & 0xff,
    ];
    return isBlockedIpv4Bytes(v4, allowLoopback);
  }

  // NAT64 64:ff9b::/96 and 64:ff9b:1::/48
  if (g0 === 0x0064 && (g1 === 0xff9b || g1 === 0xff9c)) {
    const v4: [number, number, number, number] = [
      (groups[6]! >> 8) & 0xff,
      groups[6]! & 0xff,
      (groups[7]! >> 8) & 0xff,
      groups[7]! & 0xff,
    ];
    return isBlockedIpv4Bytes(v4, allowLoopback);
  }

  // 6to4 2002::/16
  if (g0 === 0x2002) {
    const v4: [number, number, number, number] = [
      (groups[1]! >> 8) & 0xff,
      groups[1]! & 0xff,
      (groups[2]! >> 8) & 0xff,
      groups[2]! & 0xff,
    ];
    return isBlockedIpv4Bytes(v4, allowLoopback);
  }

  if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
  if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((g0 & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local
  if ((g0 & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (g0 === 0x0100 && g1 === 0) return true; // 100::/64 discard
  if (g0 === 0x2001 && g1 === 0x0db8) return true; // 2001:db8::/32 documentation
  if (g0 === 0x2001 && g1 === 0x0000) return true; // 2001::/32 Teredo

  return false;
}

export function isBlockedIpAddress(ip: string, options?: SsrfValidationOptions): boolean {
  const cleanIp = ip.trim().replace(/^\[|\]$/g, "");
  if (isCloudMetadataIp(cleanIp)) {
    return true;
  }
  if (isExplicitlyAllowedPrivateMailIp(cleanIp, options)) {
    return false;
  }
  const allowLoopback = isLocalMockAllowed(options);
  const v4 = parseIpv4Bytes(cleanIp);
  if (v4) {
    return isBlockedIpv4Bytes(v4, allowLoopback);
  }
  const v6 = parseIpv6Groups(cleanIp);
  if (v6) {
    return isBlockedIpv6Groups(v6, allowLoopback);
  }
  return true;
}

function isLoopbackIp(ip: string): boolean {
  const clean = ip.trim().replace(/^\[|\]$/g, "");
  const v4 = parseIpv4Bytes(clean);
  if (v4) return isLoopbackIpv4Bytes(v4);
  const v6 = parseIpv6Groups(clean);
  if (v6) return isLoopbackIpv6Groups(v6);
  return false;
}

export function normalizeHostInput(rawHost: string): string {
  const trimmed = rawHost.trim().toLowerCase();
  if (!trimmed) {
    throw new SsrfBlockedError("服务器地址不能为空。");
  }
  if (trimmed.includes("://") || /[\s/?#@\\]/.test(trimmed)) {
    throw new SsrfBlockedError("服务器地址格式无效，只能填写主机名或 IP，不能包含协议或路径。");
  }
  const unbracketed = trimmed.startsWith("[") && trimmed.endsWith("]") ? trimmed.slice(1, -1) : trimmed;
  return unbracketed.replace(/\.+$/, "");
}

export function validateMailPort(port: number, options?: SsrfValidationOptions): void {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new SsrfBlockedError("端口号必须在 1 到 65535 之间。");
  }
  if (BLOCKED_MAIL_PORTS.has(port) && !isLocalMockAllowed(options)) {
    throw new SsrfBlockedError(`安全策略禁止使用非邮件敏感端口 ${port}。`);
  }
}

export function assertSafeHostLiteral(rawHost: string, options?: SsrfValidationOptions): string {
  const host = normalizeHostInput(rawHost);
  const allowLoopback = isLocalMockAllowed(options);

  // Block shortened IPv4 (e.g. 127.1, 192.168.1), single-integer IPv4 (2130706433),
  // and any octal/hex IPv4 segment (e.g. 0x7f000001, 127.0x0.0.1, 0177.0.0.1, 0177.1)
  if (
    NUMERIC_OR_OBFUSCATED_IPV4_RE.test(host) &&
    (!net.isIPv4(host) || /(^|\.)0[0-9]+/i.test(host) || /0x/i.test(host))
  ) {
    throw new SsrfBlockedError("安全策略禁止使用短缩、八进制或十六进制混淆 IP 地址。");
  }

  if (net.isIP(host)) {
    if (isBlockedIpAddress(host, options)) {
      throw new SsrfBlockedError(`安全策略已拦截受限 IP 地址：${host}`);
    }
    return host;
  }

  if (CLOUD_METADATA_HOSTNAMES.has(host)) {
    throw new SsrfBlockedError(`安全策略已拦截云元数据主机名：${host}`);
  }

  const explicitlyAllowedPrivateHost = isExplicitlyAllowedPrivateMailHost(host, options);

  if (BLOCKED_HOSTNAMES.has(host)) {
    if (
      !explicitlyAllowedPrivateHost &&
      !(allowLoopback && (host === "localhost" || host === "ip6-localhost" || host === "ip6-loopback"))
    ) {
      throw new SsrfBlockedError(`安全策略已拦截受限主机名：${host}`);
    }
  }

  if (
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localhost") ||
    host.endsWith(".home.arpa")
  ) {
    if (!explicitlyAllowedPrivateHost && !(allowLoopback && host.endsWith(".localhost"))) {
      throw new SsrfBlockedError(`安全策略已拦截内网保留域名：${host}`);
    }
  }

  if (!/^[a-z0-9.-]+$/.test(host)) {
    throw new SsrfBlockedError("主机名包含非法字符。");
  }

  return host;
}

export interface PinnedHostResolution {
  host: string;
  addresses: Array<{ address: string; family: 4 | 6 }>;
  lookup: LookupFunction;
}

export async function resolveAndPinHost(
  rawHost: string,
  port: number,
  options?: SsrfValidationOptions
): Promise<PinnedHostResolution> {
  validateMailPort(port, options);
  const host = assertSafeHostLiteral(rawHost, options);
  const allowLoopback = isLocalMockAllowed(options);

  if (net.isIP(host)) {
    const family = net.isIPv6(host) ? 6 : 4;
    const addresses: Array<{ address: string; family: 4 | 6 }> = [{ address: host, family }];
    const lookup: LookupFunction = (_hostname, opts, cb) => {
      if (opts && opts.all) {
        cb(null, addresses);
        return;
      }
      cb(null, host, family);
    };
    return { host, addresses, lookup };
  }

  let resolved: Array<{ address: string; family: number }>;
  try {
    resolved = await dns.lookup(host, { all: true, verbatim: true });
  } catch {
    if ((allowLoopback || isExplicitlyAllowedPrivateMailHost(host, options)) && host === "localhost") {
      resolved = [{ address: "127.0.0.1", family: 4 }];
    } else {
      throw new SsrfBlockedError(`无法解析邮件服务器域名：${host}`);
    }
  }

  if (!resolved.length) {
    throw new SsrfBlockedError(`域名未返回可用 IP 地址：${host}`);
  }

  const hostExplicitlyAllowed = isExplicitlyAllowedPrivateMailHost(host, options);

  const safeAddresses: Array<{ address: string; family: 4 | 6 }> = [];
  for (const record of resolved) {
    if (isCloudMetadataIp(record.address) || isUnroutableSystemIp(record.address)) {
      throw new SsrfBlockedError(`域名 ${host} 解析到了云元数据或不可路由地址，已被 SSRF 防护拦截。`);
    }
    if (!hostExplicitlyAllowed) {
      if (isBlockedIpAddress(record.address, options)) {
        throw new SsrfBlockedError(`域名 ${host} 解析到了受限/内网 IP，已被 SSRF 防护拦截。`);
      }
      if (
        allowLoopback &&
        host !== "localhost" &&
        isLoopbackIp(record.address) &&
        !isExplicitlyAllowedPrivateMailIp(record.address, options)
      ) {
        throw new SsrfBlockedError(`外部域名 ${host} 解析到了回环地址，已被 SSRF 防护拦截。`);
      }
    }
    safeAddresses.push({
      address: record.address,
      family: record.family === 6 ? 6 : 4,
    });
  }

  const primary = safeAddresses[0]!;
  const lookup: LookupFunction = (requestedHost, opts, cb) => {
    const normalizedRequested = requestedHost.trim().toLowerCase().replace(/\.+$/, "");
    if (normalizedRequested !== host) {
      const err = new SsrfBlockedError(`意外的域名解析请求：${requestedHost}`);
      cb(err, "", 4);
      return;
    }

    if (opts && opts.all) {
      cb(null, safeAddresses);
      return;
    }
    if (opts && (opts.family === 4 || opts.family === 6)) {
      const matched = safeAddresses.find((a) => a.family === opts.family);
      if (matched) {
        cb(null, matched.address, matched.family);
        return;
      }
    }
    cb(null, primary.address, primary.family);
  };

  return { host, addresses: safeAddresses, lookup };
}

export function isUnsafeRemoteUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return true;
  const normalized = trimmed.startsWith("//") ? `https:${trimmed}` : trimmed;
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return true;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return true;
  }
  try {
    assertSafeHostLiteral(parsed.hostname, { allowLoopbackMock: false, purpose: "remote-resource" });
    return false;
  } catch {
    return true;
  }
}
