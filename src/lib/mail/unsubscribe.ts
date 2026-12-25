export type UnsubscribeOption =
  | { type: "https"; url: string; label: string }
  | { type: "mailto"; url: string; email: string; subject: string; label: string };

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const EMAIL_BASIC_RE = /^[^\s@<>()[\]\\,;:\r\n]+@[^\s@<>()[\]\\,;:\r\n]+\.[^\s@<>()[\]\\,;:\r\n]+$/;

function isBlockedHttpsHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (
    host === "localhost" ||
    host === "localhost.localdomain" ||
    host === "ip6-localhost" ||
    host === "ip6-loopback" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host === "169.254.169.254" ||
    host === "metadata.google.internal" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localhost")
  ) {
    return true;
  }
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)) {
    return true;
  }
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) {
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
 * links to neutralize javascript:, data:, vbscript:, http:, or SSRF internal URLs.
 */
export function parseSafeListUnsubscribe(rawHeader: string | null | undefined): UnsubscribeOption[] {
  if (!rawHeader || CONTROL_CHAR_RE.test(rawHeader)) {
    return [];
  }

  const candidates = extractCandidates(rawHeader);
  const results: UnsubscribeOption[] = [];
  const seen = new Set<string>();

  for (const candidate of candidates) {
    if (!candidate || CONTROL_CHAR_RE.test(candidate) || /\s/.test(candidate)) {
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
        label: parsed.hostname,
      });
    } else if (protocol === "mailto:") {
      const email = decodeURIComponent(parsed.pathname).trim();
      if (!email || CONTROL_CHAR_RE.test(email) || !EMAIL_BASIC_RE.test(email)) {
        continue;
      }
      const subject = (parsed.searchParams.get("subject") || "Unsubscribe").replace(
        CONTROL_CHAR_RE,
        " "
      );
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
