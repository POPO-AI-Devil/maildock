import { NextResponse, type NextRequest } from "next/server";
import {
  authenticateRequestSession,
  loadRuntimeConfigSafe,
  validateModeHostAndOrigin,
} from "@/lib/security/http-guard";

const PUBLIC_API_PATHS = new Set([
  "/api/health",
  "/api/csrf",
  "/api/auth/login",
  "/api/auth/logout",
  "/api/auth/session",
]);

const PUBLIC_STATIC_SHELL_PATHS = new Set([
  "/icon.png",
  "/apple-icon.png",
  "/favicon.ico",
  "/manifest.webmanifest",
  "/sw.js",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/brand-logo.png",
]);

export function proxy(request: NextRequest): NextResponse {
  const cfg = loadRuntimeConfigSafe();
  if (!cfg.ok) {
    return cfg.response;
  }

  const pathname = request.nextUrl.pathname;
  const isHealthCheck = pathname === "/api/health";
  const isApiRequest = pathname.startsWith("/api/");

  const hostCheck = validateModeHostAndOrigin(request, cfg.config, {
    isHealthCheck,
    isApiRequest,
  });
  if (!hostCheck.ok) {
    return NextResponse.json({ error: hostCheck.error }, { status: hostCheck.status });
  }

  if (cfg.config.mode === "local") {
    return NextResponse.next();
  }

  // Online mode: enforce full-site session gate except explicit public allowlist
  if (isApiRequest) {
    if (PUBLIC_API_PATHS.has(pathname)) {
      return NextResponse.next();
    }
    const auth = authenticateRequestSession(request, cfg.config);
    if (!auth.ok) {
      return auth.response;
    }
    return NextResponse.next();
  }

  if (pathname === "/login") {
    const auth = authenticateRequestSession(request, cfg.config, { touchLastSeen: false });
    if (auth.ok) {
      return NextResponse.redirect(new URL("/", cfg.config.publicOrigin.origin));
    }
    return NextResponse.next();
  }

  if (
    PUBLIC_STATIC_SHELL_PATHS.has(pathname) &&
    (request.method === "GET" || request.method === "HEAD")
  ) {
    return NextResponse.next();
  }

  const auth = authenticateRequestSession(request, cfg.config);
  if (!auth.ok) {
    return NextResponse.redirect(new URL("/login", cfg.config.publicOrigin.origin));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
};
