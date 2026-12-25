import net from "node:net";
import {
  isAllowedLocalHostHeader,
  isContainerBridgeNatAddress,
  isLoopbackAddress,
} from "./local-request";
import type { OnlineRuntimeConfig, PublicOriginInfo } from "./runtime-config";

export interface OnlineValidationOptions {
  isHealthCheck?: boolean;
  isApiRequest?: boolean;
}

function parseHostHeaderStrict(
  rawHost: string | null,
  expected: PublicOriginInfo
): boolean {
  if (!rawHost) return false;
  const trimmed = rawHost.trim();
  if (!trimmed || /[\s,/@\\?#]/.test(trimmed)) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(`https://${trimmed}`);
  } catch {
    return false;
  }

  if (parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash) {
    return false;
  }

  const normalizedHostname = parsed.hostname.toLowerCase();
  const effectivePort = parsed.port || "443";
  return normalizedHostname === expected.hostname && effectivePort === expected.port;
}

function parseOriginOrRefererMatches(rawValue: string, expectedOrigin: string): boolean {
  const trimmed = rawValue.trim();
  if (!trimmed || /[\s\0\\@]/.test(trimmed)) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.username || parsed.password) {
    return false;
  }
  return parsed.origin === expectedOrigin;
}

function isInternalContainerHealthcheck(
  req: Pick<Request, "headers" | "method">,
  options?: OnlineValidationOptions
): boolean {
  if (!options?.isHealthCheck) return false;
  const method = req.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") return false;

  const host = req.headers.get("host");
  if (!isAllowedLocalHostHeader(host)) {
    return false;
  }

  // Reject any external proxy/origin hints on loopback health probes
  if (
    req.headers.get("forwarded") ||
    req.headers.get("origin") ||
    req.headers.get("referer") ||
    req.headers.get("x-real-ip")
  ) {
    return false;
  }

  // Next.js 16 standalone runtime injects x-forwarded-proto=http, x-forwarded-host=<host>,
  // and single-hop loopback x-forwarded-for on direct container loopback calls.
  const forwardedProto = req.headers.get("x-forwarded-proto");
  if (forwardedProto !== null && forwardedProto.trim().toLowerCase() !== "http") {
    return false;
  }

  const forwardedHost = req.headers.get("x-forwarded-host");
  if (
    forwardedHost !== null &&
    forwardedHost.trim().toLowerCase() !== host!.trim().toLowerCase()
  ) {
    return false;
  }

  const forwardedFor = req.headers.get("x-forwarded-for");
  if (forwardedFor !== null) {
    const hops = forwardedFor
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const inContainer = process.env.MAILDOCK_CONTAINER === "1";
    const singleHop = hops[0];
    const allowedIp =
      hops.length === 1 &&
      singleHop !== undefined &&
      (isLoopbackAddress(singleHop) || (inContainer && isContainerBridgeNatAddress(singleHop)));
    if (!allowedIp) {
      return false;
    }
  }

  return true;
}

