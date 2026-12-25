import crypto from "node:crypto";
import fs from "node:fs";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getAccountsRoute } from "@/app/api/accounts/route";
import { POST as loginRoute } from "@/app/api/auth/login/route";
import { POST as logoutRoute } from "@/app/api/auth/logout/route";
import { POST as passwordRoute } from "@/app/api/auth/password/route";
import { DELETE as deleteSessionRoute } from "@/app/api/auth/sessions/[id]/route";
import { GET as getSessionsRoute } from "@/app/api/auth/sessions/route";
import { POST as totpDisableRoute } from "@/app/api/auth/totp/disable/route";
import { POST as totpSetupRoute } from "@/app/api/auth/totp/setup/route";
import { POST as totpVerifyRoute } from "@/app/api/auth/totp/verify/route";
import { GET as getCsrfRoute } from "@/app/api/csrf/route";
import { GET as oauthCallbackRoute } from "@/app/api/oauth/[provider]/callback/route";
import { GET as oauthStartRoute } from "@/app/api/oauth/[provider]/start/route";
import { GET as oauthStatusRoute } from "@/app/api/oauth/status/route";
import { getDbContext } from "@/db";
import { accounts, authAuditLogs, sessions } from "@/db/schema";
import { SESSION_COOKIE_NAME } from "@/lib/security/auth";
import { getAuthOverrideFilePath, readAuthOverride } from "@/lib/security/auth-override";
import { encryptSecret } from "@/lib/security/crypto";
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME } from "@/lib/security/http-guard";
import {
  OAUTH_TX_COOKIE_NAME,
  decryptAccountOAuthTokens,
  getValidOAuthAccessToken,
} from "@/lib/security/oauth";
import { hashPasswordScrypt } from "@/lib/security/password";
import { clearLoginRateLimit } from "@/lib/security/rate-limit";
import { generateTotpCode } from "@/lib/security/totp";
import { createIsolatedTestEnv, type IsolatedTestEnv } from "../helpers/test-env";

const PUBLIC_ORIGIN = "https://mail.example.com";
const TEST_USER = "owner@example.com";
const INITIAL_PW = "InitialStrongPass#2026";
const NEW_PW = "UpdatedStrongPass#2026!";

