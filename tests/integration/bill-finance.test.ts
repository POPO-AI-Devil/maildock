import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getCsrfRoute } from "@/app/api/csrf/route";
import { POST as loginRoute } from "@/app/api/auth/login/route";
import { POST as pushFinanceTrackerRoute } from "@/app/api/integrations/finance-tracker/push/route";
import { GET as getMessageBillRoute } from "@/app/api/messages/[id]/bill/route";
import { getDbContext } from "@/db";
import { accounts, messages } from "@/db/schema";
import { SESSION_COOKIE_NAME } from "@/lib/security/auth";
import { encryptSecret } from "@/lib/security/crypto";
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME } from "@/lib/security/http-guard";
import { hashPasswordScrypt } from "@/lib/security/password";
import { createIsolatedTestEnv, type IsolatedTestEnv } from "../helpers/test-env";

const PUBLIC_ORIGIN = "https://mail.example.com";
const TEST_USERNAME = "owner@example.com";
const TEST_PASSWORD = "BillSyncStrongPass#2026";

function makeOnlineReq(
  pathname: string,
  init: { method?: string; headers?: Record<string, string>; body?: string } = {}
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

describe("Bill API Caching, Online Auth/CSRF Gate & finance-tracker Anti-SSRF Integration", () => {
  let env: IsolatedTestEnv;
  let cmbMsgId: string;
  let openaiMsgId: string;
  let normalMsgId: string;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    env = createIsolatedTestEnv("maildock-bill-integ-");
    delete process.env.MAILDOCK_FINANCE_TRACKER_URL;
    delete process.env.MAILDOCK_FINANCE_TRACKER_TOKEN;

    const ctx = getDbContext();
    const accId = crypto.randomUUID();
    const now = Date.now();
    cmbMsgId = crypto.randomUUID();
    openaiMsgId = crypto.randomUUID();
    normalMsgId = crypto.randomUUID();

    ctx.db
      .insert(accounts)
      .values({
        id: accId,
        email: "owner@163.com",
        displayName: "Main 163",
        provider: "163",
        imapHost: "imap.163.com",
        imapPort: 993,
        imapSecurity: "tls",
        smtpHost: "smtp.163.com",
        smtpPort: 465,
        smtpSecurity: "tls",
        username: "owner@163.com",
        encryptedSecret: encryptSecret("auth-code", `account:${accId}:secret`),
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.db
      .insert(messages)
      .values([
        {
          id: cmbMsgId,
          accountId: accId,
          folderRole: "inbox",
          remoteFolder: "INBOX",
          imapUid: 101,
          subject: "招商银行信用卡电子账单-2026年12月",
          fromName: "招商银行信用卡",
          fromAddress: "cc@cmbchina.com",
          textBody: "账单日：2026/12/25\n最后还款日：2027/01/13\n本期应还金额：RMB 3,280.50",
          dateMs: now,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: openaiMsgId,
          accountId: accId,
          folderRole: "inbox",
          remoteFolder: "INBOX",
          imapUid: 102,
          subject: "Your receipt from OpenAI (#8842-AB)",
          fromName: "OpenAI",
          fromAddress: "noreply@tm.openai.com",
          textBody:
            "ChatGPT Plus Subscription (Monthly)\nDate paid: December 25, 2026\nAmount paid: $20.00 USD",
          dateMs: now,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: normalMsgId,
          accountId: accId,
          folderRole: "inbox",
          remoteFolder: "INBOX",
          imapUid: 103,
          subject: "团队周五下午技术评审通知",
          fromName: "Tech Lead",
          fromAddress: "lead@company.com",
          textBody: "请大家准时参加会议，讨论架构演进方案。",
          dateMs: now,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.MAILDOCK_FINANCE_TRACKER_URL;
    delete process.env.MAILDOCK_FINANCE_TRACKER_TOKEN;
    env.cleanup();
  });

  it("parses and caches bills into messages.bill_meta_json, serves JSON/CSV exports, and enforces SSRF/unconfigured guards in local mode", async () => {
    // 1. On-demand parse & DB caching
    const res1 = await getMessageBillRoute(
      new NextRequest(`http://127.0.0.1:3000/api/messages/${cmbMsgId}/bill`, {
        headers: { host: "127.0.0.1:3000" },
      }),
      { params: Promise.resolve({ id: cmbMsgId }) }
    );
    expect(res1.status).toBe(200);
    const body1 = (await res1.json()) as {
      messageId: string;
      bill: Record<string, unknown>;
      financeTrackerConfigured: boolean;
      exports: { json: Record<string, unknown>; csv: string };
    };
    expect(body1.bill.isBill).toBe(true);
    expect(body1.bill.merchant).toBe("招商银行信用卡");
    expect(body1.bill.amount).toBe(3280.5);
    expect(body1.bill.currency).toBe("CNY");
    expect(body1.financeTrackerConfigured).toBe(false);
    expect(body1.exports.json.merchant).toBe("招商银行信用卡");
    expect(body1.exports.csv).toContain("招商银行信用卡,3280.5,CNY,2026-12-25");

    const ctx = getDbContext();
    const cachedRow = ctx.db.select().from(messages).where(eq(messages.id, cmbMsgId)).get();
    expect(cachedRow?.billMetaJson).toBeTruthy();

    // CSV download endpoint
    const csvRes = await getMessageBillRoute(
      new NextRequest(`http://127.0.0.1:3000/api/messages/${cmbMsgId}/bill?download=1&format=csv`, {
        headers: { host: "127.0.0.1:3000" },
      }),
      { params: Promise.resolve({ id: cmbMsgId }) }
    );
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get("content-type")).toContain("text/csv");
    expect(csvRes.headers.get("content-disposition")).toContain(".csv");

    // Non-bill email returns isBill: false
    const normalRes = await getMessageBillRoute(
      new NextRequest(`http://127.0.0.1:3000/api/messages/${normalMsgId}/bill`, {
        headers: { host: "127.0.0.1:3000" },
      }),
      { params: Promise.resolve({ id: normalMsgId }) }
    );
    expect(normalRes.status).toBe(200);
    const normalBody = (await normalRes.json()) as { bill: { isBill: boolean } };
    expect(normalBody.bill.isBill).toBe(false);

    // 2. Obtain CSRF token for mutating push route
    const csrfRes = await getCsrfRoute(
      new NextRequest("http://127.0.0.1:3000/api/csrf", { headers: { host: "127.0.0.1:3000" } })
    );
    const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
    const csrfNonce =
      (csrfRes.headers.get("set-cookie") ?? "").match(new RegExp(`${CSRF_COOKIE_NAME}=([^;]+)`))?.[1] ?? "";

    // 3. Reject any client-supplied URL fields to prevent SSRF
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    process.env.MAILDOCK_FINANCE_TRACKER_URL = "http://127.0.0.1:4199/api/bills/import";

    for (const urlField of ["url", "targetUrl", "webhookUrl", "endpoint", "financeTrackerUrl"]) {
      const ssrfAttempt = await pushFinanceTrackerRoute(
        new NextRequest("http://127.0.0.1:3000/api/integrations/finance-tracker/push", {
          method: "POST",
          headers: {
            host: "127.0.0.1:3000",
            origin: "http://127.0.0.1:3000",
            "content-type": "application/json",
            cookie: `${CSRF_COOKIE_NAME}=${csrfNonce}`,
            [CSRF_HEADER_NAME]: csrfToken,
          },
          body: JSON.stringify({
            messageId: openaiMsgId,
            confirm: true,
            [urlField]: "http://169.254.169.254/latest/meta-data",
          }),
        })
      );
      expect(ssrfAttempt.status).toBe(400);
      expect(fetchSpy).not.toHaveBeenCalled();
    }

    // 4. Reject missing confirm: true
    const noConfirmRes = await pushFinanceTrackerRoute(
      new NextRequest("http://127.0.0.1:3000/api/integrations/finance-tracker/push", {
        method: "POST",
        headers: {
          host: "127.0.0.1:3000",
          origin: "http://127.0.0.1:3000",
          "content-type": "application/json",
          cookie: `${CSRF_COOKIE_NAME}=${csrfNonce}`,
          [CSRF_HEADER_NAME]: csrfToken,
        },
        body: JSON.stringify({ messageId: openaiMsgId }),
      })
    );
    expect(noConfirmRes.status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();

    // 5. Unconfigured MAILDOCK_FINANCE_TRACKER_URL returns clear 503 guidance
    delete process.env.MAILDOCK_FINANCE_TRACKER_URL;
    const unconfiguredRes = await pushFinanceTrackerRoute(
      new NextRequest("http://127.0.0.1:3000/api/integrations/finance-tracker/push", {
        method: "POST",
        headers: {
          host: "127.0.0.1:3000",
          origin: "http://127.0.0.1:3000",
          "content-type": "application/json",
          cookie: `${CSRF_COOKIE_NAME}=${csrfNonce}`,
          [CSRF_HEADER_NAME]: csrfToken,
        },
        body: JSON.stringify({ messageId: openaiMsgId, confirm: true }),
      })
    );
    expect(unconfiguredRes.status).toBe(503);
    const uncfgJson = (await unconfiguredRes.json()) as { code: string; error: string };
    expect(uncfgJson.code).toBe("FINANCE_TRACKER_NOT_CONFIGURED");
    expect(uncfgJson.error).toContain("JSON");
    expect(fetchSpy).not.toHaveBeenCalled();

    // 6. Invalid SSRF env URL is blocked without calling fetch
    process.env.MAILDOCK_FINANCE_TRACKER_URL = "http://169.254.169.254/latest/meta-data";
    const blockedEnvRes = await pushFinanceTrackerRoute(
      new NextRequest("http://127.0.0.1:3000/api/integrations/finance-tracker/push", {
        method: "POST",
        headers: {
          host: "127.0.0.1:3000",
          origin: "http://127.0.0.1:3000",
          "content-type": "application/json",
          cookie: `${CSRF_COOKIE_NAME}=${csrfNonce}`,
          [CSRF_HEADER_NAME]: csrfToken,
        },
        body: JSON.stringify({ messageId: openaiMsgId, confirm: true }),
      })
    );
    expect(blockedEnvRes.status).toBe(503);
    expect(fetchSpy).not.toHaveBeenCalled();

    // 7. Valid host-configured loopback target succeeds with redirect: "manual" and releases response body
    process.env.MAILDOCK_FINANCE_TRACKER_URL = "http://127.0.0.1:4199/api/bills/import";
    const okRes = new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
    const okCancelSpy = vi.spyOn(okRes.body!, "cancel");
    fetchSpy.mockResolvedValueOnce(okRes);

    const pushOkRes = await pushFinanceTrackerRoute(
      new NextRequest("http://127.0.0.1:3000/api/integrations/finance-tracker/push", {
        method: "POST",
        headers: {
          host: "127.0.0.1:3000",
          origin: "http://127.0.0.1:3000",
          "content-type": "application/json",
          cookie: `${CSRF_COOKIE_NAME}=${csrfNonce}`,
          [CSRF_HEADER_NAME]: csrfToken,
        },
        body: JSON.stringify({ messageId: openaiMsgId, confirm: true }),
      })
    );
    expect(pushOkRes.status).toBe(200);
    expect(okCancelSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(calledUrl).toBe("http://127.0.0.1:4199/api/bills/import");
    expect(calledInit.redirect).toBe("manual");
    const sentPayload = JSON.parse(String(calledInit.body)) as Record<string, unknown>;
    expect(sentPayload.merchant).toBe("OpenAI");
    expect(sentPayload.amount).toBe(20);
    expect(sentPayload.currency).toBe("USD");
    expect(sentPayload.isSubscription).toBe(true);
    expect(sentPayload.billingCycle).toBe("monthly");

    // 8. Upstream redirect (302) is blocked, never followed, and cancels body if present
    const redirRes = new Response("redirecting", {
      status: 302,
      headers: { location: "http://169.254.169.254/steal" },
    });
    const redirCancelSpy = vi.spyOn(redirRes.body!, "cancel");
    fetchSpy.mockResolvedValueOnce(redirRes);
    const redirectRes = await pushFinanceTrackerRoute(
      new NextRequest("http://127.0.0.1:3000/api/integrations/finance-tracker/push", {
        method: "POST",
        headers: {
          host: "127.0.0.1:3000",
          origin: "http://127.0.0.1:3000",
          "content-type": "application/json",
          cookie: `${CSRF_COOKIE_NAME}=${csrfNonce}`,
          [CSRF_HEADER_NAME]: csrfToken,
        },
        body: JSON.stringify({ messageId: openaiMsgId, confirm: true }),
      })
    );
    expect(redirectRes.status).toBe(502);
    expect(redirCancelSpy).toHaveBeenCalledTimes(1);

    // 9. Upstream non-OK (500) cancels response body cleanly
    const errRes = new Response("upstream error", { status: 500 });
    const errCancelSpy = vi.spyOn(errRes.body!, "cancel");
    fetchSpy.mockResolvedValueOnce(errRes);
    const errPushRes = await pushFinanceTrackerRoute(
      new NextRequest("http://127.0.0.1:3000/api/integrations/finance-tracker/push", {
        method: "POST",
        headers: {
          host: "127.0.0.1:3000",
          origin: "http://127.0.0.1:3000",
          "content-type": "application/json",
          cookie: `${CSRF_COOKIE_NAME}=${csrfNonce}`,
          [CSRF_HEADER_NAME]: csrfToken,
        },
        body: JSON.stringify({ messageId: openaiMsgId, confirm: true }),
      })
    );
    expect(errPushRes.status).toBe(502);
    expect(errCancelSpy).toHaveBeenCalledTimes(1);
  });

  it("enforces online-mode authentication and CSRF on bill and finance-tracker routes", async () => {
    process.env.MAILDOCK_MODE = "online";
    process.env.MAILDOCK_TRUST_PROXY = "true";
    process.env.MAILDOCK_PUBLIC_ORIGIN = PUBLIC_ORIGIN;
    process.env.MAILDOCK_AUTH_USERNAME = TEST_USERNAME;
    process.env.MAILDOCK_AUTH_PASSWORD_HASH = hashPasswordScrypt(TEST_PASSWORD);
    process.env.MAILDOCK_FINANCE_TRACKER_URL = "https://finance.example.com/api/import";

    // Unauthenticated GET /api/messages/[id]/bill -> 401
    expect(
      (
        await getMessageBillRoute(makeOnlineReq(`/api/messages/${cmbMsgId}/bill`), {
          params: Promise.resolve({ id: cmbMsgId }),
        })
      ).status
    ).toBe(401);

    // Unauthenticated POST /api/integrations/finance-tracker/push -> 401
    expect(
      (
        await pushFinanceTrackerRoute(
          makeOnlineReq("/api/integrations/finance-tracker/push", {
            method: "POST",
            headers: { origin: PUBLIC_ORIGIN, "content-type": "application/json" },
            body: JSON.stringify({ messageId: cmbMsgId, confirm: true }),
          })
        )
      ).status
    ).toBe(401);

    // Sign in
    const csrfRes = await getCsrfRoute(makeOnlineReq("/api/csrf"));
    const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
    const csrfNonce =
      (csrfRes.headers.get("set-cookie") ?? "").match(new RegExp(`${CSRF_COOKIE_NAME}=([^;]+)`))?.[1] ?? "";

    const loginRes = await loginRoute(
      makeOnlineReq("/api/auth/login", {
        method: "POST",
        headers: {
          origin: PUBLIC_ORIGIN,
          "content-type": "application/json",
          cookie: `${CSRF_COOKIE_NAME}=${csrfNonce}`,
          [CSRF_HEADER_NAME]: csrfToken,
        },
        body: JSON.stringify({ username: TEST_USERNAME, password: TEST_PASSWORD }),
      })
    );
    expect(loginRes.status).toBe(200);
    const sessionToken =
      (loginRes.headers.get("set-cookie") ?? "").match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`))?.[1] ?? "";
    const authCookies = `${CSRF_COOKIE_NAME}=${csrfNonce}; ${SESSION_COOKIE_NAME}=${sessionToken}`;

    // Authenticated without CSRF -> 403
    expect(
      (
        await pushFinanceTrackerRoute(
          makeOnlineReq("/api/integrations/finance-tracker/push", {
            method: "POST",
            headers: {
              origin: PUBLIC_ORIGIN,
              "content-type": "application/json",
              cookie: authCookies,
            },
            body: JSON.stringify({ messageId: cmbMsgId, confirm: true }),
          })
        )
      ).status
    ).toBe(403);

    // Authenticated GET /api/messages/[id]/bill -> 200
    const billRes = await getMessageBillRoute(
      makeOnlineReq(`/api/messages/${cmbMsgId}/bill`, {
        headers: { cookie: authCookies },
      }),
      { params: Promise.resolve({ id: cmbMsgId }) }
    );
    expect(billRes.status).toBe(200);

    // Authenticated + CSRF POST -> 200
    const fetchSpy = vi.fn().mockResolvedValueOnce(new Response("{}", { status: 200 }));
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const pushRes = await pushFinanceTrackerRoute(
      makeOnlineReq("/api/integrations/finance-tracker/push", {
        method: "POST",
        headers: {
          origin: PUBLIC_ORIGIN,
          "content-type": "application/json",
          cookie: authCookies,
          [CSRF_HEADER_NAME]: csrfToken,
        },
        body: JSON.stringify({ messageId: cmbMsgId, confirm: true }),
      })
    );
    expect(pushRes.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
