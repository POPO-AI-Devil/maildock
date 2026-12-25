import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET as getAccountsRoute, POST as postAccountsRoute } from "@/app/api/accounts/route";
import { POST as loginRoute } from "@/app/api/auth/login/route";
import { POST as logoutRoute } from "@/app/api/auth/logout/route";
import { GET as sessionRoute } from "@/app/api/auth/session/route";
import { GET as getCsrfRoute } from "@/app/api/csrf/route";
import { GET as getHealthRoute } from "@/app/api/health/route";
import { GET as getMessageBodyRoute } from "@/app/api/messages/[id]/body/route";
import { GET as getMessagesRoute } from "@/app/api/messages/route";
import { GET as getPresetsRoute } from "@/app/api/presets/route";
import { getDbContext } from "@/db";
import { accounts, messages, sessions } from "@/db/schema";
import {
  SESSION_ABSOLUTE_TTL_MS,
  SESSION_COOKIE_NAME,
  SESSION_IDLE_TTL_MS,
} from "@/lib/security/auth";
import { encryptSecret } from "@/lib/security/crypto";
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME } from "@/lib/security/http-guard";
import { hashPasswordScrypt } from "@/lib/security/password";
import { config as proxyConfig, proxy } from "@/proxy";
import { createIsolatedTestEnv, type IsolatedTestEnv } from "../helpers/test-env";

const PUBLIC_ORIGIN = "https://mail.example.com";
const TEST_USERNAME = "owner@example.com";
const TEST_PASSWORD = "OnlineStrongPassword#2026";

function makeOnlineRequest(
  pathname: string,
  init: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  } = {}
): NextRequest {
  return new NextRequest(`${PUBLIC_ORIGIN}${pathname}`, {
    method: init.method ?? "GET",
    headers: {
      host: "mail.example.com",
      "x-forwarded-proto": "https",
      "x-forwarded-for": "203.0.113.10",
      ...init.headers,
    },
    body: init.body,
  });
}

