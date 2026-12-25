export type UnsubscribeOption =
  | { type: "https"; url: string; label: string }
  | { type: "mailto"; url: string; email: string; subject: string; label: string };

const CONTROL_CHAR_TEST_RE = /[\u0000-\u001f\u007f]/;
const CONTROL_CHAR_GLOBAL_RE = /[\u0000-\u001f\u007f]/g;
const EMAIL_BASIC_RE = /^[^\s@<>()[\]\\,;:\r\n]+@[^\s@<>()[\]\\,;:\r\n]+\.[^\s@<>()[\]\\,;:\r\n]+$/;
const NUMERIC_OR_OBFUSCATED_IPV4_RE = /^(?:(?:\d+|0x[0-9a-f]+)\.)*(?:\d+|0x[0-9a-f]+)$/i;

function parseStrictIpv4Bytes(ip: string): [number, number, number, number] | null {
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
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 10) return true; // 10.0.0.0/8 RFC1918
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & metadata
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 192 && b === 0 && c === 0) return true;
  if (a === 192 && b === 0 && c === 2) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}

function parseIpv6GroupsPure(rawIp: string): number[] | null {
  const zoneIndex = rawIp.indexOf("%");
  const ip = (zoneIndex >= 0 ? rawIp.slice(0, zoneIndex) : rawIp).toLowerCase();
  if (!ip.includes(":")) return null;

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
        const v4 = parseStrictIpv4Bytes(token);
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

function isBlockedIpv6Groups(groups: number[]): boolean {
  if (groups.every((g) => g === 0)) return true; // :: unspecified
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
    return true; // ::1 loopback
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
    return isBlockedIpv4Bytes(v4);
  }

  // NAT64 64:ff9b::/96 & 64:ff9b:1::/48
  if (g0 === 0x0064 && (g1 === 0xff9b || g1 === 0xff9c)) {
    const v4: [number, number, number, number] = [
      (groups[6]! >> 8) & 0xff,
      groups[6]! & 0xff,
      (groups[7]! >> 8) & 0xff,
      groups[7]! & 0xff,
    ];
    return isBlockedIpv4Bytes(v4);
  }

  // 6to4 2002::/16
  if (g0 === 0x2002) {
    const v4: [number, number, number, number] = [
      (groups[1]! >> 8) & 0xff,
      groups[1]! & 0xff,
      (groups[2]! >> 8) & 0xff,
      groups[2]! & 0xff,
    ];
    return isBlockedIpv4Bytes(v4);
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

function isBlockedHttpsHost(hostname: string): boolean {
  const host = hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "");

  if (!host) return true;
  if (
    host === "localhost" ||
    host === "localhost.localdomain" ||
    host === "ip6-localhost" ||
    host === "ip6-loopback" ||
    host === "metadata" ||
    host === "metadata.goog" ||
    host === "metadata.google.internal" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localhost") ||
    host.endsWith(".home.arpa")
  ) {
    return true;
  }

  // IPv6 literal
  if (host.includes(":")) {
    const groups = parseIpv6GroupsPure(host);
    return groups ? isBlockedIpv6Groups(groups) : true;
  }

  // Strict dotted IPv4 or obfuscated numeric IPv4 (hex/octal/shortened/integer)
  const v4 = parseStrictIpv4Bytes(host);
  if (v4) {
    return isBlockedIpv4Bytes(v4);
  }
  if (NUMERIC_OR_OBFUSCATED_IPV4_RE.test(host)) {
    return true;
  }

  return false;
}

function extractCandidates(rawHeader: string): string[] {
  const trimmed = rawHeader.trim();
  if (!trimmed) return [];

  const bracketed: string[] = [];
  const bracketRe = /<([^<>]+)>/g;
  let match: RegExpExecArray | null;
  while ((match = bracketRe.exec(trimmed)) !== null) {
    const val = match[1]?.trim();
    if (val) bracketed.push(val);
  }

  if (bracketed.length > 0) {
    return bracketed;
  }

  return trimmed
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * Strictly parses RFC 2369 List-Unsubscribe values and only permits https:// or mailto:
 * links to neutralize javascript:, data:, vbscript:, http:, or SSRF internal/IPv6 URLs.
 */
export function parseSafeListUnsubscribe(rawHeader: string | null | undefined): UnsubscribeOption[] {
  if (!rawHeader || CONTROL_CHAR_TEST_RE.test(rawHeader)) {
    return [];
  }

  const candidates = extractCandidates(rawHeader);
  const results: UnsubscribeOption[] = [];
  const seen = new Set<string>();

  for (const candidate of candidates) {
    if (!candidate || CONTROL_CHAR_TEST_RE.test(candidate) || /\s/.test(candidate)) {
      continue;
    }

    let parsed: URL;
    try {
      parsed = new URL(candidate);
    } catch {
      continue;
    }

    const protocol = parsed.protocol.toLowerCase();
    if (protocol === "https:") {
      if (parsed.username || parsed.password) continue;
      if (isBlockedHttpsHost(parsed.hostname)) continue;
      const safeUrl = parsed.toString();
      if (seen.has(safeUrl)) continue;
      seen.add(safeUrl);
      results.push({
        type: "https",
        url: safeUrl,
        label: parsed.hostname.replace(/\.+$/, ""),
      });
    } else if (protocol === "mailto:") {
      let email = "";
      try {
        email = decodeURIComponent(parsed.pathname).trim();
      } catch {
        continue;
      }
      if (!email || CONTROL_CHAR_TEST_RE.test(email) || !EMAIL_BASIC_RE.test(email)) {
        continue;
      }
      const rawSubject = parsed.searchParams.get("subject") || "Unsubscribe";
      const subject = rawSubject.replace(CONTROL_CHAR_GLOBAL_RE, " ").trim() || "Unsubscribe";
      const safeUrl = `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}`;
      if (seen.has(safeUrl)) continue;
      seen.add(safeUrl);
      results.push({
        type: "mailto",
        url: safeUrl,
        email,
        subject,
        label: email,
      });
    }
  }

  return results;
}
