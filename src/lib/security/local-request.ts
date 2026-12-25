const ALLOWED_LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

function extractHostnameFromHostHeader(hostHeader: string): string {
  const trimmed = hostHeader.trim().toLowerCase();
  if (trimmed.startsWith("[")) {
    const endBracket = trimmed.indexOf("]");
    return endBracket >= 0 ? trimmed.slice(0, endBracket + 1) : trimmed;
  }
  const colonIdx = trimmed.indexOf(":");
  return colonIdx >= 0 ? trimmed.slice(0, colonIdx) : trimmed;
}

export function isAllowedLocalHostHeader(hostHeader: string | null): boolean {
  if (!hostHeader) return false;
  const hostname = extractHostnameFromHostHeader(hostHeader);
  return ALLOWED_LOCAL_HOSTNAMES.has(hostname);
}

function isLoopbackAddress(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase();
  return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
}

function isContainerBridgeNatAddress(rawIp: string): boolean {
  const normalized = rawIp.trim().toLowerCase().replace(/^::ffff:/, "");
  const parts = normalized.split(".");
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = nums as [number, number, number, number];
  // Docker / Podman / container-desktop bridge NAT ranges
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 10) return true;
  return false;
}

export function validateLocalHostAndOrigin(
  req: Pick<Request, "headers" | "method">
): { ok: true } | { ok: false; status: number; error: string } {
  const hostHeader = req.headers.get("host");
  if (!isAllowedLocalHostHeader(hostHeader)) {
    return {
      ok: false,
      status: 403,
      error: "仅允许通过本机地址（localhost / 127.0.0.1 / [::1]）访问 Maildock。",
    };
  }

  const forwardedHost = req.headers.get("x-forwarded-host");
  if (forwardedHost && !isAllowedLocalHostHeader(forwardedHost)) {
    return { ok: false, status: 403, error: "检测到非本机代理主机头，请求已被拒绝。" };
  }

  // Reject RFC 7239 Forwarded header from external reverse proxies
  if (req.headers.get("forwarded")) {
    return { ok: false, status: 403, error: "禁止通过外部反向代理访问 Maildock。" };
  }

  const forwardedFor = req.headers.get("x-forwarded-for");
  if (forwardedFor) {
    const hops = forwardedFor
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (hops.length !== 1) {
      return { ok: false, status: 403, error: "禁止通过多级代理链访问 Maildock。" };
    }
    const clientIp = hops[0]!;
    const inContainer = process.env.MAILDOCK_CONTAINER === "1";
    const allowedIp =
      isLoopbackAddress(clientIp) || (inContainer && isContainerBridgeNatAddress(clientIp));
    if (!allowedIp) {
      return { ok: false, status: 403, error: "仅允许本机回环请求访问。" };
    }
  }

  const secFetchSite = req.headers.get("sec-fetch-site")?.toLowerCase();
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    return { ok: false, status: 403, error: "跨站请求已被拦截（Sec-Fetch-Site）。" };
  }

  const method = req.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
    const origin = req.headers.get("origin");
    const referer = req.headers.get("referer");
    const expectedHost = hostHeader!.trim().toLowerCase();

    if (origin) {
      let parsedOrigin: URL;
      try {
        parsedOrigin = new URL(origin);
      } catch {
        return { ok: false, status: 403, error: "非法的请求来源 Origin。" };
      }
      if (parsedOrigin.host.toLowerCase() !== expectedHost) {
        return { ok: false, status: 403, error: "跨源修改请求已被 CSRF 防护拦截。" };
      }
    } else if (referer) {
      let parsedReferer: URL;
      try {
        parsedReferer = new URL(referer);
      } catch {
        return { ok: false, status: 403, error: "非法的请求来源 Referer。" };
      }
      if (parsedReferer.host.toLowerCase() !== expectedHost) {
        return { ok: false, status: 403, error: "跨源 Referer 修改请求已被拦截。" };
      }
    }
  }

  return { ok: true };
}