describe("Online Mode Auth Gate, Session Store, Rate Limiting & Sandboxed Body Integration", () => {
  let env: IsolatedTestEnv;

  beforeEach(() => {
    env = createIsolatedTestEnv("maildock-online-integ-");
    process.env.MAILDOCK_MODE = "online";
    process.env.MAILDOCK_TRUST_PROXY = "true";
    process.env.MAILDOCK_PUBLIC_ORIGIN = PUBLIC_ORIGIN;
    process.env.MAILDOCK_AUTH_USERNAME = TEST_USERNAME;
    process.env.MAILDOCK_AUTH_PASSWORD_HASH = hashPasswordScrypt(TEST_PASSWORD);
  });

  afterEach(() => {
    env.cleanup();
  });

  it("fails closed across proxy and API routes when online configuration is incomplete", async () => {
    delete process.env.MAILDOCK_AUTH_PASSWORD_HASH;

    const proxyRes = proxy(makeOnlineRequest("/"));
    expect(proxyRes.status).toBe(503);

    const accRes = await getAccountsRoute(makeOnlineRequest("/api/accounts"));
    expect(accRes.status).toBe(503);

    const healthRes = await getHealthRoute(makeOnlineRequest("/api/health"));
    expect(healthRes.status).toBe(503);
  });

  it("enforces full auth gate, brute-force 429 limit, Secure cookie attributes, hashed SQLite sessions, sandboxed iframe body, and immediate logout revocation", async () => {
    // 1. Public allowlist works while unauthenticated
    const healthRes = await getHealthRoute(makeOnlineRequest("/api/health"));
    expect(healthRes.status).toBe(200);

    const sessBefore = await sessionRoute(makeOnlineRequest("/api/auth/session"));
    expect(sessBefore.status).toBe(200);
    expect(await sessBefore.json()).toEqual({
      mode: "online",
      authenticated: false,
      username: null,
    });

    // Proxy redirects / -> https://mail.example.com/login and serves /login
    const rootProxy = proxy(makeOnlineRequest("/"));
    expect(rootProxy.status).toBe(307);
    expect(rootProxy.headers.get("location")).toBe(`${PUBLIC_ORIGIN}/login`);

    const loginPageProxy = proxy(makeOnlineRequest("/login"));
    expect(loginPageProxy.status).toBe(200);

    // 2. All protected routes return 401 when unauthenticated
    expect((await getAccountsRoute(makeOnlineRequest("/api/accounts"))).status).toBe(401);
    expect((await getMessagesRoute(makeOnlineRequest("/api/messages"))).status).toBe(401);
    expect((await getPresetsRoute(makeOnlineRequest("/api/presets"))).status).toBe(401);
    expect(
      (
        await getMessageBodyRoute(makeOnlineRequest("/api/messages/msg-1/body"), {
          params: Promise.resolve({ id: "msg-1" }),
        })
      ).status
    ).toBe(401);
    expect(
      (
        await postAccountsRoute(
          makeOnlineRequest("/api/accounts", {
            method: "POST",
            headers: { origin: PUBLIC_ORIGIN, "content-type": "application/json" },
            body: JSON.stringify({}),
          })
        )
      ).status
    ).toBe(401);
    expect(proxy(makeOnlineRequest("/api/accounts")).status).toBe(401);

    // Evil Host / @evil.com blocked with 403
    expect(
      proxy(
        new NextRequest("http://maildock:3000/api/accounts", {
          headers: { host: "mail.example.com@evil.com", "x-forwarded-proto": "https" },
        })
      ).status
    ).toBe(403);

    // 3. Obtain CSRF token & verify Secure + HttpOnly attributes
    const csrfRes = await getCsrfRoute(makeOnlineRequest("/api/csrf"));
    expect(csrfRes.status).toBe(200);
    const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
    const csrfSetCookie = csrfRes.headers.get("set-cookie") ?? "";
    expect(csrfSetCookie.toLowerCase()).toContain("secure");
    expect(csrfSetCookie.toLowerCase()).toContain("httponly");
    const csrfNonce = csrfSetCookie.match(new RegExp(`${CSRF_COOKIE_NAME}=([^;]+)`))?.[1] ?? "";
    expect(csrfNonce.length).toBeGreaterThan(0);

    // Login without CSRF fails with 403
    const noCsrfLogin = await loginRoute(
      makeOnlineRequest("/api/auth/login", {
        method: "POST",
        headers: { origin: PUBLIC_ORIGIN, "content-type": "application/json" },
        body: JSON.stringify({ username: TEST_USERNAME, password: TEST_PASSWORD }),
      })
    );
    expect(noCsrfLogin.status).toBe(403);

    // 4. Brute-force protection: 5 failures -> 401, 6th -> 429 + Retry-After
    for (let i = 0; i < 5; i++) {
      const badRes = await loginRoute(
        makeOnlineRequest("/api/auth/login", {
          method: "POST",
          headers: {
            origin: PUBLIC_ORIGIN,
            "content-type": "application/json",
            "x-forwarded-for": "198.51.100.77",
            cookie: `${CSRF_COOKIE_NAME}=${csrfNonce}`,
            [CSRF_HEADER_NAME]: csrfToken,
          },
          body: JSON.stringify({ username: TEST_USERNAME, password: "wrong-password-attempt" }),
        })
      );
      expect(badRes.status).toBe(401);
    }

    const rateLimitedRes = await loginRoute(
      makeOnlineRequest("/api/auth/login", {
        method: "POST",
        headers: {
          origin: PUBLIC_ORIGIN,
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.77",
          cookie: `${CSRF_COOKIE_NAME}=${csrfNonce}`,
          [CSRF_HEADER_NAME]: csrfToken,
        },
        body: JSON.stringify({ username: TEST_USERNAME, password: TEST_PASSWORD }),
      })
    );
    expect(rateLimitedRes.status).toBe(429);
    expect(Number(rateLimitedRes.headers.get("retry-after"))).toBeGreaterThan(0);

    // Simulate clean user login from a fresh env/rate-limit window (or new username/reset)
    //Wait: username dimension was also locked for TEST_USERNAME; reset via another valid test or clear
    const { clearLoginRateLimit } = await import("@/lib/security/rate-limit");
    clearLoginRateLimit("198.51.100.77", TEST_USERNAME);

    // 5. Valid login succeeds and sets HttpOnly; SameSite=Lax; Secure; Path=/ cookie
    const loginRes = await loginRoute(
      makeOnlineRequest("/api/auth/login", {
        method: "POST",
        headers: {
          origin: PUBLIC_ORIGIN,
          "content-type": "application/json",
          "x-forwarded-for": "203.0.113.55",
          cookie: `${CSRF_COOKIE_NAME}=${csrfNonce}`,
          [CSRF_HEADER_NAME]: csrfToken,
        },
        body: JSON.stringify({ username: TEST_USERNAME, password: TEST_PASSWORD }),
      })
    );
    expect(loginRes.status).toBe(200);
    const loginSetCookie = loginRes.headers.get("set-cookie") ?? "";
    expect(loginSetCookie.toLowerCase()).toContain("httponly");
    expect(loginSetCookie.toLowerCase()).toContain("samesite=lax");
    expect(loginSetCookie.toLowerCase()).toContain("secure");
    expect(loginSetCookie.toLowerCase()).toContain("path=/");

    const sessionToken = loginSetCookie.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`))?.[1] ?? "";
    expect(sessionToken.length).toBeGreaterThanOrEqual(32);

    // Verify SQLite stores ONLY SHA-256 hash, NEVER plaintext sessionToken
    const ctx = getDbContext();
    const sessionRows = ctx.db.select().from(sessions).all();
    expect(sessionRows).toHaveLength(1);
    const sessionRow = sessionRows[0]!;
    expect(sessionRow.tokenHash).not.toBe(sessionToken);
    expect(sessionRow.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(sessionRows)).not.toContain(sessionToken);

    const authCookieHeader = `${CSRF_COOKIE_NAME}=${csrfNonce}; ${SESSION_COOKIE_NAME}=${sessionToken}`;

    // 6. Authenticated session works across proxy, business APIs, and sandboxed iframe body route
    expect(
      proxy(makeOnlineRequest("/", { headers: { cookie: authCookieHeader } })).status
    ).toBe(200);
    const loginRedirect = proxy(
      makeOnlineRequest("/login", { headers: { cookie: authCookieHeader } })
    );
    expect(loginRedirect.status).toBe(307);
    expect(loginRedirect.headers.get("location")).toBe(`${PUBLIC_ORIGIN}/`);

    const sessAfter = await sessionRoute(
      makeOnlineRequest("/api/auth/session", { headers: { cookie: authCookieHeader } })
    );
    expect(await sessAfter.json()).toEqual({
      mode: "online",
      authenticated: true,
      username: TEST_USERNAME,
    });

    const authAccountsRes = await getAccountsRoute(
      makeOnlineRequest("/api/accounts", { headers: { cookie: authCookieHeader } })
    );
    expect(authAccountsRes.status).toBe(200);

    // Insert a sample account & email message to verify /api/messages/[id]/body in online mode
    const accId = crypto.randomUUID();
    const msgId = crypto.randomUUID();
    const now = Date.now();
    ctx.db
      .insert(accounts)
      .values({
        id: accId,
        email: "user@163.com",
        displayName: "163测试",
        provider: "163",
        imapHost: "imap.163.com",
        imapPort: 993,
        imapSecurity: "tls",
        smtpHost: "smtp.163.com",
        smtpPort: 465,
        smtpSecurity: "tls",
        username: "user@163.com",
        encryptedSecret: encryptSecret("auth-code-123", `account:${accId}:secret`),
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.db
      .insert(messages)
      .values({
        id: msgId,
        accountId: accId,
        folderRole: "inbox",
        remoteFolder: "INBOX",
        imapUid: 1,
        subject: "在线模式沙箱正文测试",
        fromName: "Sender",
        fromAddress: "sender@example.com",
        textBody: "安全正文内容",
        rawHtmlBody: `<p>安全正文内容</p><script>alert('xss')</script><img src="https://tracker.evil/px.png" />`,
        dateMs: now,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // Same-origin iframe GET request carries SameSite=Lax cookie & Sec-Fetch-Site: same-origin
    const bodyRes = await getMessageBodyRoute(
      makeOnlineRequest(`/api/messages/${msgId}/body?allowRemote=0`, {
        headers: {
          cookie: authCookieHeader,
          "sec-fetch-site": "same-origin",
          "sec-fetch-dest": "iframe",
        },
      }),
      { params: Promise.resolve({ id: msgId }) }
    );
    expect(bodyRes.status).toBe(200);
    expect(bodyRes.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    const bodyCsp = bodyRes.headers.get("content-security-policy") ?? "";
    expect(bodyCsp).toContain("sandbox allow-popups allow-popups-to-escape-sandbox");
    expect(bodyCsp).toContain("script-src 'none'");
    expect(bodyCsp).not.toContain("allow-same-origin");
    expect(bodyCsp).not.toContain("allow-scripts");
    const bodyHtml = await bodyRes.text();
    expect(bodyHtml).toContain("安全正文内容");
    expect(bodyHtml).not.toContain("<script");

    // Verify MessageReaderPane iframe sandbox does not contain allow-same-origin or allow-scripts
    const readerSource = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/MessageReaderPane.tsx"),
      "utf8"
    );
    expect(readerSource).toContain('sandbox="allow-popups allow-popups-to-escape-sandbox"');
    expect(readerSource).not.toContain("allow-same-origin");
    expect(readerSource).not.toContain("allow-scripts");

    // 7. Verify idle expiration (24h) and absolute expiration (7d)
    ctx.db
      .update(sessions)
      .set({ lastSeenAt: Date.now() - SESSION_IDLE_TTL_MS - 5000 })
      .where(eq(sessions.id, sessionRow.id))
      .run();
    expect(
      (
        await getAccountsRoute(
          makeOnlineRequest("/api/accounts", { headers: { cookie: authCookieHeader } })
        )
      ).status
    ).toBe(401);

    // Restore lastSeenAt, test 7-day absolute expiration
    ctx.db
      .update(sessions)
      .set({
        lastSeenAt: Date.now(),
        expiresAt: Date.now() - 1000,
      })
      .where(eq(sessions.id, sessionRow.id))
      .run();
    expect(
      (
        await getAccountsRoute(
          makeOnlineRequest("/api/accounts", { headers: { cookie: authCookieHeader } })
        )
      ).status
    ).toBe(401);

    // Restore valid expiry, then test logout immediate revocation & cookie replay rejection
    ctx.db
      .update(sessions)
      .set({
        lastSeenAt: Date.now(),
        expiresAt: Date.now() + SESSION_ABSOLUTE_TTL_MS,
      })
      .where(eq(sessions.id, sessionRow.id))
      .run();
    expect(
      (
        await getAccountsRoute(
          makeOnlineRequest("/api/accounts", { headers: { cookie: authCookieHeader } })
        )
      ).status
    ).toBe(200);

    const logoutRes = await logoutRoute(
      makeOnlineRequest("/api/auth/logout", {
        method: "POST",
        headers: {
          origin: PUBLIC_ORIGIN,
          cookie: authCookieHeader,
          [CSRF_HEADER_NAME]: csrfToken,
        },
      })
    );
    expect(logoutRes.status).toBe(200);
    const logoutCookie = logoutRes.headers.get("set-cookie") ?? "";
    expect(logoutCookie.toLowerCase()).toContain("max-age=0");

    // Replaying the original session cookie must now return 401
    expect(
      (
        await getAccountsRoute(
          makeOnlineRequest("/api/accounts", { headers: { cookie: authCookieHeader } })
        )
      ).status
    ).toBe(401);
    expect(
      (
        await getMessageBodyRoute(
          makeOnlineRequest(`/api/messages/${msgId}/body?allowRemote=0`, {
            headers: { cookie: authCookieHeader },
          }),
          { params: Promise.resolve({ id: msgId }) }
        )
      ).status
    ).toBe(401);
  });

  it("supports cross-site top-level navigation, enforces CSRF no-store and 16KiB login body cap, and works with bare public IP origin", async () => {
    // [Medium-3] External Referer on cross-site top-level GET navigation reaches /login cleanly
    const navToRoot = proxy(
      makeOnlineRequest("/", {
        headers: {
          "sec-fetch-site": "cross-site",
          "sec-fetch-mode": "navigate",
          referer: "https://external.example.org/bookmark",
        },
      })
    );
    expect(navToRoot.status).toBe(307);
    expect(navToRoot.headers.get("location")).toBe(`${PUBLIC_ORIGIN}/login`);

    const navToLogin = proxy(
      makeOnlineRequest("/login", {
        headers: {
          "sec-fetch-site": "cross-site",
          "sec-fetch-mode": "navigate",
          referer: "https://external.example.org/bookmark",
        },
      })
    );
    expect(navToLogin.status).toBe(200);

    // [Low-6] /api/csrf returns Cache-Control: no-store
    const csrfRes = await getCsrfRoute(makeOnlineRequest("/api/csrf"));
    expect(csrfRes.status).toBe(200);
    expect(csrfRes.headers.get("cache-control")).toBe("no-store");
    const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
    const csrfNonce =
      (csrfRes.headers.get("set-cookie") ?? "").match(new RegExp(`${CSRF_COOKIE_NAME}=([^;]+)`))?.[1] ?? "";

    // [Low-6] Oversized login JSON payload (> 16 KiB) rejected with 413
    const hugeRes = await loginRoute(
      makeOnlineRequest("/api/auth/login", {
        method: "POST",
        headers: {
          origin: PUBLIC_ORIGIN,
          "content-type": "application/json",
          cookie: `${CSRF_COOKIE_NAME}=${csrfNonce}`,
          [CSRF_HEADER_NAME]: csrfToken,
        },
        body: JSON.stringify({ username: TEST_USERNAME, password: "p".repeat(20 * 1024) }),
      })
    );
    expect(hugeRes.status).toBe(413);

    // Bare public IP deployment (https://203.0.113.10)
    const ipOrigin = "https://203.0.113.10";
    process.env.MAILDOCK_PUBLIC_ORIGIN = ipOrigin;

    const ipProxyHealth = proxy(
      new NextRequest("http://127.0.0.1:3000/api/health", {
        headers: {
          host: "127.0.0.1:3000",
          "x-forwarded-host": "127.0.0.1:3000",
          "x-forwarded-proto": "http",
          "x-forwarded-for": "::ffff:127.0.0.1",
        },
      })
    );
    expect(ipProxyHealth.status).toBe(200);

    const ipCsrfRes = await getCsrfRoute(
      new NextRequest(`${ipOrigin}/api/csrf`, {
        headers: { host: "203.0.113.10", "x-forwarded-proto": "https" },
      })
    );
    expect(ipCsrfRes.status).toBe(200);
    const ipCsrfData = (await ipCsrfRes.json()) as { csrfToken: string };
    const ipCsrfNonce =
      (ipCsrfRes.headers.get("set-cookie") ?? "").match(new RegExp(`${CSRF_COOKIE_NAME}=([^;]+)`))?.[1] ?? "";

    const ipLoginRes = await loginRoute(
      new NextRequest(`${ipOrigin}/api/auth/login`, {
        method: "POST",
        headers: {
          host: "203.0.113.10",
          "x-forwarded-proto": "https",
          origin: ipOrigin,
          "content-type": "application/json",
          cookie: `${CSRF_COOKIE_NAME}=${ipCsrfNonce}`,
          [CSRF_HEADER_NAME]: ipCsrfData.csrfToken,
        },
        body: JSON.stringify({ username: TEST_USERNAME, password: TEST_PASSWORD }),
      })
    );
    expect(ipLoginRes.status).toBe(200);
    const ipSessionToken =
      (ipLoginRes.headers.get("set-cookie") ?? "").match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`))?.[1] ??
      "";
    expect(ipSessionToken.length).toBeGreaterThanOrEqual(32);

    const ipAccountsRes = await getAccountsRoute(
      new NextRequest(`${ipOrigin}/api/accounts`, {
        headers: {
          host: "203.0.113.10",
          "x-forwarded-proto": "https",
          cookie: `${SESSION_COOKIE_NAME}=${ipSessionToken}`,
        },
      })
    );
    expect(ipAccountsRes.status).toBe(200);

    // Wrong IP host rejected with 403
    expect(
      proxy(
        new NextRequest("http://maildock:3000/api/accounts", {
          headers: { host: "198.51.100.2", "x-forwarded-proto": "https" },
        })
      ).status
    ).toBe(403);
  });

  it("enforces Fail-Closed, Host guard, and exact method/path matching for static PWA shell paths without prefix/regex bypass", () => {
    const matcherPattern = proxyConfig.matcher[0];
    expect(matcherPattern).toBe("/((?!_next/static|_next/image).*)");
    const matcherRegex = new RegExp(`^${matcherPattern}$`);

    // Ensure static shell paths and lookalike variants are ALL routed through proxy() instead of excluded by matcher
    const guardedPaths = [
      "/icon.svg",
      "/favicon.ico",
      "/manifest.webmanifest",
      "/sw.js",
      "/icon.svg/",
      "/icon.svg/foo",
      "/icon.svgbar",
      "/iconXsvg",
      "/manifest.webmanifestX",
      "/manifest.webmanifest/",
      "/manifest.webmanifest/foo",
      "/sw.jsX",
      "/sw.js/",
      "/sw.js/foo",
      "/swXjs",
      "/api/icon.svg",
      "/api/v1/icon.svg",
      "/api/manifest.webmanifest",
      "/api/sw.js",
    ];
    for (const p of guardedPaths) {
      expect(matcherRegex.test(p)).toBe(true);
    }

    // Exact GET and HEAD for static shell paths pass Host check without login
    for (const assetPath of ["/icon.svg", "/favicon.ico", "/manifest.webmanifest", "/sw.js"]) {
      expect(proxy(makeOnlineRequest(assetPath, { method: "GET" })).status).toBe(200);
      expect(proxy(makeOnlineRequest(assetPath, { method: "HEAD" })).status).toBe(200);

      // Mutating methods on public shell paths remain protected by auth gate
      const postRes = proxy(
        makeOnlineRequest(assetPath, {
          method: "POST",
          headers: { origin: PUBLIC_ORIGIN },
        })
      );
      expect(postRes.status).toBe(307);
      expect(postRes.headers.get("location")).toBe(`${PUBLIC_ORIGIN}/login`);

      // Forged Host header on public shell paths must be rejected with 403
      const forgedHostRes = proxy(
        makeOnlineRequest(assetPath, {
          method: "GET",
          headers: { host: "evil.attacker.com" },
        })
      );
      expect(forgedHostRes.status).toBe(403);
    }

    // Lookalike / trailing-slash / subpath variants must NOT bypass online auth gate
    for (const variantPath of [
      "/icon.svg/",
      "/icon.svg/foo",
      "/icon.svgbar",
      "/iconXsvg",
      "/manifest.webmanifestX",
      "/manifest.webmanifest/",
      "/manifest.webmanifest/foo",
      "/sw.jsX",
      "/sw.js/",
      "/sw.js/foo",
      "/swXjs",
    ]) {
      const validHostRes = proxy(makeOnlineRequest(variantPath, { method: "GET" }));
      expect(validHostRes.status).toBe(307);
      expect(validHostRes.headers.get("location")).toBe(`${PUBLIC_ORIGIN}/login`);

      const forgedHostRes = proxy(
        makeOnlineRequest(variantPath, {
          method: "GET",
          headers: { host: "evil.attacker.com" },
        })
      );
      expect(forgedHostRes.status).toBe(403);
    }

    // API paths ending in static shell names must return 401 when unauthenticated and 403 on forged Host
    for (const apiAssetPath of [
      "/api/icon.svg",
      "/api/v1/icon.svg",
      "/api/manifest.webmanifest",
      "/api/sw.js",
    ]) {
      expect(proxy(makeOnlineRequest(apiAssetPath, { method: "GET" })).status).toBe(401);
      expect(
        proxy(
          makeOnlineRequest(apiAssetPath, {
            method: "GET",
            headers: { host: "evil.attacker.com" },
          })
        ).status
      ).toBe(403);
    }

    // Fail-Closed: incomplete online config must return 503 even for static shell paths and lookalikes
    delete process.env.MAILDOCK_AUTH_PASSWORD_HASH;
    for (const p of guardedPaths) {
      expect(proxy(makeOnlineRequest(p, { method: "GET" })).status).toBe(503);
    }
  });
});