export function validateOnlineHostAndOrigin(
  req: Pick<Request, "headers" | "method"> & { url?: string },
  config: OnlineRuntimeConfig,
  options?: OnlineValidationOptions
): { ok: true } | { ok: false; status: number; error: string } {
  if (isInternalContainerHealthcheck(req, options)) {
    return { ok: true };
  }

  const hostHeader = req.headers.get("host");
  if (!parseHostHeaderStrict(hostHeader, config.publicOrigin)) {
    return {
      ok: false,
      status: 403,
      error: "Host 请求头与配置的公开域名或 IP 不匹配，请求已被拒绝。",
    };
  }

  const forwardedHost = req.headers.get("x-forwarded-host");
  const forwardedProto = req.headers.get("x-forwarded-proto");
  const forwardedFor = req.headers.get("x-forwarded-for");
  const rfcForwarded = req.headers.get("forwarded");
  const requestIsHttpsUrl = Boolean(req.url && req.url.trim().toLowerCase().startsWith("https://"));

  if (!config.trustProxy) {
    if (forwardedHost || forwardedProto || forwardedFor || rfcForwarded) {
      return {
        ok: false,
        status: 403,
        error: "未启用反代信任（MAILDOCK_TRUST_PROXY），已拒绝携带转发头的请求。",
      };
    }
    if (!requestIsHttpsUrl) {
      return {
        ok: false,
        status: 403,
        error: "在线模式仅允许 HTTPS 访问。",
      };
    }
  } else {
    if (rfcForwarded) {
      return {
        ok: false,
        status: 403,
        error: "检测到未受信任的 Forwarded 请求头，已被拦截。",
      };
    }
    if (forwardedHost !== null && !parseHostHeaderStrict(forwardedHost, config.publicOrigin)) {
      return {
        ok: false,
        status: 403,
        error: "X-Forwarded-Host 与配置域名或 IP 不匹配。",
      };
    }
    if (forwardedProto !== null) {
      if (forwardedProto.trim().toLowerCase() !== "https") {
        return {
          ok: false,
          status: 403,
          error: "在线模式强制要求 HTTPS 代理协议（X-Forwarded-Proto: https）。",
        };
      }
    } else if (!requestIsHttpsUrl) {
      return {
        ok: false,
        status: 403,
        error: "缺少 HTTPS 反代协议头（X-Forwarded-Proto: https）。",
      };
    }
  }

  const method = req.method.toUpperCase();
  const isMutating = method !== "GET" && method !== "HEAD" && method !== "OPTIONS";
  const pathname = req.url ? safeExtractPathname(req.url) : "";
  const isApi = options?.isApiRequest ?? pathname.startsWith("/api/");
  const isOAuthCallbackNav =
    !isMutating && /^\/api\/oauth\/(?:gmail|outlook)\/callback$/.test(pathname);
  const secFetchMode = req.headers.get("sec-fetch-mode")?.trim().toLowerCase();

  const secFetchSite = req.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (secFetchSite) {
    const allowedFetchSite =
      secFetchSite === "same-origin" ||
      secFetchSite === "none" ||
      (!isMutating && (!isApi || isOAuthCallbackNav) && secFetchMode === "navigate");
    if (!allowedFetchSite) {
      return {
        ok: false,
        status: 403,
        error: "跨站请求已被拦截（Sec-Fetch-Site）。",
      };
    }
  }

  const origin = req.headers.get("origin");
  const referer = req.headers.get("referer");

  if (origin && !parseOriginOrRefererMatches(origin, config.publicOrigin.origin)) {
    return {
      ok: false,
      status: 403,
      error: "Origin 来源与 MAILDOCK_PUBLIC_ORIGIN 不匹配，已被拦截。",
    };
  }

  // Enforce same-origin Referer on mutating requests and API calls, while allowing
  // cross-site top-level GET page navigations (e.g. external links to / or /login)
  // and OAuth2 provider redirects to /api/oauth/{gmail,outlook}/callback.
  if (
    (isMutating || (isApi && !isOAuthCallbackNav)) &&
    referer &&
    !parseOriginOrRefererMatches(referer, config.publicOrigin.origin)
  ) {
    return {
      ok: false,
      status: 403,
      error: "Referer 来源与 MAILDOCK_PUBLIC_ORIGIN 不匹配，已被拦截。",
    };
  }

  if (isMutating && !origin && !referer) {
    return {
      ok: false,
      status: 403,
      error: "修改请求缺少同源 Origin 或 Referer 请求头。",
    };
  }

  return { ok: true };
}

function safeExtractPathname(rawUrl: string): string {
  try {
    return new URL(rawUrl).pathname;
  } catch {
    return "";
  }
}

export function extractOnlineClientIp(
  req: Pick<Request, "headers">,
  trustProxy: boolean
): string {
  if (!trustProxy) return "direct";

  // Prefer the rightmost X-Forwarded-For hop appended by our directly connected trusted proxy
  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const hops = xff
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const proxyPeerIp = hops[hops.length - 1];
    if (proxyPeerIp && net.isIP(proxyPeerIp) !== 0) {
      return proxyPeerIp.toLowerCase();
    }
  }

  const xRealIp = req.headers.get("x-real-ip")?.trim();
  if (xRealIp && net.isIP(xRealIp) !== 0) {
    return xRealIp.toLowerCase();
  }

  return "direct";
}