function makeOnlineReq(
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

async function obtainCsrf() {
  const res = await getCsrfRoute(makeOnlineReq("/api/csrf"));
  const { csrfToken } = (await res.json()) as { csrfToken: string };
  const cookie = res.headers.get("set-cookie") ?? "";
  const csrfNonce = cookie.match(new RegExp(`${CSRF_COOKIE_NAME}=([^;]+)`))?.[1] ?? "";
  return { csrfToken, csrfNonce };
}

function extractCookie(res: Response, name: string): string {
  const raw = res.headers.get("set-cookie") ?? "";
  const re = new RegExp(`${name}=([^;]+)`);
  return raw.match(re)?.[1] ?? "";
}

async function loginWithPassword(
  password: string,
  csrf: { csrfToken: string; csrfNonce: string },
  extraHeaders: Record<string, string> = {}
) {
  return loginRoute(
    makeOnlineReq("/api/auth/login", {
      method: "POST",
      headers: {
        origin: PUBLIC_ORIGIN,
        "content-type": "application/json",
        cookie: `${CSRF_COOKIE_NAME}=${csrf.csrfNonce}`,
        [CSRF_HEADER_NAME]: csrf.csrfToken,
        ...extraHeaders,
      },
      body: JSON.stringify({ username: TEST_USER, password }),
    })
  );
}

describe("Security Center (Web Password Override, TOTP 2FA, Sessions/Audit) & OAuth2 Integration", () => {
  let env: IsolatedTestEnv;

  beforeEach(() => {
    env = createIsolatedTestEnv("maildock-sec-center-");
    process.env.MAILDOCK_MODE = "online";
    process.env.MAILDOCK_TRUST_PROXY = "true";
    process.env.MAILDOCK_PUBLIC_ORIGIN = PUBLIC_ORIGIN;
    process.env.MAILDOCK_AUTH_USERNAME = TEST_USER;
    process.env.MAILDOCK_AUTH_PASSWORD_HASH = hashPasswordScrypt(INITIAL_PW);
    delete process.env.MAILDOCK_GOOGLE_CLIENT_ID;
    delete process.env.MAILDOCK_GOOGLE_CLIENT_SECRET;
    delete process.env.MAILDOCK_MICROSOFT_CLIENT_ID;
    delete process.env.MAILDOCK_MICROSOFT_CLIENT_SECRET;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.MAILDOCK_GOOGLE_CLIENT_ID;
    delete process.env.MAILDOCK_GOOGLE_CLIENT_SECRET;
    delete process.env.MAILDOCK_MICROSOFT_CLIENT_ID;
    delete process.env.MAILDOCK_MICROSOFT_CLIENT_SECRET;
    env.cleanup();
  });

  it("changes login password into isolated 0600 auth-override.enc, overrides env password, and revokes all other sessions", async () => {
    const csrf = await obtainCsrf();

    // Unauthenticated & missing CSRF checks
    expect(
      (
        await passwordRoute(
          makeOnlineReq("/api/auth/password", {
            method: "POST",
            headers: { origin: PUBLIC_ORIGIN, "content-type": "application/json" },
            body: JSON.stringify({ currentPassword: INITIAL_PW, newPassword: NEW_PW }),
          })
        )
      ).status
    ).toBe(401);

    // Log in two devices: Device A and Device B
    const loginA = await loginWithPassword(INITIAL_PW, csrf, {
      "x-forwarded-for": "203.0.113.11",
      "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X) Chrome/131.0",
    });
    expect(loginA.status).toBe(200);
    const tokenA = extractCookie(loginA, SESSION_COOKIE_NAME);

    const loginB = await loginWithPassword(INITIAL_PW, csrf, {
      "x-forwarded-for": "198.51.100.22",
      "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1",
    });
    expect(loginB.status).toBe(200);
    const tokenB = extractCookie(loginB, SESSION_COOKIE_NAME);

    const cookieA = `${CSRF_COOKIE_NAME}=${csrf.csrfNonce}; ${SESSION_COOKIE_NAME}=${tokenA}`;
    const cookieB = `${CSRF_COOKIE_NAME}=${csrf.csrfNonce}; ${SESSION_COOKIE_NAME}=${tokenB}`;

    // Wrong current password rejected without changing password or revoking sessions
    const wrongCurRes = await passwordRoute(
      makeOnlineReq("/api/auth/password", {
        method: "POST",
        headers: {
          origin: PUBLIC_ORIGIN,
          "content-type": "application/json",
          cookie: cookieA,
          [CSRF_HEADER_NAME]: csrf.csrfToken,
        },
        body: JSON.stringify({ currentPassword: "WrongCurrentPassword#1", newPassword: NEW_PW }),
      })
    );
    expect(wrongCurRes.status).toBe(400);

    // Short (< 12 chars) new password rejected
    const weakRes = await passwordRoute(
      makeOnlineReq("/api/auth/password", {
        method: "POST",
        headers: {
          origin: PUBLIC_ORIGIN,
          "content-type": "application/json",
          cookie: cookieA,
          [CSRF_HEADER_NAME]: csrf.csrfToken,
        },
        body: JSON.stringify({ currentPassword: INITIAL_PW, newPassword: "short123" }),
      })
    );
    expect(weakRes.status).toBe(400);

    // Valid password change from Device A
    const changeRes = await passwordRoute(
      makeOnlineReq("/api/auth/password", {
        method: "POST",
        headers: {
          origin: PUBLIC_ORIGIN,
          "content-type": "application/json",
          cookie: cookieA,
          [CSRF_HEADER_NAME]: csrf.csrfToken,
        },
        body: JSON.stringify({ currentPassword: INITIAL_PW, newPassword: NEW_PW }),
      })
    );
    expect(changeRes.status).toBe(200);
    expect(await changeRes.json()).toEqual({ ok: true, revokedOtherSessions: 1 });

    // Verify 0600 auth-override.enc lives in isolated keyDir, NOT dataDir
    const overridePath = getAuthOverrideFilePath();
    expect(fs.existsSync(overridePath)).toBe(true);
    expect(overridePath.startsWith(fs.realpathSync(env.secretsDir))).toBe(true);
    expect(overridePath.startsWith(fs.realpathSync(env.dataDir))).toBe(false);
    expect(fs.statSync(overridePath).mode & 0o077).toBe(0);

    // Device A stays authenticated; Device B is immediately revoked
    expect(
      (await getAccountsRoute(makeOnlineReq("/api/accounts", { headers: { cookie: cookieA } }))).status
    ).toBe(200);
    expect(
      (await getAccountsRoute(makeOnlineReq("/api/accounts", { headers: { cookie: cookieB } }))).status
    ).toBe(401);

    // Old env password no longer works; new override password succeeds
    const oldPwLogin = await loginWithPassword(INITIAL_PW, csrf);
    expect(oldPwLogin.status).toBe(401);

    const newPwLogin = await loginWithPassword(NEW_PW, csrf);
    expect(newPwLogin.status).toBe(200);

    // Audit logs recorded password_change_failure and password_changed
    const logs = getDbContext().db.select().from(authAuditLogs).all();
    expect(logs.some((l) => l.eventType === "password_change_failure")).toBe(true);
    expect(logs.some((l) => l.eventType === "password_changed")).toBe(true);
  });

  it("completes TOTP setup with local QR SVG, 2-step challenge login, anti-replay, 429 rate-limit, one-time recovery code, and TOTP disable", async () => {
    const csrf = await obtainCsrf();
    const loginRes = await loginWithPassword(INITIAL_PW, csrf);
    const token = extractCookie(loginRes, SESSION_COOKIE_NAME);
    const authCookie = `${CSRF_COOKIE_NAME}=${csrf.csrfNonce}; ${SESSION_COOKIE_NAME}=${token}`;

    // 1. Setup TOTP -> returns Base32 secret, otpauth:// URI, and offline SVG QR
    const setupRes = await totpSetupRoute(
      makeOnlineReq("/api/auth/totp/setup", {
        method: "POST",
        headers: {
          origin: PUBLIC_ORIGIN,
          cookie: authCookie,
          [CSRF_HEADER_NAME]: csrf.csrfToken,
        },
      })
    );
    expect(setupRes.status).toBe(200);
    const setupJson = (await setupRes.json()) as {
      ok: boolean;
      secret: string;
      otpauthUri: string;
      qrSvg: string;
    };
    expect(setupJson.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(setupJson.otpauthUri).toContain("otpauth://totp/");
    expect(setupJson.qrSvg).toContain("<svg");
    expect(setupJson.qrSvg.replace('xmlns="http://www.w3.org/2000/svg"', "")).not.toMatch(
      /https?:\/\//i
    );

    // 2. Verify with wrong code -> 400
    const badVerify = await totpVerifyRoute(
      makeOnlineReq("/api/auth/totp/verify", {
        method: "POST",
        headers: {
          origin: PUBLIC_ORIGIN,
          "content-type": "application/json",
          cookie: authCookie,
          [CSRF_HEADER_NAME]: csrf.csrfToken,
        },
        body: JSON.stringify({ code: "000000" }),
      })
    );
    expect(badVerify.status).toBe(400);

    // 3. Verify with real TOTP code -> returns 8 recovery codes once
    const setupStepTimeMs = Math.floor(Date.now() / 30_000) * 30_000 + 5_000;
    vi.spyOn(Date, "now").mockReturnValue(setupStepTimeMs);
    const firstValidCode = generateTotpCode(setupJson.secret, setupStepTimeMs);

    const verifyRes = await totpVerifyRoute(
      makeOnlineReq("/api/auth/totp/verify", {
        method: "POST",
        headers: {
          origin: PUBLIC_ORIGIN,
          "content-type": "application/json",
          cookie: authCookie,
          [CSRF_HEADER_NAME]: csrf.csrfToken,
        },
        body: JSON.stringify({ code: firstValidCode }),
      })
    );
    expect(verifyRes.status).toBe(200);
    const verifyJson = (await verifyRes.json()) as {
      ok: boolean;
      totpEnabled: boolean;
      recoveryCodes: string[];
    };
    expect(verifyJson.totpEnabled).toBe(true);
    expect(verifyJson.recoveryCodes).toHaveLength(8);

    // Re-calling setup while enabled is rejected
    expect(
      (
        await totpSetupRoute(
          makeOnlineReq("/api/auth/totp/setup", {
            method: "POST",
            headers: {
              origin: PUBLIC_ORIGIN,
              cookie: authCookie,
              [CSRF_HEADER_NAME]: csrf.csrfToken,
            },
          })
        )
      ).status
    ).toBe(400);

    // Log out first session
    await logoutRoute(
      makeOnlineReq("/api/auth/logout", {
        method: "POST",
        headers: {
          origin: PUBLIC_ORIGIN,
          cookie: authCookie,
          [CSRF_HEADER_NAME]: csrf.csrfToken,
        },
      })
    );

    // 4. Step-1 Login returns requiresTotp + challengeToken WITHOUT issuing maildock_session cookie
    const step1Res = await loginWithPassword(INITIAL_PW, csrf);
    expect(step1Res.status).toBe(200);
    expect(step1Res.headers.get("set-cookie")).toBeNull();
    const step1Json = (await step1Res.json()) as {
      requiresTotp: boolean;
      challengeToken: string;
    };
    expect(step1Json.requiresTotp).toBe(true);
    expect(step1Json.challengeToken).toMatch(/^t1\./);

    // Replaying the TOTP code used during setup within the same time step must be rejected!
    const replaySameStepRes = await loginRoute(
      makeOnlineReq("/api/auth/login", {
        method: "POST",
        headers: {
          origin: PUBLIC_ORIGIN,
          "content-type": "application/json",
          cookie: `${CSRF_COOKIE_NAME}=${csrf.csrfNonce}`,
          [CSRF_HEADER_NAME]: csrf.csrfToken,
        },
        body: JSON.stringify({
          challengeToken: step1Json.challengeToken,
          code: firstValidCode,
        }),
      })
    );
    expect(replaySameStepRes.status).toBe(401);

    // Brute-force TOTP 4 more times -> 5th fails 401, 6th triggers 429 rate limit
    for (let i = 0; i < 4; i++) {
      const failRes = await loginRoute(
        makeOnlineReq("/api/auth/login", {
          method: "POST",
          headers: {
            origin: PUBLIC_ORIGIN,
            "content-type": "application/json",
            cookie: `${CSRF_COOKIE_NAME}=${csrf.csrfNonce}`,
            [CSRF_HEADER_NAME]: csrf.csrfToken,
          },
          body: JSON.stringify({
            challengeToken: step1Json.challengeToken,
            code: "999999",
          }),
        })
      );
      expect(failRes.status).toBe(401);
    }

    const rateLimitRes = await loginRoute(
      makeOnlineReq("/api/auth/login", {
        method: "POST",
        headers: {
          origin: PUBLIC_ORIGIN,
          "content-type": "application/json",
          cookie: `${CSRF_COOKIE_NAME}=${csrf.csrfNonce}`,
          [CSRF_HEADER_NAME]: csrf.csrfToken,
        },
        body: JSON.stringify({
          challengeToken: step1Json.challengeToken,
          code: "999999",
        }),
      })
    );
    expect(rateLimitRes.status).toBe(429);
    expect(Number(rateLimitRes.headers.get("retry-after"))).toBeGreaterThan(0);

    clearLoginRateLimit("203.0.113.10", TEST_USER);

    // 5. Advance clock +30s and complete Step-2 TOTP login
    const nextStepMs = setupStepTimeMs + 30_000;
    vi.spyOn(Date, "now").mockReturnValue(nextStepMs);
    const nextCode = generateTotpCode(setupJson.secret, nextStepMs);

    const step2Res = await loginRoute(
      makeOnlineReq("/api/auth/login", {
        method: "POST",
        headers: {
          origin: PUBLIC_ORIGIN,
          "content-type": "application/json",
          cookie: `${CSRF_COOKIE_NAME}=${csrf.csrfNonce}`,
          [CSRF_HEADER_NAME]: csrf.csrfToken,
        },
        body: JSON.stringify({
          challengeToken: step1Json.challengeToken,
          code: nextCode,
        }),
      })
    );
    expect(step2Res.status).toBe(200);
    const totpSessionToken = extractCookie(step2Res, SESSION_COOKIE_NAME);
    expect(totpSessionToken.length).toBeGreaterThanOrEqual(32);

    // Reusing the same challengeToken again fails
    const challengeReplay = await loginRoute(
      makeOnlineReq("/api/auth/login", {
        method: "POST",
        headers: {
          origin: PUBLIC_ORIGIN,
          "content-type": "application/json",
          cookie: `${CSRF_COOKIE_NAME}=${csrf.csrfNonce}`,
          [CSRF_HEADER_NAME]: csrf.csrfToken,
        },
        body: JSON.stringify({
          challengeToken: step1Json.challengeToken,
          code: nextCode,
        }),
      })
    );
    expect(challengeReplay.status).toBe(401);

    // 6. Recovery code login: consumes one code, rejects second use of same code
    const challenge2Res = await loginWithPassword(INITIAL_PW, csrf);
    const { challengeToken: challenge2 } = (await challenge2Res.json()) as {
      challengeToken: string;
    };
    const usedRecovery = verifyJson.recoveryCodes[0]!;

    const recLoginRes = await loginRoute(
      makeOnlineReq("/api/auth/login", {
        method: "POST",
        headers: {
          origin: PUBLIC_ORIGIN,
          "content-type": "application/json",
          cookie: `${CSRF_COOKIE_NAME}=${csrf.csrfNonce}`,
          [CSRF_HEADER_NAME]: csrf.csrfToken,
        },
        body: JSON.stringify({
          challengeToken: challenge2,
          code: usedRecovery,
        }),
      })
    );
    expect(recLoginRes.status).toBe(200);
    const recLoginJson = (await recLoginRes.json()) as {
      usedRecoveryCode: boolean;
      remainingRecoveryCodes: number;
    };
    expect(recLoginJson.usedRecoveryCode).toBe(true);
    expect(recLoginJson.remainingRecoveryCodes).toBe(7);

    // Replaying consumed recovery code fails
    const challenge3Res = await loginWithPassword(INITIAL_PW, csrf);
    const { challengeToken: challenge3 } = (await challenge3Res.json()) as {
      challengeToken: string;
    };
    const recReplayRes = await loginRoute(
      makeOnlineReq("/api/auth/login", {
        method: "POST",
        headers: {
          origin: PUBLIC_ORIGIN,
          "content-type": "application/json",
          cookie: `${CSRF_COOKIE_NAME}=${csrf.csrfNonce}`,
          [CSRF_HEADER_NAME]: csrf.csrfToken,
        },
        body: JSON.stringify({
          challengeToken: challenge3,
          code: usedRecovery,
        }),
      })
    );
    expect(recReplayRes.status).toBe(401);
    clearLoginRateLimit("203.0.113.10", TEST_USER);

    // 7. Disable TOTP: requires valid password + fresh TOTP or recovery code
    const recSessionToken = extractCookie(recLoginRes, SESSION_COOKIE_NAME);
    const recAuthCookie = `${CSRF_COOKIE_NAME}=${csrf.csrfNonce}; ${SESSION_COOKIE_NAME}=${recSessionToken}`;

    const badDisable = await totpDisableRoute(
      makeOnlineReq("/api/auth/totp/disable", {
        method: "POST",
        headers: {
          origin: PUBLIC_ORIGIN,
          "content-type": "application/json",
          cookie: recAuthCookie,
          [CSRF_HEADER_NAME]: csrf.csrfToken,
        },
        body: JSON.stringify({ currentPassword: "WrongPassword#1", code: verifyJson.recoveryCodes[1]! }),
      })
    );
    expect(badDisable.status).toBe(400);

    const disableStepMs = nextStepMs + 30_000;
    vi.spyOn(Date, "now").mockReturnValue(disableStepMs);
    const disableCode = generateTotpCode(setupJson.secret, disableStepMs);
    const okDisable = await totpDisableRoute(
      makeOnlineReq("/api/auth/totp/disable", {
        method: "POST",
        headers: {
          origin: PUBLIC_ORIGIN,
          "content-type": "application/json",
          cookie: recAuthCookie,
          [CSRF_HEADER_NAME]: csrf.csrfToken,
        },
        body: JSON.stringify({ currentPassword: INITIAL_PW, code: disableCode }),
      })
    );
    expect(okDisable.status).toBe(200);
    expect(readAuthOverride()?.totpEnabled).toBe(false);

    // Login returns to single-factor password flow
    const plainLogin = await loginWithPassword(INITIAL_PW, csrf);
    expect(plainLogin.status).toBe(200);
    const plainJson = (await plainLogin.json()) as { ok: boolean; requiresTotp?: boolean };
    expect(plainJson.ok).toBe(true);
    expect(plainJson.requiresTotp).toBeFalsy();
  });

  it("lists active device sessions without leaking token_hash, records masked IP/UA, and revokes single or all other devices", async () => {
    const csrf = await obtainCsrf();

    const r1 = await loginWithPassword(INITIAL_PW, csrf, {
      "x-forwarded-for": "203.0.113.11",
      "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X) Chrome/131.0",
    });
    const r2 = await loginWithPassword(INITIAL_PW, csrf, {
      "x-forwarded-for": "198.51.100.22",
      "user-agent": "Mozilla/5.0 (Windows NT 10.0) Firefox/133.0",
    });
    const r3 = await loginWithPassword(INITIAL_PW, csrf, {
      "x-forwarded-for": "2001:db8:85a3:1234::1",
      "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1",
    });

    const t1 = extractCookie(r1, SESSION_COOKIE_NAME);
    const t2 = extractCookie(r2, SESSION_COOKIE_NAME);
    const t3 = extractCookie(r3, SESSION_COOKIE_NAME);
    const c1 = `${CSRF_COOKIE_NAME}=${csrf.csrfNonce}; ${SESSION_COOKIE_NAME}=${t1}`;
    const c2 = `${CSRF_COOKIE_NAME}=${csrf.csrfNonce}; ${SESSION_COOKIE_NAME}=${t2}`;
    const c3 = `${CSRF_COOKIE_NAME}=${csrf.csrfNonce}; ${SESSION_COOKIE_NAME}=${t3}`;

    const listRes = await getSessionsRoute(
      makeOnlineReq("/api/auth/sessions", { headers: { cookie: c1 } })
    );
    expect(listRes.status).toBe(200);
    const rawBody = await listRes.text();
    const dbHashes = getDbContext()
      .db.select({ tokenHash: sessions.tokenHash })
      .from(sessions)
      .all()
      .map((s) => s.tokenHash);
    for (const h of dbHashes) {
      expect(rawBody).not.toContain(h);
    }
    expect(rawBody).not.toContain("tokenHash");

    const data = JSON.parse(rawBody) as {
      activeSessionsCount: number;
      sessions: Array<{
        id: string;
        ip: string | null;
        userAgent: string | null;
        deviceLabel?: string;
        isCurrent: boolean;
      }>;
      recentAuditLogs: Array<{ eventType: string; ip: string | null }>;
    };

    expect(data.activeSessionsCount).toBe(3);
    expect(data.sessions.filter((s) => s.isCurrent)).toHaveLength(1);
    const currentSess = data.sessions.find((s) => s.isCurrent)!;
    expect(currentSess.ip).toBe("203.0.113.*");
    expect(currentSess.deviceLabel).toBe("Chrome · macOS");

    const firefoxSess = data.sessions.find((s) => s.deviceLabel === "Firefox · Windows")!;
    const safariSess = data.sessions.find((s) => s.deviceLabel === "Safari · iOS")!;
    expect(firefoxSess.ip).toBe("198.51.100.*");
    expect(safariSess.ip).toBe("2001:db8:85a3:*");

    // Cannot kick current session via DELETE /api/auth/sessions/[currentId]
    const selfKickRes = await deleteSessionRoute(
      makeOnlineReq(`/api/auth/sessions/${currentSess.id}`, {
        method: "DELETE",
        headers: {
          origin: PUBLIC_ORIGIN,
          cookie: c1,
          [CSRF_HEADER_NAME]: csrf.csrfToken,
        },
      }),
      { params: Promise.resolve({ id: currentSess.id }) }
    );
    expect(selfKickRes.status).toBe(400);

    // Kick Firefox session (device 2)
    const kickOneRes = await deleteSessionRoute(
      makeOnlineReq(`/api/auth/sessions/${firefoxSess.id}`, {
        method: "DELETE",
        headers: {
          origin: PUBLIC_ORIGIN,
          cookie: c1,
          [CSRF_HEADER_NAME]: csrf.csrfToken,
        },
      }),
      { params: Promise.resolve({ id: firefoxSess.id }) }
    );
    expect(kickOneRes.status).toBe(200);
    expect(
      (await getAccountsRoute(makeOnlineReq("/api/accounts", { headers: { cookie: c2 } }))).status
    ).toBe(401);
    expect(
      (await getAccountsRoute(makeOnlineReq("/api/accounts", { headers: { cookie: c3 } }))).status
    ).toBe(200);

    // Kick all other sessions -> device 3 revoked, device 1 stays active
    const kickOthersRes = await deleteSessionRoute(
      makeOnlineReq("/api/auth/sessions/others", {
        method: "DELETE",
        headers: {
          origin: PUBLIC_ORIGIN,
          cookie: c1,
          [CSRF_HEADER_NAME]: csrf.csrfToken,
        },
      }),
      { params: Promise.resolve({ id: "others" }) }
    );
    expect(kickOthersRes.status).toBe(200);
    expect(await kickOthersRes.json()).toEqual({ ok: true, revokedCount: 1 });
    expect(
      (await getAccountsRoute(makeOnlineReq("/api/accounts", { headers: { cookie: c3 } }))).status
    ).toBe(401);
    expect(
      (await getAccountsRoute(makeOnlineReq("/api/accounts", { headers: { cookie: c1 } }))).status
    ).toBe(200);
  });

  it("handles optional Gmail/Outlook OAuth2 configuration, enforces PKCE + state CSRF protection, and encrypts tokens with AAD", async () => {
    const csrf = await obtainCsrf();
    const loginRes = await loginWithPassword(INITIAL_PW, csrf);
    const sessionToken = extractCookie(loginRes, SESSION_COOKIE_NAME);
    const authCookie = `${CSRF_COOKIE_NAME}=${csrf.csrfNonce}; ${SESSION_COOKIE_NAME}=${sessionToken}`;

    // 1. Unconfigured status returns friendly setup guidance without erroring
    const unconfStatus = await oauthStatusRoute(
      makeOnlineReq("/api/oauth/status", { headers: { cookie: authCookie } })
    );
    expect(unconfStatus.status).toBe(200);
    const unconfJson = (await unconfStatus.json()) as {
      providers: Array<{
        provider: string;
        configured: boolean;
        callbackUrl: string;
        guideSteps: string[];
      }>;
    };
    expect(unconfJson.providers).toHaveLength(2);
    expect(unconfJson.providers.every((p) => !p.configured && p.guideSteps.length > 0)).toBe(true);

    const unconfStart = await oauthStartRoute(
      makeOnlineReq("/api/oauth/gmail/start", { headers: { cookie: authCookie } }),
      { params: Promise.resolve({ provider: "gmail" }) }
    );
    expect(unconfStart.status).toBe(400);
    expect((await unconfStart.json() as { code: string }).code).toBe("OAUTH_NOT_CONFIGURED");

    // 2. Configure Gmail & Outlook env vars and ensure client secret NEVER leaks via /api/oauth/status
    process.env.MAILDOCK_GOOGLE_CLIENT_ID = "google-client-id-123";
    process.env.MAILDOCK_GOOGLE_CLIENT_SECRET = "google-super-secret-xyz";
    process.env.MAILDOCK_MICROSOFT_CLIENT_ID = "ms-client-id-456";
    process.env.MAILDOCK_MICROSOFT_CLIENT_SECRET = "ms-super-secret-uvw";

    const confStatusRes = await oauthStatusRoute(
      makeOnlineReq("/api/oauth/status", { headers: { cookie: authCookie } })
    );
    expect(confStatusRes.status).toBe(200);
    const confStatusText = await confStatusRes.text();
    expect(confStatusText).not.toContain("google-super-secret-xyz");
    expect(confStatusText).not.toContain("ms-super-secret-uvw");
    const confStatusJson = JSON.parse(confStatusText) as {
      providers: Array<{ provider: string; configured: boolean; callbackUrl: string }>;
    };
    expect(confStatusJson.providers.find((p) => p.provider === "gmail")?.configured).toBe(true);
    expect(confStatusJson.providers.find((p) => p.provider === "outlook")?.configured).toBe(true);

    // 3. Start Gmail OAuth2 -> 302 redirect with PKCE S256 challenge + HttpOnly SameSite=Lax Secure cookie
    const startRes = await oauthStartRoute(
      makeOnlineReq("/api/oauth/gmail/start", { headers: { cookie: authCookie } }),
      { params: Promise.resolve({ provider: "gmail" }) }
    );
    expect(startRes.status).toBe(302);
    const location = startRes.headers.get("location") ?? "";
    const authUrl = new URL(location);
    expect(authUrl.origin).toBe("https://accounts.google.com");
    expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authUrl.searchParams.get("code_challenge")).toBeTruthy();
    const state = authUrl.searchParams.get("state")!;
    expect(state.length).toBeGreaterThanOrEqual(24);
    expect(authUrl.searchParams.get("redirect_uri")).toBe(
      `${PUBLIC_ORIGIN}/api/oauth/gmail/callback`
    );

    const setCookieHeader = startRes.headers.get("set-cookie") ?? "";
    expect(setCookieHeader.toLowerCase()).toContain("httponly");
    expect(setCookieHeader.toLowerCase()).toContain("samesite=lax");
    expect(setCookieHeader.toLowerCase()).toContain("secure");
    const txCookie = extractCookie(startRes, OAUTH_TX_COOKIE_NAME);
    expect(decodeURIComponent(txCookie)).toMatch(/^v1:/);

    // 4. CSRF protection on callback: missing cookie, mismatched state, wrong provider, non-navigate cross-site
    const noCookieCb = await oauthCallbackRoute(
      makeOnlineReq(`/api/oauth/gmail/callback?code=abc&state=${state}`, {
        headers: { cookie: authCookie },
      }),
      { params: Promise.resolve({ provider: "gmail" }) }
    );
    expect(noCookieCb.status).toBe(403);

    const badStateCb = await oauthCallbackRoute(
      makeOnlineReq("/api/oauth/gmail/callback?code=abc&state=forged-csrf-state", {
        headers: { cookie: `${authCookie}; ${OAUTH_TX_COOKIE_NAME}=${txCookie}` },
      }),
      { params: Promise.resolve({ provider: "gmail" }) }
    );
    expect(badStateCb.status).toBe(403);

    const wrongProviderCb = await oauthCallbackRoute(
      makeOnlineReq(`/api/oauth/outlook/callback?code=abc&state=${state}`, {
        headers: { cookie: `${authCookie}; ${OAUTH_TX_COOKIE_NAME}=${txCookie}` },
      }),
      { params: Promise.resolve({ provider: "outlook" }) }
    );
    expect(wrongProviderCb.status).toBe(403);

    const imgCsrfProbe = await oauthCallbackRoute(
      makeOnlineReq(`/api/oauth/gmail/callback?code=abc&state=${state}`, {
        headers: {
          cookie: `${authCookie}; ${OAUTH_TX_COOKIE_NAME}=${txCookie}`,
          "sec-fetch-site": "cross-site",
          "sec-fetch-mode": "no-cors",
        },
      }),
      { params: Promise.resolve({ provider: "gmail" }) }
    );
    expect(imgCsrfProbe.status).toBe(403);

    // 5. Valid cross-site top-level browser redirect from Google exchanges PKCE code and saves encrypted tokens
    const fakeIdPayload = Buffer.from(
      JSON.stringify({
        email: "Alice.Gmail@gmail.com",
        email_verified: true,
        name: "Alice Google",
      }),
      "utf8"
    ).toString("base64url");
    const fakeIdToken = `hdr.${fakeIdPayload}.sig`;

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          access_token: "ya29.mock-access-token",
          refresh_token: "1//mock-refresh-token",
          token_type: "Bearer",
          expires_in: 3600,
          scope: "openid email profile https://mail.google.com/",
          id_token: fakeIdToken,
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
    );

    const okCbRes = await oauthCallbackRoute(
      makeOnlineReq(`/api/oauth/gmail/callback?code=auth-code-999&state=${state}`, {
        headers: {
          cookie: `${authCookie}; ${OAUTH_TX_COOKIE_NAME}=${txCookie}`,
          "sec-fetch-site": "cross-site",
          "sec-fetch-mode": "navigate",
          "sec-fetch-dest": "document",
          referer: "https://accounts.google.com/",
          accept: "text/html",
        },
      }),
      { params: Promise.resolve({ provider: "gmail" }) }
    );
    expect(okCbRes.status).toBe(302);
    expect(okCbRes.headers.get("location")).toBe(
      `${PUBLIC_ORIGIN}/?oauth=connected&provider=gmail`
    );
    // Transaction cookie is cleared
    expect((okCbRes.headers.get("set-cookie") ?? "").toLowerCase()).toContain("max-age=0");

    // Verify fetch sent PKCE code_verifier & client_secret to Google token URL
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [tokenUrl, tokenInit] = fetchSpy.mock.calls[0]!;
    expect(tokenUrl).toBe("https://oauth2.googleapis.com/token");
    const bodyStr = String((tokenInit as RequestInit).body);
    expect(bodyStr).toContain("code=auth-code-999");
    expect(bodyStr).toContain("code_verifier=");
    expect(bodyStr).toContain("client_secret=google-super-secret-xyz");

    // Verify encrypted_oauth_tokens stored in SQLite with AES-256-GCM + account:<id>:oauth AAD
    const accRow = getDbContext()
      .db.select()
      .from(accounts)
      .where(eq(accounts.email, "alice.gmail@gmail.com"))
      .get();
    expect(accRow).toBeDefined();
    expect(accRow?.authType).toBe("oauth2");
    expect(accRow?.oauthProvider).toBe("gmail");
    expect(accRow?.encryptedOauthTokens).toMatch(/^v1:/);
    expect(accRow?.encryptedOauthTokens).not.toContain("ya29.mock-access-token");
    expect(accRow?.encryptedOauthTokens).not.toContain("1//mock-refresh-token");

    const decrypted = decryptAccountOAuthTokens(accRow!.id, accRow!.encryptedOauthTokens!);
    expect(decrypted.accessToken).toBe("ya29.mock-access-token");
    expect(decrypted.refreshToken).toBe("1//mock-refresh-token");

    // Cross-account AAD mismatch fails decryption
    expect(() => decryptAccountOAuthTokens("other-account", accRow!.encryptedOauthTokens!)).toThrow();
  });

  it("supports Outlook OAuth2 in local mode with UserInfo fallback, refreshToken preservation, and safe local security status", async () => {
    delete process.env.MAILDOCK_MODE;
    delete process.env.MAILDOCK_PUBLIC_ORIGIN;
    delete process.env.MAILDOCK_TRUST_PROXY;
    delete process.env.MAILDOCK_AUTH_USERNAME;
    delete process.env.MAILDOCK_AUTH_PASSWORD_HASH;
    process.env.MAILDOCK_MICROSOFT_CLIENT_ID = "ms-local-client";
    process.env.MAILDOCK_MICROSOFT_CLIENT_SECRET = "ms-local-secret";

    // Local GET /api/auth/sessions returns local posture safely
    const localSecRes = await getSessionsRoute(
      new NextRequest("http://127.0.0.1:3000/api/auth/sessions", {
        headers: { host: "127.0.0.1:3000" },
      })
    );
    expect(localSecRes.status).toBe(200);
    expect((await localSecRes.json() as { mode: string }).mode).toBe("local");

    // Local password change returns 400 (online-only)
    const localCsrfRes = await getCsrfRoute(
      new NextRequest("http://127.0.0.1:3000/api/csrf", {
        headers: { host: "127.0.0.1:3000" },
      })
    );
    const { csrfToken } = (await localCsrfRes.json()) as { csrfToken: string };
    const csrfNonce = extractCookie(localCsrfRes, CSRF_COOKIE_NAME);
    const localPwdRes = await passwordRoute(
      new NextRequest("http://127.0.0.1:3000/api/auth/password", {
        method: "POST",
        headers: {
          host: "127.0.0.1:3000",
          origin: "http://127.0.0.1:3000",
          "content-type": "application/json",
          cookie: `${CSRF_COOKIE_NAME}=${csrfNonce}`,
          [CSRF_HEADER_NAME]: csrfToken,
        },
        body: JSON.stringify({ currentPassword: "x", newPassword: "LongPassword#2026" }),
      })
    );
    expect(localPwdRes.status).toBe(400);

    // Start Outlook OAuth2 in local mode
    const startRes = await oauthStartRoute(
      new NextRequest("http://127.0.0.1:3000/api/oauth/outlook/start", {
        headers: { host: "127.0.0.1:3000" },
      }),
      { params: Promise.resolve({ provider: "outlook" }) }
    );
    expect(startRes.status).toBe(302);
    const authUrl = new URL(startRes.headers.get("location")!);
    expect(authUrl.origin).toBe("https://login.microsoftonline.com");
    expect(authUrl.searchParams.get("redirect_uri")).toBe(
      "http://127.0.0.1:3000/api/oauth/outlook/callback"
    );
    const state = authUrl.searchParams.get("state")!;
    const txCookie = extractCookie(startRes, OAUTH_TX_COOKIE_NAME);

    // Token exchange without id_token falls back to Graph OIDC userinfo endpoint
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            access_token: "EwA.outlook-access-1",
            refresh_token: "M.R3_BL2.outlook-refresh-1",
            token_type: "Bearer",
            expires_in: 3600,
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            email: "bob@outlook.com",
            name: "Bob Outlook",
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
      );

    const cbRes1 = await oauthCallbackRoute(
      new NextRequest(
        `http://127.0.0.1:3000/api/oauth/outlook/callback?code=ms-code-1&state=${state}`,
        {
          headers: {
            host: "127.0.0.1:3000",
            cookie: `${OAUTH_TX_COOKIE_NAME}=${txCookie}`,
            "sec-fetch-site": "cross-site",
            "sec-fetch-mode": "navigate",
            accept: "application/json",
          },
        }
      ),
      { params: Promise.resolve({ provider: "outlook" }) }
    );
    expect(cbRes1.status).toBe(200);
    const cbJson1 = (await cbRes1.json()) as { ok: boolean; accountId: string; email: string };
    expect(cbJson1.ok).toBe(true);
    expect(cbJson1.email).toBe("bob@outlook.com");

    // Re-authorizing without refresh_token in response preserves original refreshToken
    const startRes2 = await oauthStartRoute(
      new NextRequest("http://127.0.0.1:3000/api/oauth/outlook/start", {
        headers: { host: "127.0.0.1:3000" },
      }),
      { params: Promise.resolve({ provider: "outlook" }) }
    );
    const state2 = new URL(startRes2.headers.get("location")!).searchParams.get("state")!;
    const txCookie2 = extractCookie(startRes2, OAUTH_TX_COOKIE_NAME);

    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            access_token: "EwA.outlook-access-2",
            token_type: "Bearer",
            expires_in: 3600,
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            preferred_username: "bob@outlook.com",
            name: "Bob Outlook",
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
      );

    const cbRes2 = await oauthCallbackRoute(
      new NextRequest(
        `http://127.0.0.1:3000/api/oauth/outlook/callback?code=ms-code-2&state=${state2}`,
        {
          headers: {
            host: "127.0.0.1:3000",
            cookie: `${OAUTH_TX_COOKIE_NAME}=${txCookie2}`,
            accept: "application/json",
          },
        }
      ),
      { params: Promise.resolve({ provider: "outlook" }) }
    );
    expect(cbRes2.status).toBe(200);

    const row = getDbContext()
      .db.select()
      .from(accounts)
      .where(eq(accounts.id, cbJson1.accountId))
      .get()!;
    const bundle = decryptAccountOAuthTokens(row.id, row.encryptedOauthTokens!);
    expect(bundle.accessToken).toBe("EwA.outlook-access-2");
    expect(bundle.refreshToken).toBe("M.R3_BL2.outlook-refresh-1");
  });

  it("enforces [M-1/M-2] OAuth2 existingAccountId validation, online sessionHash binding, email_verified checks, fetch timeout, and [H-1] getValidOAuthAccessToken refresh", async () => {
    process.env.MAILDOCK_GOOGLE_CLIENT_ID = "google-client-id-123";
    process.env.MAILDOCK_GOOGLE_CLIENT_SECRET = "google-super-secret-xyz";
    const csrf = await obtainCsrf();

    // Two distinct online sessions for the same user
    const loginA = await loginWithPassword(INITIAL_PW, csrf, {
      "x-forwarded-for": "203.0.113.10",
    });
    const loginB = await loginWithPassword(INITIAL_PW, csrf, {
      "x-forwarded-for": "203.0.113.20",
    });
    const tokenA = extractCookie(loginA, SESSION_COOKIE_NAME);
    const tokenB = extractCookie(loginB, SESSION_COOKIE_NAME);
    const cookieA = `${CSRF_COOKIE_NAME}=${csrf.csrfNonce}; ${SESSION_COOKIE_NAME}=${tokenA}`;
    const cookieB = `${CSRF_COOKIE_NAME}=${csrf.csrfNonce}; ${SESSION_COOKIE_NAME}=${tokenB}`;

    // Seed a 163 account and a Gmail account in SQLite
    const now = Date.now();
    const acc163Id = crypto.randomUUID();
    const accGmailId = crypto.randomUUID();
    const ctx = getDbContext();
    ctx.db
      .insert(accounts)
      .values([
        {
          id: acc163Id,
          email: "user@163.com",
          displayName: "163 Account",
          provider: "163",
          imapHost: "imap.163.com",
          imapPort: 993,
          imapSecurity: "tls",
          smtpHost: "smtp.163.com",
          smtpPort: 465,
          smtpSecurity: "tls",
          username: "user@163.com",
          encryptedSecret: encryptSecret("s1", `account:${acc163Id}:secret`),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: accGmailId,
          email: "target@gmail.com",
          displayName: "Target Gmail",
          provider: "gmail",
          imapHost: "imap.gmail.com",
          imapPort: 993,
          imapSecurity: "tls",
          smtpHost: "smtp.gmail.com",
          smtpPort: 465,
          smtpSecurity: "tls",
          username: "target@gmail.com",
          encryptedSecret: encryptSecret("s2", `account:${accGmailId}:secret`),
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    // [M-1] Nonexistent existingAccountId rejected at /start with 404
    const missingAccStart = await oauthStartRoute(
      makeOnlineReq(`/api/oauth/gmail/start?accountId=${crypto.randomUUID()}`, {
        headers: { cookie: cookieA },
      }),
      { params: Promise.resolve({ provider: "gmail" }) }
    );
    expect(missingAccStart.status).toBe(404);

    // [M-1] Provider mismatch (163 account passed to gmail start) rejected with 409
    const providerMismatchStart = await oauthStartRoute(
      makeOnlineReq(`/api/oauth/gmail/start?accountId=${acc163Id}`, {
        headers: { cookie: cookieA },
      }),
      { params: Promise.resolve({ provider: "gmail" }) }
    );
    expect(providerMismatchStart.status).toBe(409);

    // Valid target account start from Session A
    const startA = await oauthStartRoute(
      makeOnlineReq(`/api/oauth/gmail/start?accountId=${accGmailId}`, {
        headers: { cookie: cookieA },
      }),
      { params: Promise.resolve({ provider: "gmail" }) }
    );
    expect(startA.status).toBe(302);
    const stateA = new URL(startA.headers.get("location")!).searchParams.get("state")!;
    const txCookieA = extractCookie(startA, OAUTH_TX_COOKIE_NAME);

    // [M-1] Cross-session replay: Session B replaying Session A's transaction cookie is blocked with 403
    const crossSessionReplay = await oauthCallbackRoute(
      makeOnlineReq(`/api/oauth/gmail/callback?code=c1&state=${stateA}`, {
        headers: {
          cookie: `${cookieB}; ${OAUTH_TX_COOKIE_NAME}=${txCookieA}`,
          accept: "application/json",
        },
      }),
      { params: Promise.resolve({ provider: "gmail" }) }
    );
    expect(crossSessionReplay.status).toBe(403);
    expect((await crossSessionReplay.json() as { reason: string }).reason).toBe("session_mismatch");

    // [M-1] Email mismatch on callback when re-authorizing existingAccountId -> rejected 409
    const startA2 = await oauthStartRoute(
      makeOnlineReq(`/api/oauth/gmail/start?accountId=${accGmailId}`, {
        headers: { cookie: cookieA },
      }),
      { params: Promise.resolve({ provider: "gmail" }) }
    );
    const stateA2 = new URL(startA2.headers.get("location")!).searchParams.get("state")!;
    const txCookieA2 = extractCookie(startA2, OAUTH_TX_COOKIE_NAME);

    const otherGmailIdToken = `hdr.${Buffer.from(
      JSON.stringify({ email: "attacker@gmail.com", email_verified: true }),
      "utf8"
    ).toString("base64url")}.sig`;
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          access_token: "ya29.attacker",
          refresh_token: "1//attacker-refresh",
          token_type: "Bearer",
          expires_in: 3600,
          id_token: otherGmailIdToken,
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
    );
    const emailConflictRes = await oauthCallbackRoute(
      makeOnlineReq(`/api/oauth/gmail/callback?code=c2&state=${stateA2}`, {
        headers: {
          cookie: `${cookieA}; ${OAUTH_TX_COOKIE_NAME}=${txCookieA2}`,
          accept: "application/json",
        },
      }),
      { params: Promise.resolve({ provider: "gmail" }) }
    );
    expect(emailConflictRes.status).toBe(409);
    // Target account remains untouched
    expect(
      ctx.db.select().from(accounts).where(eq(accounts.id, accGmailId)).get()?.encryptedOauthTokens
    ).toBeNull();

    // [M-2] email_verified=false rejected with 403
    const startA3 = await oauthStartRoute(
      makeOnlineReq(`/api/oauth/gmail/start?accountId=${accGmailId}`, {
        headers: { cookie: cookieA },
      }),
      { params: Promise.resolve({ provider: "gmail" }) }
    );
    const stateA3 = new URL(startA3.headers.get("location")!).searchParams.get("state")!;
    const txCookieA3 = extractCookie(startA3, OAUTH_TX_COOKIE_NAME);
    const unverifiedIdToken = `hdr.${Buffer.from(
      JSON.stringify({ email: "target@gmail.com", email_verified: false }),
      "utf8"
    ).toString("base64url")}.sig`;
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          access_token: "ya29.unverified",
          token_type: "Bearer",
          expires_in: 3600,
          id_token: unverifiedIdToken,
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
    );
    const unverifiedRes = await oauthCallbackRoute(
      makeOnlineReq(`/api/oauth/gmail/callback?code=c3&state=${stateA3}`, {
        headers: {
          cookie: `${cookieA}; ${OAUTH_TX_COOKIE_NAME}=${txCookieA3}`,
          accept: "application/json",
        },
      }),
      { params: Promise.resolve({ provider: "gmail" }) }
    );
    expect(unverifiedRes.status).toBe(403);

    // [M-2] id_token missing email_verified falls back to userInfoUrl, rejects if userInfoUrl omits email_verified, and rejects invalid email
    const startA4 = await oauthStartRoute(
      makeOnlineReq(`/api/oauth/gmail/start?accountId=${accGmailId}`, {
        headers: { cookie: cookieA },
      }),
      { params: Promise.resolve({ provider: "gmail" }) }
    );
    const stateA4 = new URL(startA4.headers.get("location")!).searchParams.get("state")!;
    const txCookieA4 = extractCookie(startA4, OAUTH_TX_COOKIE_NAME);
    const noVerifiedIdToken = `hdr.${Buffer.from(
      JSON.stringify({ email: "target@gmail.com" }),
      "utf8"
    ).toString("base64url")}.sig`;
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            access_token: "ya29.t1",
            token_type: "Bearer",
            expires_in: 3600,
            id_token: noVerifiedIdToken,
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ email: "target@gmail.com" }), // Missing email_verified=true
          { status: 200, headers: { "content-type": "application/json" } }
        )
      );
    const missingVerifiedRes = await oauthCallbackRoute(
      makeOnlineReq(`/api/oauth/gmail/callback?code=c4&state=${stateA4}`, {
        headers: {
          cookie: `${cookieA}; ${OAUTH_TX_COOKIE_NAME}=${txCookieA4}`,
          accept: "application/json",
        },
      }),
      { params: Promise.resolve({ provider: "gmail" }) }
    );
    expect(missingVerifiedRes.status).toBe(403);

    // [M-2] AbortSignal.timeout(15_000) attached on fetch & TimeoutError handled as 504 + secret redacted in audit log
    const startA5 = await oauthStartRoute(
      makeOnlineReq(`/api/oauth/gmail/start?accountId=${accGmailId}`, {
        headers: { cookie: cookieA },
      }),
      { params: Promise.resolve({ provider: "gmail" }) }
    );
    const stateA5 = new URL(startA5.headers.get("location")!).searchParams.get("state")!;
    const txCookieA5 = extractCookie(startA5, OAUTH_TX_COOKIE_NAME);
    const timeoutFetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(new Error("upstream fail client_secret=google-super-secret-xyz"));
    const secretLeakAttempt = await oauthCallbackRoute(
      makeOnlineReq(`/api/oauth/gmail/callback?code=c5&state=${stateA5}`, {
        headers: {
          cookie: `${cookieA}; ${OAUTH_TX_COOKIE_NAME}=${txCookieA5}`,
          accept: "application/json",
        },
      }),
      { params: Promise.resolve({ provider: "gmail" }) }
    );
    expect(secretLeakAttempt.status).toBe(400);
    expect((timeoutFetchSpy.mock.calls[0]![1] as RequestInit).signal).toBeInstanceOf(AbortSignal);
    const latestLogs = ctx.db.select().from(authAuditLogs).all();
    expect(JSON.stringify(latestLogs)).not.toContain("google-super-secret-xyz");

    // [M-2] TimeoutError handled as 504 cleanly & secret redacted in audit log
    const startA5b = await oauthStartRoute(
      makeOnlineReq(`/api/oauth/gmail/start?accountId=${accGmailId}`, {
        headers: { cookie: cookieA },
      }),
      { params: Promise.resolve({ provider: "gmail" }) }
    );
    const stateA5b = new URL(startA5b.headers.get("location")!).searchParams.get("state")!;
    const txCookieA5b = extractCookie(startA5b, OAUTH_TX_COOKIE_NAME);
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(
      new DOMException("Signal timed out", "TimeoutError")
    );
    const timeoutRes = await oauthCallbackRoute(
      makeOnlineReq(`/api/oauth/gmail/callback?code=c5b&state=${stateA5b}`, {
        headers: {
          cookie: `${cookieA}; ${OAUTH_TX_COOKIE_NAME}=${txCookieA5b}`,
          accept: "application/json",
        },
      }),
      { params: Promise.resolve({ provider: "gmail" }) }
    );
    expect(timeoutRes.status).toBe(504);

    // [M-2] Valid userInfoUrl verification succeeds and connects accGmailId
    const startA6 = await oauthStartRoute(
      makeOnlineReq(`/api/oauth/gmail/start?accountId=${accGmailId}`, {
        headers: { cookie: cookieA },
      }),
      { params: Promise.resolve({ provider: "gmail" }) }
    );
    const stateA6 = new URL(startA6.headers.get("location")!).searchParams.get("state")!;
    const txCookieA6 = extractCookie(startA6, OAUTH_TX_COOKIE_NAME);
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            access_token: "ya29.initial-valid",
            refresh_token: "1//initial-refresh",
            token_type: "Bearer",
            expires_in: 30, // Expires in 30s (<= 60s refresh buffer!)
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            email: "target@gmail.com",
            email_verified: true,
            name: "Verified Target",
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
      );
    const okConnectRes = await oauthCallbackRoute(
      makeOnlineReq(`/api/oauth/gmail/callback?code=c6&state=${stateA6}`, {
        headers: {
          cookie: `${cookieA}; ${OAUTH_TX_COOKIE_NAME}=${txCookieA6}`,
          accept: "application/json",
        },
      }),
      { params: Promise.resolve({ provider: "gmail" }) }
    );
    expect(okConnectRes.status).toBe(200);

    // [H-1 readiness] getValidOAuthAccessToken auto-refreshes when <= 60s from expiry and writes back encrypted token
    const refreshSpy = vi.spyOn(globalThis, "fetch");
    refreshSpy.mockClear();
    refreshSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          access_token: "ya29.refreshed-token",
          expires_in: 3600,
          token_type: "Bearer",
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
    );
    const refreshedToken = await getValidOAuthAccessToken(accGmailId);
    expect(refreshedToken.refreshed).toBe(true);
    expect(refreshedToken.accessToken).toBe("ya29.refreshed-token");
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    expect((refreshSpy.mock.calls[0]![1] as RequestInit).signal).toBeInstanceOf(AbortSignal);

    // Subsequent call within valid window (> 60s left) returns cached token without calling fetch
    const cachedToken = await getValidOAuthAccessToken(accGmailId);
    expect(cachedToken.refreshed).toBe(false);
    expect(cachedToken.accessToken).toBe("ya29.refreshed-token");
    expect(refreshSpy).toHaveBeenCalledTimes(1);
  });

  it("enforces [M-3] 429 brute-force limits on /api/auth/password & /api/auth/totp/disable and [L-3] Step-1 recoveryCode return fields", async () => {
    const csrf = await obtainCsrf();
    const loginRes = await loginWithPassword(INITIAL_PW, csrf);
    const sessionToken = extractCookie(loginRes, SESSION_COOKIE_NAME);
    const authCookie = `${CSRF_COOKIE_NAME}=${csrf.csrfNonce}; ${SESSION_COOKIE_NAME}=${sessionToken}`;

    // 1. [M-3] 5 failed currentPassword checks on /api/auth/password -> 6th returns 429 + Retry-After
    for (let i = 0; i < 5; i++) {
      const failPwd = await passwordRoute(
        makeOnlineReq("/api/auth/password", {
          method: "POST",
          headers: {
            origin: PUBLIC_ORIGIN,
            "content-type": "application/json",
            cookie: authCookie,
            [CSRF_HEADER_NAME]: csrf.csrfToken,
          },
          body: JSON.stringify({ currentPassword: "wrong-password-guess", newPassword: NEW_PW }),
        })
      );
      expect(failPwd.status).toBe(400);
    }

    const blockedPwd = await passwordRoute(
      makeOnlineReq("/api/auth/password", {
        method: "POST",
        headers: {
          origin: PUBLIC_ORIGIN,
          "content-type": "application/json",
          cookie: authCookie,
          [CSRF_HEADER_NAME]: csrf.csrfToken,
        },
        body: JSON.stringify({ currentPassword: INITIAL_PW, newPassword: NEW_PW }),
      })
    );
    expect(blockedPwd.status).toBe(429);
    expect(Number(blockedPwd.headers.get("retry-after"))).toBeGreaterThan(0);

    // Enable TOTP on a second session IP so we can test both Step-1 recoveryCode & /totp/disable rate limit
    const login2 = await loginWithPassword(INITIAL_PW, csrf, {
      "x-forwarded-for": "203.0.113.99",
    });
    const token2 = extractCookie(login2, SESSION_COOKIE_NAME);
    const cookie2 = `${CSRF_COOKIE_NAME}=${csrf.csrfNonce}; ${SESSION_COOKIE_NAME}=${token2}`;

    const setupRes = await totpSetupRoute(
      makeOnlineReq("/api/auth/totp/setup", {
        method: "POST",
        headers: {
          origin: PUBLIC_ORIGIN,
          "x-forwarded-for": "203.0.113.99",
          cookie: cookie2,
          [CSRF_HEADER_NAME]: csrf.csrfToken,
        },
      })
    );
    const { secret } = (await setupRes.json()) as { secret: string };
    const code = generateTotpCode(secret);
    const verifyRes = await totpVerifyRoute(
      makeOnlineReq("/api/auth/totp/verify", {
        method: "POST",
        headers: {
          origin: PUBLIC_ORIGIN,
          "x-forwarded-for": "203.0.113.99",
          "content-type": "application/json",
          cookie: cookie2,
          [CSRF_HEADER_NAME]: csrf.csrfToken,
        },
        body: JSON.stringify({ code }),
      })
    );
    const { recoveryCodes } = (await verifyRes.json()) as { recoveryCodes: string[] };

    // 2. [L-3] Step-1 direct recoveryCode submission returns usedRecoveryCode & remainingRecoveryCodes
    const directRecLogin = await loginRoute(
      makeOnlineReq("/api/auth/login", {
        method: "POST",
        headers: {
          origin: PUBLIC_ORIGIN,
          "x-forwarded-for": "203.0.113.99",
          "content-type": "application/json",
          cookie: `${CSRF_COOKIE_NAME}=${csrf.csrfNonce}`,
          [CSRF_HEADER_NAME]: csrf.csrfToken,
        },
        body: JSON.stringify({
          username: TEST_USER,
          password: INITIAL_PW,
          recoveryCode: recoveryCodes[0],
        }),
      })
    );
    expect(directRecLogin.status).toBe(200);
    const directRecJson = (await directRecLogin.json()) as {
      ok: boolean;
      usedRecoveryCode: boolean;
      remainingRecoveryCodes: number;
    };
    expect(directRecJson.ok).toBe(true);
    expect(directRecJson.usedRecoveryCode).toBe(true);
    expect(directRecJson.remainingRecoveryCodes).toBe(7);

    // 3. [M-3] 5 failed attempts on /api/auth/totp/disable -> 6th returns 429 + Retry-After
    for (let i = 0; i < 5; i++) {
      const failDisable = await totpDisableRoute(
        makeOnlineReq("/api/auth/totp/disable", {
          method: "POST",
          headers: {
            origin: PUBLIC_ORIGIN,
            "x-forwarded-for": "203.0.113.99",
            "content-type": "application/json",
            cookie: cookie2,
            [CSRF_HEADER_NAME]: csrf.csrfToken,
          },
          body: JSON.stringify({ currentPassword: INITIAL_PW, code: "000000" }),
        })
      );
      expect(failDisable.status).toBe(400);
    }

    const blockedDisable = await totpDisableRoute(
      makeOnlineReq("/api/auth/totp/disable", {
        method: "POST",
        headers: {
          origin: PUBLIC_ORIGIN,
          "x-forwarded-for": "203.0.113.99",
          "content-type": "application/json",
          cookie: cookie2,
          [CSRF_HEADER_NAME]: csrf.csrfToken,
        },
        body: JSON.stringify({ currentPassword: INITIAL_PW, code: recoveryCodes[1] }),
      })
    );
    expect(blockedDisable.status).toBe(429);
    expect(Number(blockedDisable.headers.get("retry-after"))).toBeGreaterThan(0);

    const logs = getDbContext().db.select().from(authAuditLogs).all();
    expect(logs.some((l) => l.eventType === "password_change_rate_limited")).toBe(true);
    expect(logs.some((l) => l.eventType === "totp_disable_rate_limited")).toBe(true);
  });
});
