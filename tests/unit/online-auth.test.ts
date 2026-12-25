import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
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
  getLoginRateLimiterSize,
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

  it("validates MAILDOCK_SESSION_SECRET length/entropy or auto-generates 0600 session.key in isolated keyDir", () => {
    process.env.MAILDOCK_MODE = "online";
    process.env.MAILDOCK_PUBLIC_ORIGIN = "https://mail.example.com";
    process.env.MAILDOCK_AUTH_USERNAME = "admin";
    process.env.MAILDOCK_AUTH_PASSWORD_HASH = hashPasswordScrypt("StrongMailPass#2026");

    // Reject weak or short session secrets (including 16-byte hex)
    for (const badSecret of [
      "too-short",
      "0123456789abcdef0123456789abcdef", // 32 hex chars = only 16 bytes
      "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    ]) {
      process.env.MAILDOCK_SESSION_SECRET = badSecret;
      expect(() => getRuntimeSecurityConfig()).toThrow(SecurityConfigError);
    }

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
  });

  it("enforces sliding-window login rate limits across IP and username dimensions with bounded memory", () => {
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

    // Window expires after 15 minutes
    expect(
      checkLoginRateLimit(ip, user, t0 + LOGIN_RATE_LIMIT_WINDOW_MS + 5000).allowed
    ).toBe(true);

    // Successful login clears rate limit
    clearLoginRateLimit(ip, user);
    expect(checkLoginRateLimit(ip, user, t0 + 10_000).allowed).toBe(true);

    // Memory exhaustion DoS protection caps tracked entries
    for (let i = 0; i < LOGIN_RATE_LIMIT_MAX_ENTRIES + 50; i++) {
      recordFailedLoginAttempt(`198.51.100.${i % 250}`, `u-${i}`, t0 + i);
    }
    expect(getLoginRateLimiterSize()).toBeLessThanOrEqual(LOGIN_RATE_LIMIT_MAX_ENTRIES);

    // Rightmost X-Forwarded-For hop prevents leftmost IP spoofing bypass
    const spoofedReq = new NextRequest("http://mail.example.com/api/auth/login", {
      headers: {
        "x-forwarded-for": "10.0.0.1, 203.0.113.77",
      },
    });
    expect(extractOnlineClientIp(spoofedReq, true)).toBe("203.0.113.77");
  });

  it("strictly validates Host, Origin, Referer, X-Forwarded-Proto, and blocks @evil.com bypasses in online mode", () => {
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

    // Internal Docker HEALTHCHECK works ONLY on /api/health without forwarded/origin headers
    const healthReq = new NextRequest("http://127.0.0.1:3000/api/health", {
      headers: { host: "127.0.0.1:3000" },
    });
    expect(validateOnlineHostAndOrigin(healthReq, cfg, { isHealthCheck: true }).ok).toBe(true);
    expect(validateOnlineHostAndOrigin(healthReq, cfg, { isApiRequest: true }).ok).toBe(false);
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
