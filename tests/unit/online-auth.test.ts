import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET as getCsrfRoute } from "@/app/api/csrf/route";
import { redactString, redactValue } from "@/lib/logger";
import { SecurityConfigError } from "@/lib/security/config-isolation";
import { extractOnlineClientIp, validateOnlineHostAndOrigin } from "@/lib/security/online-request";
import { hashPasswordScrypt, parseScryptHash, verifyScryptPassword } from "@/lib/security/password";
import {
  LOGIN_RATE_LIMIT_MAX_ENTRIES,
  LOGIN_RATE_LIMIT_MAX_FAILURES,
  LOGIN_RATE_LIMIT_WINDOW_MS,
  checkLoginRateLimit,
  clearLoginRateLimit,
  getLoginRateLimiterSizes,
  recordFailedLoginAttempt,
} from "@/lib/security/rate-limit";
import {
  getMaildockMode,
  getRuntimeSecurityConfig,
  type OnlineRuntimeConfig,
} from "@/lib/security/runtime-config";
import { createIsolatedTestEnv, type IsolatedTestEnv } from "../helpers/test-env";

describe("Online Mode Security Config, Password Hashing & Rate Limiter", () => {
  let env: IsolatedTestEnv;

  beforeEach(() => {
    env = createIsolatedTestEnv("maildock-online-unit-");
  });

  afterEach(() => {
    env.cleanup();
  });

  it("defaults to local mode and fails closed on invalid MAILDOCK_MODE or missing online config", () => {
    expect(getMaildockMode()).toBe("local");
    expect(getRuntimeSecurityConfig()).toEqual({ mode: "local" });

    process.env.MAILDOCK_MODE = "staging";
    expect(() => getMaildockMode()).toThrow(SecurityConfigError);
    expect(() => getRuntimeSecurityConfig()).toThrow(SecurityConfigError);

    // Online mode missing required env vars -> Fail-Closed
    process.env.MAILDOCK_MODE = "online";
    expect(() => getRuntimeSecurityConfig()).toThrow(SecurityConfigError);

    // Reject http://, userinfo@, paths, queries in MAILDOCK_PUBLIC_ORIGIN
    process.env.MAILDOCK_AUTH_USERNAME = "admin";
    process.env.MAILDOCK_AUTH_PASSWORD_HASH = hashPasswordScrypt("StrongMailPass#2026");

    for (const badOrigin of [
      "http://mail.example.com",
      "https://mail.example.com@evil.com",
      "https://user:pass@mail.example.com",
      "https://mail.example.com/app",
      "https://mail.example.com?foo=bar",
      "not-a-url",
    ]) {
      process.env.MAILDOCK_PUBLIC_ORIGIN = badOrigin;
      expect(() => getRuntimeSecurityConfig()).toThrow(SecurityConfigError);
    }

    // Valid origin, missing username -> Fail-Closed
    process.env.MAILDOCK_PUBLIC_ORIGIN = "https://mail.example.com";
    process.env.MAILDOCK_AUTH_USERNAME = "   ";
    expect(() => getRuntimeSecurityConfig()).toThrow(SecurityConfigError);

    // Missing password hash & plaintext -> Fail-Closed
    process.env.MAILDOCK_AUTH_USERNAME = "admin";
    delete process.env.MAILDOCK_AUTH_PASSWORD_HASH;
    delete process.env.MAILDOCK_AUTH_PASSWORD;
    expect(() => getRuntimeSecurityConfig()).toThrow(SecurityConfigError);

    // Malformed password hash must fail closed even if plaintext fallback is present
    process.env.MAILDOCK_AUTH_PASSWORD_HASH = "plain:bad:format";
    process.env.MAILDOCK_AUTH_PASSWORD = "ValidPlaintextPassword123!";
    expect(() => getRuntimeSecurityConfig()).toThrow(SecurityConfigError);

    // Weak plaintext password (< 12 chars) must fail closed
    delete process.env.MAILDOCK_AUTH_PASSWORD_HASH;
    process.env.MAILDOCK_AUTH_PASSWORD = "short-pass";
    expect(() => getRuntimeSecurityConfig()).toThrow(SecurityConfigError);

    // Valid >= 12 char plaintext password works in-memory without persisting to disk
    process.env.MAILDOCK_AUTH_PASSWORD = "ValidPlaintextPassword123!";
    const plainCfg = getRuntimeSecurityConfig() as OnlineRuntimeConfig;
    expect(plainCfg.mode).toBe("online");
    expect(verifyScryptPassword("ValidPlaintextPassword123!", plainCfg.passwordHash)).toBe(true);
    expect(fs.readdirSync(env.dataDir)).toEqual([]);
  });

  it("validates MAILDOCK_SESSION_SECRET length/entropy or auto-generates 0600 session.key in isolated keyDir", async () => {
    process.env.MAILDOCK_MODE = "online";
    process.env.MAILDOCK_PUBLIC_ORIGIN = "https://mail.example.com";
    process.env.MAILDOCK_AUTH_USERNAME = "admin";
    process.env.MAILDOCK_AUTH_PASSWORD_HASH = hashPasswordScrypt("StrongMailPass#2026");

    // Reject weak, short, or low-entropy session secrets across hex, base64, and utf8
    for (const badSecret of [
      "too-short",
      "0123456789abcdef0123456789abcdef", // 32 hex chars = only 16 bytes
      "0000000000000000000000000000000000000000000000000000000000000000", // 64 hex zeros (low entropy)
      Buffer.alloc(32, 0x41).toString("base64"), // base64 repeated byte (low entropy)
      "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    ]) {
      process.env.MAILDOCK_SESSION_SECRET = badSecret;
      expect(() => getRuntimeSecurityConfig()).toThrow(SecurityConfigError);
    }

    // Invalid MAILDOCK_MASTER_KEY must fail closed in getRuntimeSecurityConfig and return 503 on /api/csrf
    process.env.MAILDOCK_MASTER_KEY = "not-a-valid-32-byte-key";
    expect(() => getRuntimeSecurityConfig()).toThrow(SecurityConfigError);
    const csrf503 = await getCsrfRoute(
      new NextRequest("https://mail.example.com/api/csrf", {
        headers: { host: "mail.example.com", "x-forwarded-proto": "https" },
      })
    );
    expect(csrf503.status).toBe(503);
    delete process.env.MAILDOCK_MASTER_KEY;

    // Omit MAILDOCK_SESSION_SECRET -> auto-create 0600 session.key in secretsDir (outside dataDir)
    delete process.env.MAILDOCK_SESSION_SECRET;
    const cfg = getRuntimeSecurityConfig() as OnlineRuntimeConfig;
    expect(cfg.sessionSecret.length).toBeGreaterThanOrEqual(32);

    const sessionKeyPath = path.join(env.secretsDir, "session.key");
    expect(fs.existsSync(sessionKeyPath)).toBe(true);
    const stat = fs.statSync(sessionKeyPath);
    expect(stat.mode & 0o077).toBe(0);
    expect(sessionKeyPath.startsWith(env.dataDir)).toBe(false);
  });

  it("generates and verifies scrypt password hashes via scripts/hash-password.mjs without '$' interpolation", () => {
    const scriptPath = path.resolve(process.cwd(), "scripts", "hash-password.mjs");
    const generated = execFileSync(process.execPath, [scriptPath], {
      input: "SuperStrongPassword#2026\n",
      encoding: "utf8",
    }).trim();

    expect(generated.startsWith("scrypt:16384:8:1:")).toBe(true);
    expect(generated).not.toContain("$");

    const parsed = parseScryptHash(generated);
    expect(verifyScryptPassword("SuperStrongPassword#2026", parsed)).toBe(true);
    expect(verifyScryptPassword("WrongPassword#2026", parsed)).toBe(false);

    // Reject short passwords in CLI script
    expect(() =>
      execFileSync(process.execPath, [scriptPath], {
        input: "short\n",
        encoding: "utf8",
        stdio: "pipe",
      })
    ).toThrow();

    // [Low-5] Reject scrypt parameters exceeding OpenSSL maxmem formula 128 * n * (r + p + 2)
    const salt = crypto.randomBytes(16).toString("base64url");
    const dummyDigest = crypto.randomBytes(64).toString("base64url");
    expect(() => parseScryptHash(`scrypt:131072:8:1:${salt}:${dummyDigest}`)).toThrow(
      SecurityConfigError
    );

    // Boundary scrypt parameter (n=65536, r=8, p=1 => 128*65536*11 <= 128MiB) must execute cleanly
    const boundarySalt = crypto.randomBytes(16);
    const boundaryDerived = crypto.scryptSync("BoundaryPassword#2026", boundarySalt, 64, {
      N: 65536,
      r: 8,
      p: 1,
      maxmem: 128 * 1024 * 1024,
    });
    const boundaryParsed = parseScryptHash(
      `scrypt:65536:8:1:${boundarySalt.toString("base64url")}:${boundaryDerived.toString("base64url")}`
    );
    expect(verifyScryptPassword("BoundaryPassword#2026", boundaryParsed)).toBe(true);
  });

  it("enforces sliding-window login rate limits across split IP & username buckets with bounded memory", () => {
    const t0 = 1_700_000_000_000;
    const ip = "203.0.113.42";
    const user = "admin";

    for (let i = 0; i < LOGIN_RATE_LIMIT_MAX_FAILURES; i++) {
      expect(checkLoginRateLimit(ip, user, t0 + i * 1000).allowed).toBe(true);
      recordFailedLoginAttempt(ip, user, t0 + i * 1000);
    }

    // 6th attempt must be blocked with positive retryAfterSeconds
    const blocked = checkLoginRateLimit(ip, user, t0 + 10_000);
    expect(blocked.allowed).toBe(false);
    if (!blocked.allowed) {
      expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    }

    // Different IP targeting same username is ALSO blocked (account dimension)
    expect(checkLoginRateLimit("198.51.100.99", user, t0 + 10_000).allowed).toBe(false);
    // Same IP targeting another username is ALSO blocked (IP dimension)
    expect(checkLoginRateLimit(ip, "other-user", t0 + 10_000).allowed).toBe(false);

    // [Medium-2] Flooding >10k distinct usernames must NOT evict the locked IP bucket
    for (let i = 0; i < LOGIN_RATE_LIMIT_MAX_ENTRIES + 50; i++) {
      recordFailedLoginAttempt(`198.51.100.${i % 250}`, `flood-user-${i}`, t0 + 20_000 + i);
    }
    const sizes = getLoginRateLimiterSizes();
    expect(sizes.ip).toBeLessThanOrEqual(LOGIN_RATE_LIMIT_MAX_ENTRIES);
    expect(sizes.user).toBeLessThanOrEqual(LOGIN_RATE_LIMIT_MAX_ENTRIES);
    expect(checkLoginRateLimit(ip, "fresh-user", t0 + 30_000).allowed).toBe(false);

    // Window expires after 15 minutes
    expect(
      checkLoginRateLimit(ip, user, t0 + LOGIN_RATE_LIMIT_WINDOW_MS + 5000).allowed
    ).toBe(true);

    // Successful login clears rate limit
    clearLoginRateLimit(ip, user);
    expect(checkLoginRateLimit(ip, user, t0 + 10_000).allowed).toBe(true);

    // [Medium-2] Prefer rightmost valid X-Forwarded-For over spoofed X-Real-IP; validate via net.isIP
    const spoofedReq = new NextRequest("http://mail.example.com/api/auth/login", {
      headers: {
        "x-real-ip": "198.51.100.1",
        "x-forwarded-for": "10.0.0.1, 203.0.113.77",
      },
    });
    expect(extractOnlineClientIp(spoofedReq, true)).toBe("203.0.113.77");

    const invalidXffFallbackReq = new NextRequest("http://mail.example.com/api/auth/login", {
      headers: {
        "x-real-ip": "203.0.113.88",
        "x-forwarded-for": "not-an-ip",
      },
    });
    expect(extractOnlineClientIp(invalidXffFallbackReq, true)).toBe("203.0.113.88");

    const totallyInvalidIpReq = new NextRequest("http://mail.example.com/api/auth/login", {
      headers: {
        "x-real-ip": "spoofed-host",
        "x-forwarded-for": "bad-ip",
      },
    });
    expect(extractOnlineClientIp(totallyInvalidIpReq, true)).toBe("direct");
  });

  it("strictly validates Host, Origin, Referer, X-Forwarded-Proto, loopback healthcheck, cross-site navigation, and bare-IP origins", () => {
    process.env.MAILDOCK_MODE = "online";
    process.env.MAILDOCK_TRUST_PROXY = "true";
    process.env.MAILDOCK_PUBLIC_ORIGIN = "https://mail.example.com";
    process.env.MAILDOCK_AUTH_USERNAME = "admin";
    process.env.MAILDOCK_AUTH_PASSWORD_HASH = hashPasswordScrypt("StrongMailPass#2026");

    const cfg = getRuntimeSecurityConfig() as OnlineRuntimeConfig;

    // Valid proxied POST
    const okReq = new NextRequest("http://maildock:3000/api/auth/login", {
      method: "POST",
      headers: {
        host: "mail.example.com",
        "x-forwarded-proto": "https",
        "x-forwarded-host": "mail.example.com",
        origin: "https://mail.example.com",
        "sec-fetch-site": "same-origin",
      },
    });
    expect(validateOnlineHostAndOrigin(okReq, cfg, { isApiRequest: true }).ok).toBe(true);

    // [Medium-3] Cross-site top-level GET page navigation with external Referer is allowed
    const crossSiteNavReq = new NextRequest("http://maildock:3000/login", {
      method: "GET",
      headers: {
        host: "mail.example.com",
        "x-forwarded-proto": "https",
        "sec-fetch-site": "cross-site",
        "sec-fetch-mode": "navigate",
        referer: "https://www.google.com/search?q=maildock",
      },
    });
    expect(validateOnlineHostAndOrigin(crossSiteNavReq, cfg, { isApiRequest: false }).ok).toBe(true);

    // External Referer on API GET or mutating POST remains blocked
    const apiExternalRefererReq = new NextRequest("http://maildock:3000/api/accounts", {
      method: "GET",
      headers: {
        host: "mail.example.com",
        "x-forwarded-proto": "https",
        referer: "https://evil.com/page",
      },
    });
    expect(validateOnlineHostAndOrigin(apiExternalRefererReq, cfg, { isApiRequest: true }).ok).toBe(
      false
    );

    // Reject Host / Origin / Referer bypass attempts
    const evilHosts = [
      "evil.com",
      "mail.example.com@evil.com",
      "mail.example.com.evil.com",
      "sub.mail.example.com",
      "mail.example.com:8443",
      "127.0.0.1:3000",
    ];
    for (const badHost of evilHosts) {
      const req = new NextRequest("http://maildock:3000/api/accounts", {
        headers: { host: badHost, "x-forwarded-proto": "https" },
      });
      expect(validateOnlineHostAndOrigin(req, cfg, { isApiRequest: true }).ok).toBe(false);
    }

    const evilOrigins = [
      "https://mail.example.com@evil.com",
      "http://mail.example.com",
      "https://evil.com",
      "https://mail.example.com.evil.com",
    ];
    for (const badOrigin of evilOrigins) {
      const req = new NextRequest("http://maildock:3000/api/auth/login", {
        method: "POST",
        headers: {
          host: "mail.example.com",
          "x-forwarded-proto": "https",
          origin: badOrigin,
        },
      });
      expect(validateOnlineHostAndOrigin(req, cfg, { isApiRequest: true }).ok).toBe(false);
    }

    // Reject http X-Forwarded-Proto and missing Origin/Referer on POST
    const httpProtoReq = new NextRequest("http://maildock:3000/api/accounts", {
      headers: { host: "mail.example.com", "x-forwarded-proto": "http" },
    });
    expect(validateOnlineHostAndOrigin(httpProtoReq, cfg, { isApiRequest: true }).ok).toBe(false);

    const noOriginPost = new NextRequest("http://maildock:3000/api/auth/login", {
      method: "POST",
      headers: { host: "mail.example.com", "x-forwarded-proto": "https" },
    });
    expect(validateOnlineHostAndOrigin(noOriginPost, cfg, { isApiRequest: true }).ok).toBe(false);

    // [High-1] Internal container healthcheck works with Next.js 16 injected loopback forwarding headers ONLY on /api/health
    const healthReqPlain = new NextRequest("http://127.0.0.1:3000/api/health", {
      headers: { host: "127.0.0.1:3000" },
    });
    expect(validateOnlineHostAndOrigin(healthReqPlain, cfg, { isHealthCheck: true }).ok).toBe(true);
    expect(validateOnlineHostAndOrigin(healthReqPlain, cfg, { isApiRequest: true }).ok).toBe(false);

    const healthReqNextInjected = new NextRequest("http://127.0.0.1:3000/api/health", {
      headers: {
        host: "127.0.0.1:3000",
        "x-forwarded-host": "127.0.0.1:3000",
        "x-forwarded-proto": "http",
        "x-forwarded-for": "::ffff:127.0.0.1",
      },
    });
    expect(validateOnlineHostAndOrigin(healthReqNextInjected, cfg, { isHealthCheck: true }).ok).toBe(
      true
    );
    expect(validateOnlineHostAndOrigin(healthReqNextInjected, cfg, { isApiRequest: true }).ok).toBe(
      false
    );

    // Container bridge NAT loopback probe (Docker -p 127.0.0.1:3001:3000) allowed ONLY when MAILDOCK_CONTAINER=1 on /api/health
    const dockerNatHealthReq = new NextRequest("http://127.0.0.1:3001/api/health", {
      headers: {
        host: "127.0.0.1:3001",
        "x-forwarded-host": "127.0.0.1:3001",
        "x-forwarded-proto": "http",
        "x-forwarded-for": "::ffff:172.17.0.1",
      },
    });
    delete process.env.MAILDOCK_CONTAINER;
    expect(validateOnlineHostAndOrigin(dockerNatHealthReq, cfg, { isHealthCheck: true }).ok).toBe(
      false
    );
    process.env.MAILDOCK_CONTAINER = "1";
    try {
      expect(validateOnlineHostAndOrigin(dockerNatHealthReq, cfg, { isHealthCheck: true }).ok).toBe(
        true
      );
      expect(validateOnlineHostAndOrigin(dockerNatHealthReq, cfg, { isApiRequest: true }).ok).toBe(
        false
      );
    } finally {
      delete process.env.MAILDOCK_CONTAINER;
    }

    // Reject forged headers on loopback /api/health
    const badHeaderSets: Array<Record<string, string>> = [
      { host: "127.0.0.1:3000", "x-forwarded-for": "8.8.8.8", "x-forwarded-proto": "http" },
      {
        host: "127.0.0.1:3000",
        "x-forwarded-for": "127.0.0.1, 10.0.0.1",
        "x-forwarded-proto": "http",
      },
      { host: "127.0.0.1:3000", "x-real-ip": "1.2.3.4", "x-forwarded-proto": "http" },
      { host: "127.0.0.1:3000", "x-forwarded-host": "evil.com", "x-forwarded-proto": "http" },
      { host: "127.0.0.1:3000", "x-forwarded-proto": "https" },
    ];
    for (const badHeaders of badHeaderSets) {
      const forgedHealthReq = new NextRequest("http://127.0.0.1:3000/api/health", {
        headers: badHeaders,
      });
      expect(validateOnlineHostAndOrigin(forgedHealthReq, cfg, { isHealthCheck: true }).ok).toBe(
        false
      );
    }

    // Bare-IP MAILDOCK_PUBLIC_ORIGIN support (https://<IP> and https://<IP>:<port>)
    process.env.MAILDOCK_PUBLIC_ORIGIN = "https://203.0.113.10:8443";
    const ipCfg = getRuntimeSecurityConfig() as OnlineRuntimeConfig;
    expect(ipCfg.publicOrigin.origin).toBe("https://203.0.113.10:8443");
    const ipOkReq = new NextRequest("http://maildock:3000/api/auth/login", {
      method: "POST",
      headers: {
        host: "203.0.113.10:8443",
        "x-forwarded-proto": "https",
        "x-forwarded-host": "203.0.113.10:8443",
        origin: "https://203.0.113.10:8443",
      },
    });
    expect(validateOnlineHostAndOrigin(ipOkReq, ipCfg, { isApiRequest: true }).ok).toBe(true);
    const ipWrongPortReq = new NextRequest("http://maildock:3000/api/accounts", {
      headers: { host: "203.0.113.10", "x-forwarded-proto": "https" },
    });
    expect(validateOnlineHostAndOrigin(ipWrongPortReq, ipCfg, { isApiRequest: true }).ok).toBe(false);
  });

  it("redacts scrypt hashes, session secrets, and session cookies in logs", () => {
    const sampleHash = hashPasswordScrypt("StrongMailPass#2026");
    expect(redactString(`Failed with hash=${sampleHash}`)).not.toContain(sampleHash);
    const redacted = redactValue({
      passwordHash: sampleHash,
      sessionSecret: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      cookie: "maildock_session=secret-token-value",
    }) as Record<string, unknown>;
    expect(redacted.passwordHash).toBe("[REDACTED]");
    expect(redacted.sessionSecret).toBe("[REDACTED]");
    expect(redacted.cookie).toBe("[REDACTED]");
  });
});
