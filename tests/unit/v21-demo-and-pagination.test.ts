import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DELETE as deleteAccountRoute, PATCH as patchAccountRoute } from "@/app/api/accounts/[id]/route";
import { POST as createAccountRoute } from "@/app/api/accounts/route";
import { POST as syncAccountRoute } from "@/app/api/accounts/[id]/sync/route";
import { POST as testAccountRoute } from "@/app/api/accounts/[id]/test/route";
import { GET as demoStatusRoute } from "@/app/api/demo/status/route";
import { DELETE as deleteMessageRoute, PATCH as patchMessageRoute } from "@/app/api/messages/[id]/route";
import { GET as listMessagesRoute } from "@/app/api/messages/route";
import { POST as sendMessageRoute } from "@/app/api/messages/send/route";
import { GET as oauthCallbackRoute } from "@/app/api/oauth/[provider]/callback/route";
import { GET as oauthStartRoute } from "@/app/api/oauth/[provider]/start/route";
import { POST as scheduledSendProcessRoute } from "@/app/api/scheduled-sends/process/route";
import { POST as scheduledSendCreateRoute } from "@/app/api/scheduled-sends/route";
import { PATCH as patchSyncSettingsRoute } from "@/app/api/settings/sync/route";
import { POST as syncAllRoute } from "@/app/api/sync/route";
import { closeDbContext, getDbContext } from "@/db";
import { accounts, attachments, messages } from "@/db/schema";
import { searchMessageIdsFts } from "@/db/search";
import {
  DEFAULT_MESSAGES_PAGE_SIZE,
  fetchMessagesApi,
  mergePaginatedMessages,
  type ClientMessageSummary,
} from "@/lib/client/api";
import { I18N_DICTIONARY } from "@/lib/client/i18n";
import { createPaginationRequestCoordinator } from "@/lib/client/pagination-coordinator";
import { isDemoMode } from "@/lib/demo-mode";
import { DEMO_ACCOUNTS_COUNT, DEMO_MESSAGES_COUNT, seedDemoDatabase } from "@/lib/demo-seed";
import { getMessageDetail, getPreviewableAttachment, listMessages } from "@/lib/mail/message-service";
import {
  runScheduledSendTick,
  runScheduledSyncTick,
  startSyncScheduler,
} from "@/lib/mail/sync-scheduler";
import { getStoragePaths } from "@/lib/security/config-isolation";
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME, generateCsrfPair } from "@/lib/security/http-guard";
import { createIsolatedTestEnv, type IsolatedTestEnv } from "../helpers/test-env";

function buildLocalAuthedRequest(
  urlPath: string,
  options: { method?: string; body?: unknown } = {}
): NextRequest {
  const method = options.method ?? "GET";
  const headers = new Headers({
    host: "127.0.0.1:3000",
    origin: "http://127.0.0.1:3000",
  });

  if (method !== "GET" && method !== "HEAD") {
    const { nonce, token } = generateCsrfPair();
    headers.set("cookie", `${CSRF_COOKIE_NAME}=${nonce}`);
    headers.set(CSRF_HEADER_NAME, token);
  }

  let bodyStr: string | undefined;
  if (options.body !== undefined) {
    headers.set("content-type", "application/json");
    bodyStr = JSON.stringify(options.body);
  }

  return new NextRequest(`http://127.0.0.1:3000${urlPath}`, {
    method,
    headers,
    ...(bodyStr !== undefined ? { body: bodyStr } : {}),
  });
}

function makeSummary(id: string, subject: string): ClientMessageSummary {
  return {
    id,
    accountId: "demo-acc-163",
    accountEmail: "demo@163.com",
    accountDisplayName: "163 Demo",
    accountProvider: "163",
    accountBadgeColor: "emerald",
    folderRole: "inbox",
    remoteFolder: "INBOX",
    subject,
    fromName: "Sender",
    fromAddress: "sender@example.com",
    to: [{ name: "Demo", address: "demo@163.com" }],
    snippet: subject,
    isRead: false,
    isStarred: false,
    isArchived: false,
    hasAttachments: false,
    snoozedUntil: null,
    customFolder: null,
    listUnsubscribeUrl: null,
    dateMs: Date.now(),
  };
}

describe("Maildock v2.1: Pagination, Demo Sandbox Seed & Guards, and Bilingual i18n Symmetry", () => {
  let env: IsolatedTestEnv;

  beforeEach(() => {
    env = createIsolatedTestEnv("maildock-v21-test-");
    delete process.env.MAILDOCK_DEMO;
  });

  afterEach(() => {
    delete process.env.MAILDOCK_DEMO;
    vi.restoreAllMocks();
    env.cleanup();
  });

  it("passes limit & offset query parameters in fetchMessagesApi and deduplicates paginated merges by id", async () => {
    const capturedUrls: string[] = [];
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      capturedUrls.push(String(input));
      return new Response(
        JSON.stringify({
          total: 120,
          unreadInboxCount: 12,
          folderCounts: {
            inboxUnread: 12,
            starred: 3,
            drafts: 1,
            sent: 5,
            archive: 4,
            trash: 2,
            snoozed: 0,
          },
          customFolders: [],
          groupBy: "message",
          messages: [makeSummary("msg-51", "Page 2 first item")],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    await fetchMessagesApi({ folder: "inbox" });
    await fetchMessagesApi({ folder: "junk", groupBy: "message", limit: 25, offset: 50 });
    await fetchMessagesApi({ q: "OpenAI", limit: 200, offset: -10 });

    expect(fetchMock).toHaveBeenCalledTimes(3);

    const url1 = new URL(capturedUrls[0]!, "http://127.0.0.1:3000");
    expect(url1.pathname).toBe("/api/messages");
    expect(url1.searchParams.get("folder")).toBe("inbox");
    expect(url1.searchParams.get("limit")).toBe(String(DEFAULT_MESSAGES_PAGE_SIZE));
    expect(url1.searchParams.get("offset")).toBe("0");

    const url2 = new URL(capturedUrls[1]!, "http://127.0.0.1:3000");
    expect(url2.searchParams.get("folder")).toBe("junk");
    expect(url2.searchParams.get("limit")).toBe("25");
    expect(url2.searchParams.get("offset")).toBe("50");

    const url3 = new URL(capturedUrls[2]!, "http://127.0.0.1:3000");
    expect(url3.searchParams.get("q")).toBe("OpenAI");
    expect(url3.searchParams.get("limit")).toBe("100");
    expect(url3.searchParams.get("offset")).toBe("0");

    // Verify deduplication across overlapping pages (e.g. new email arrived between page 1 & page 2)
    const page1 = [makeSummary("m1", "First"), makeSummary("m2", "Second"), makeSummary("m3", "Third")];
    const page2 = [makeSummary("m3", "Third duplicate"), makeSummary("m4", "Fourth"), makeSummary("m4", "Dup in same page")];
    const merged = mergePaginatedMessages(page1, page2);

    expect(merged.map((m) => m.id)).toEqual(["m1", "m2", "m3", "m4"]);
    expect(merged[2]?.subject).toBe("Third");

    // Verify end-to-end backend pagination past 50 messages via GET /api/messages
    const ctx = getDbContext();
    const now = Date.now();
    ctx.db
      .insert(accounts)
      .values({
        id: "acc-page",
        email: "page@163.com",
        displayName: "Page Test",
        provider: "163",
        imapHost: "imap.163.com",
        imapPort: 993,
        imapSecurity: "tls",
        smtpHost: "smtp.163.com",
        smtpPort: 465,
        smtpSecurity: "tls",
        username: "page@163.com",
        encryptedSecret: "placeholder",
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.sqlite.transaction(() => {
      for (let i = 1; i <= 65; i++) {
        ctx.db
          .insert(messages)
          .values({
            id: `p-msg-${i}`,
            accountId: "acc-page",
            folderRole: "inbox",
            remoteFolder: "INBOX",
            imapUid: i,
            subject: `Paginated message #${i}`,
            fromName: "Bot",
            fromAddress: "bot@example.com",
            snippet: `Body #${i}`,
            textBody: `Body #${i}`,
            dateMs: now - (70 - i) * 1000,
            createdAt: now - (70 - i) * 1000,
            updatedAt: now,
          })
          .run();
      }
    })();

    const res1 = await listMessagesRoute(
      buildLocalAuthedRequest("/api/messages?folder=inbox&groupBy=message&limit=50&offset=0")
    );
    const data1 = (await res1.json()) as { total: number; messages: ClientMessageSummary[] };
    expect(res1.status).toBe(200);
    expect(data1.total).toBe(65);
    expect(data1.messages).toHaveLength(50);

    const res2 = await listMessagesRoute(
      buildLocalAuthedRequest("/api/messages?folder=inbox&groupBy=message&limit=50&offset=50")
    );
    const data2 = (await res2.json()) as { total: number; messages: ClientMessageSummary[] };
    expect(res2.status).toBe(200);
    expect(data2.total).toBe(65);
    expect(data2.messages).toHaveLength(15);

    const combined = mergePaginatedMessages(data1.messages, data2.messages);
    expect(combined).toHaveLength(65);
  });

  it("idempotently seeds 3 accounts and 16 bilingual demo messages with working FTS5 search, bills, ICS, junk, and preview attachments", () => {
    expect(isDemoMode()).toBe(false);

    // Non-demo boot leaves database completely empty
    const emptyCtx = getDbContext();
    expect(emptyCtx.db.select().from(accounts).all()).toHaveLength(0);
    expect(emptyCtx.db.select().from(messages).all()).toHaveLength(0);

    // Explicit seedDemoDatabase populates 3 accounts and 16 messages
    const firstRun = seedDemoDatabase(emptyCtx);
    expect(firstRun).toEqual({
      seeded: true,
      accountsInserted: DEMO_ACCOUNTS_COUNT,
      messagesInserted: DEMO_MESSAGES_COUNT,
    });

    const accRows = emptyCtx.db.select().from(accounts).all();
    const msgRows = emptyCtx.db.select().from(messages).all();
    expect(accRows).toHaveLength(3);
    expect(accRows.map((a) => a.email).sort()).toEqual([
      "88886666@qq.com",
      "demo.user@gmail.com",
      "demo@163.com",
    ]);
    expect(msgRows).toHaveLength(16);
    // [Critical-2] All demo messages must have imapUid === null so local SQLite mutations never trigger IMAP
    expect(msgRows.every((m) => m.imapUid === null)).toBe(true);

    // Idempotent second call must not insert duplicates
    const secondRun = seedDemoDatabase(emptyCtx);
    expect(secondRun).toEqual({
      seeded: false,
      accountsInserted: 0,
      messagesInserted: 0,
    });
    expect(emptyCtx.db.select().from(accounts).all()).toHaveLength(3);
    expect(emptyCtx.db.select().from(messages).all()).toHaveLength(16);

    // Also test automatic seeding on getDbContext() when MAILDOCK_DEMO=1
    closeDbContext();
    process.env.MAILDOCK_DEMO = "1";
    expect(isDemoMode()).toBe(true);
    const demoCtx = getDbContext();
    expect(demoCtx.db.select().from(accounts).all()).toHaveLength(3);
    expect(demoCtx.db.select().from(messages).all()).toHaveLength(16);

    // Verify FTS5 Chinese & English search
    const zhBillHits = searchMessageIdsFts(demoCtx, { query: "招商银行" });
    expect(zhBillHits.hits.map((h) => h.id)).toContain("demo-msg-05");

    const enOpenAiHits = searchMessageIdsFts(demoCtx, { query: "OpenAI" });
    expect(enOpenAiHits.hits.map((h) => h.id)).toContain("demo-msg-06");

    const enArchHits = searchMessageIdsFts(demoCtx, { query: "Architecture" });
    expect(enArchHits.hits.map((h) => h.id)).toContain("demo-msg-07");

    // Verify folder coverage including Junk, Archive, Drafts, Sent, Trash, Starred, and 3-msg Thread
    const junkList = listMessages({ folder: "junk", groupBy: "message" });
    expect(junkList.total).toBe(1);
    expect(junkList.messages[0]?.id).toBe("demo-msg-15");

    const inboxThreads = listMessages({ folder: "inbox", groupBy: "thread" });
    const releaseThread = inboxThreads.threads?.find((t) => t.threadId === "demo-thread-v21-release");
    expect(releaseThread?.messageCount).toBe(3);

    // Verify tracking pixel remote image blocking on demo-msg-08
    const trackerDetail = getMessageDetail("demo-msg-08", { allowRemoteImages: false });
    expect(trackerDetail?.blockedRemoteCount).toBeGreaterThanOrEqual(2);

    // Verify ICS calendar invite card on demo-msg-07
    const icsDetail = getMessageDetail("demo-msg-07");
    expect(icsDetail?.ics?.summary).toContain("Q1 Architecture Review");
    expect(icsDetail?.icsAttachmentId).toBe("demo-att-ics-01");

    // Verify PDF & PNG attachments exist on disk and pass strict sandbox preview validation
    const attRows = demoCtx.db.select().from(attachments).all();
    expect(attRows.length).toBeGreaterThanOrEqual(3);
    const { attachmentsDir } = getStoragePaths();
    expect(fs.existsSync(path.join(attachmentsDir, "demo-maildock-architecture.pdf"))).toBe(true);
    expect(fs.existsSync(path.join(attachmentsDir, "demo-maildock-preview.png"))).toBe(true);

    const pdfPreview = getPreviewableAttachment("demo-msg-09", "demo-att-pdf-01");
    expect(pdfPreview.mimeType).toBe("application/pdf");
    const pngPreview = getPreviewableAttachment("demo-msg-09", "demo-att-png-01");
    expect(pngPreview.mimeType).toBe("image/png");
  });

  it("blocks external network & mutating mail routes in Demo mode with 403 demoMode:true and exposes clean /api/demo/status", async () => {
    // Status endpoint when demo mode is OFF
    const offRes = await demoStatusRoute(buildLocalAuthedRequest("/api/demo/status"));
    expect(offRes.status).toBe(200);
    const offBody = (await offRes.json()) as Record<string, unknown>;
    expect(offBody).toEqual({ demoMode: false });

    // Enable Demo Mode
    process.env.MAILDOCK_DEMO = "true";
    expect(isDemoMode()).toBe(true);

    // Status endpoint when demo mode is ON (only returns { demoMode: true }, no secrets/paths)
    const onRes = await demoStatusRoute(buildLocalAuthedRequest("/api/demo/status"));
    expect(onRes.status).toBe(200);
    const onBody = (await onRes.json()) as Record<string, unknown>;
    expect(onBody).toEqual({ demoMode: true });

    // Seed demo DB
    getDbContext();

    // Spy on global fetch to guarantee zero external network requests are attempted
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    // 1. POST /api/accounts blocked
    const createRes = await createAccountRoute(
      buildLocalAuthedRequest("/api/accounts", {
        method: "POST",
        body: {
          provider: "163",
          email: "new@163.com",
          secret: "fake-auth-code",
          verifyConnection: true,
        },
      })
    );
    expect(createRes.status).toBe(403);
    expect(await createRes.json()).toMatchObject({ demoMode: true, code: "DEMO_MODE_READONLY" });

    // 2. POST /api/accounts/[id]/sync blocked
    const syncRes = await syncAccountRoute(
      buildLocalAuthedRequest("/api/accounts/demo-acc-163/sync", { method: "POST" }),
      { params: Promise.resolve({ id: "demo-acc-163" }) }
    );
    expect(syncRes.status).toBe(403);
    expect(await syncRes.json()).toMatchObject({ demoMode: true, code: "DEMO_MODE_READONLY" });

    // 3. POST /api/accounts/[id]/test blocked
    const testRes = await testAccountRoute(
      buildLocalAuthedRequest("/api/accounts/demo-acc-163/test", { method: "POST" }),
      { params: Promise.resolve({ id: "demo-acc-163" }) }
    );
    expect(testRes.status).toBe(403);
    expect(await testRes.json()).toMatchObject({ demoMode: true, code: "DEMO_MODE_READONLY" });

    // 4. POST /api/messages/send blocked
    const sendRes = await sendMessageRoute(
      buildLocalAuthedRequest("/api/messages/send", {
        method: "POST",
        body: {
          accountId: "demo-acc-163",
          to: ["recipient@example.com"],
          subject: "Should be blocked",
          textBody: "Demo mode must block outbound SMTP.",
        },
      })
    );
    expect(sendRes.status).toBe(403);
    expect(await sendRes.json()).toMatchObject({ demoMode: true, code: "DEMO_MODE_READONLY" });

    // 5. GET /api/oauth/[provider]/start blocked for gmail & outlook
    const oauthGmailRes = await oauthStartRoute(
      buildLocalAuthedRequest("/api/oauth/gmail/start"),
      { params: Promise.resolve({ provider: "gmail" }) }
    );
    expect(oauthGmailRes.status).toBe(403);
    expect(await oauthGmailRes.json()).toMatchObject({ demoMode: true, code: "DEMO_MODE_READONLY" });

    const oauthOutlookRes = await oauthStartRoute(
      buildLocalAuthedRequest("/api/oauth/outlook/start"),
      { params: Promise.resolve({ provider: "outlook" }) }
    );
    expect(oauthOutlookRes.status).toBe(403);
    expect(await oauthOutlookRes.json()).toMatchObject({
      demoMode: true,
      code: "DEMO_MODE_READONLY",
    });

    // 6. POST /api/sync & scheduled-sends blocked
    const syncAllRes = await syncAllRoute(
      buildLocalAuthedRequest("/api/sync", { method: "POST" })
    );
    expect(syncAllRes.status).toBe(403);
    expect(await syncAllRes.json()).toMatchObject({ demoMode: true, code: "DEMO_MODE_READONLY" });

    const schedCreateRes = await scheduledSendCreateRoute(
      buildLocalAuthedRequest("/api/scheduled-sends", { method: "POST", body: {} })
    );
    expect(schedCreateRes.status).toBe(403);
    expect(await schedCreateRes.json()).toMatchObject({
      demoMode: true,
      code: "DEMO_MODE_READONLY",
    });

    const schedProcRes = await scheduledSendProcessRoute(
      buildLocalAuthedRequest("/api/scheduled-sends/process", { method: "POST" })
    );
    expect(schedProcRes.status).toBe(403);
    expect(await schedProcRes.json()).toMatchObject({ demoMode: true, code: "DEMO_MODE_READONLY" });

    // 7. [Critical-1] PATCH & DELETE /api/accounts/[id] blocked, preserving demo accounts untouched
    const patchAccRes = await patchAccountRoute(
      buildLocalAuthedRequest("/api/accounts/demo-acc-163", {
        method: "PATCH",
        body: { imapHost: "evil.example.com", secret: "attacker-secret" },
      }),
      { params: Promise.resolve({ id: "demo-acc-163" }) }
    );
    expect(patchAccRes.status).toBe(403);
    expect(await patchAccRes.json()).toMatchObject({ demoMode: true, code: "DEMO_MODE_READONLY" });

    const delAccRes = await deleteAccountRoute(
      buildLocalAuthedRequest("/api/accounts/demo-acc-163", { method: "DELETE" }),
      { params: Promise.resolve({ id: "demo-acc-163" }) }
    );
    expect(delAccRes.status).toBe(403);
    expect(await delAccRes.json()).toMatchObject({ demoMode: true, code: "DEMO_MODE_READONLY" });
    expect(getDbContext().db.select().from(accounts).all()).toHaveLength(3);

    // 8. [Critical-1] PATCH /api/settings/sync blocked & scheduler functions short-circuit in Demo mode
    const patchSyncRes = await patchSyncSettingsRoute(
      buildLocalAuthedRequest("/api/settings/sync", {
        method: "PATCH",
        body: { syncIntervalMinutes: 1 },
      })
    );
    expect(patchSyncRes.status).toBe(403);
    expect(await patchSyncRes.json()).toMatchObject({ demoMode: true, code: "DEMO_MODE_READONLY" });

    const schedStatus = startSyncScheduler({ forceStartInTest: true });
    expect(schedStatus.running).toBe(false);
    const syncSpy = vi.fn();
    const tickRes = await runScheduledSyncTick({ syncAccountFn: syncSpy });
    expect(tickRes.skipped).toBe(true);
    expect(syncSpy).not.toHaveBeenCalled();
    const processSpy = vi.fn();
    const sendTickRes = await runScheduledSendTick({ processFn: processSpy });
    expect(sendTickRes).toEqual({ processed: 0, sent: 0, failed: 0 });
    expect(processSpy).not.toHaveBeenCalled();

    // 9. [High-1] GET /api/oauth/[provider]/callback blocked for gmail & outlook
    const oauthCbGmail = await oauthCallbackRoute(
      buildLocalAuthedRequest("/api/oauth/gmail/callback?code=fake&state=fake"),
      { params: Promise.resolve({ provider: "gmail" }) }
    );
    expect(oauthCbGmail.status).toBe(403);
    expect(await oauthCbGmail.json()).toMatchObject({ demoMode: true, code: "DEMO_MODE_READONLY" });

    const oauthCbOutlook = await oauthCallbackRoute(
      buildLocalAuthedRequest("/api/oauth/outlook/callback?code=fake&state=fake"),
      { params: Promise.resolve({ provider: "outlook" }) }
    );
    expect(oauthCbOutlook.status).toBe(403);
    expect(await oauthCbOutlook.json()).toMatchObject({
      demoMode: true,
      code: "DEMO_MODE_READONLY",
    });

    // 10. [Critical-2] Local SQLite message mutations (read / star / archive / trash) work smoothly on demo messages
    const patchReadRes = await patchMessageRoute(
      buildLocalAuthedRequest("/api/messages/demo-msg-01", {
        method: "PATCH",
        body: { isRead: true, isStarred: false },
      }),
      { params: Promise.resolve({ id: "demo-msg-01" }) }
    );
    expect(patchReadRes.status).toBe(200);
    const updatedMsg01 = getMessageDetail("demo-msg-01");
    expect(updatedMsg01?.isRead).toBe(true);
    expect(updatedMsg01?.isStarred).toBe(false);

    const patchArchiveRes = await patchMessageRoute(
      buildLocalAuthedRequest("/api/messages/demo-msg-05", {
        method: "PATCH",
        body: { archive: true },
      }),
      { params: Promise.resolve({ id: "demo-msg-05" }) }
    );
    expect(patchArchiveRes.status).toBe(200);
    expect(getMessageDetail("demo-msg-05")?.folderRole).toBe("archive");

    const delMsgRes = await deleteMessageRoute(
      buildLocalAuthedRequest("/api/messages/demo-msg-10", { method: "DELETE" }),
      { params: Promise.resolve({ id: "demo-msg-10" }) }
    );
    expect(delMsgRes.status).toBe(200);
    expect(getMessageDetail("demo-msg-10")?.folderRole).toBe("trash");

    // Zero outbound HTTP calls attempted
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("prevents pagination refresh/loadMore race conditions and lock deadlocks across overlapping requests and aborts", () => {
    const coord = createPaginationRequestCoordinator();

    // 1. Overlapping refreshes (e.g. useEffect interrupted by imperative loadMessages) never deadlock
    const effectRefresh = coord.beginRefresh();
    expect(coord.isRefreshing()).toBe(true);
    expect(coord.beginLoadMore()).toBeNull(); // blocked while refresh is active

    const manualRefresh = coord.beginRefresh();
    expect(effectRefresh.signal.aborted).toBe(true);
    expect(effectRefresh.isCurrent()).toBe(false);
    expect(manualRefresh.isCurrent()).toBe(true);
    expect(coord.isRefreshing()).toBe(true);

    // Finishing the superseded effect refresh must NOT release manualRefresh's lock
    effectRefresh.finish();
    expect(coord.isRefreshing()).toBe(true);
    expect(coord.beginLoadMore()).toBeNull();

    // Finishing manualRefresh releases the refresh lock cleanly, unblocking loadMore
    manualRefresh.finish();
    expect(coord.isRefreshing()).toBe(false);

    // 2. LoadMore starts cleanly, blocks duplicate concurrent loadMore, and gets aborted if refresh fires
    const loadMore1 = coord.beginLoadMore();
    expect(loadMore1).not.toBeNull();
    expect(coord.isLoadingMore()).toBe(true);
    expect(coord.beginLoadMore()).toBeNull(); // duplicate loadMore blocked

    const folderSwitchRefresh = coord.beginRefresh();
    expect(loadMore1!.signal.aborted).toBe(true);
    expect(loadMore1!.isCurrent()).toBe(false);
    expect(coord.isLoadingMore()).toBe(false);
    expect(coord.isRefreshing()).toBe(true);

    // Stale loadMore finishing after abort does not disturb the new refresh
    loadMore1!.finish();
    expect(coord.isRefreshing()).toBe(true);
    expect(folderSwitchRefresh.isCurrent()).toBe(true);

    // Even if refresh fails/aborts, finish() guarantees 100% lock release
    folderSwitchRefresh.finish();
    expect(coord.isRefreshing()).toBe(false);
    expect(coord.isLoadingMore()).toBe(false);

    // Subsequent loadMore works and releases cleanly on finish()
    const loadMore2 = coord.beginLoadMore();
    expect(loadMore2).not.toBeNull();
    expect(loadMore2!.isCurrent()).toBe(true);
    loadMore2!.finish();
    expect(coord.isLoadingMore()).toBe(false);

    // Verify collapsed DEMO pill meets 44x44 mobile touch target in MaildockWorkspace.tsx
    const workspaceSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/MaildockWorkspace.tsx"),
      "utf8"
    );
    expect(workspaceSrc).toContain("md-hit-target inline-flex min-h-[44px] min-w-[44px]");
  });

  it("maintains 100% symmetric zh-CN and en i18n keys including junk, pagination, OAuth2 wizard, and demo banner", () => {
    const zhKeys = Object.keys(I18N_DICTIONARY["zh-CN"]).sort();
    const enKeys = Object.keys(I18N_DICTIONARY.en).sort();
    expect(zhKeys).toEqual(enKeys);

    const requiredNewKeys = [
      "workspace.folder.junk",
      "workspace.demoBannerBadge",
      "workspace.demoBannerText",
      "workspace.demoBannerCollapse",
      "workspace.demoBannerExpand",
      "list.loadMore",
      "list.loadingMore",
      "list.shownPrefix",
      "list.allShownPrefix",
      "list.loadOlderTitle",
      "wizard.oauthTitleGoogle",
      "wizard.oauthTitleMicrosoft",
      "wizard.oauthBtnGoogle",
      "wizard.oauthBtnMicrosoft",
      "wizard.oauthUnconfiguredDesc",
      "wizard.oauthOutlookNotice",
      "wizard.oauthDemoBlocked",
    ] as const;

    for (const key of requiredNewKeys) {
      expect(I18N_DICTIONARY["zh-CN"][key].trim().length).toBeGreaterThan(0);
      expect(I18N_DICTIONARY.en[key].trim().length).toBeGreaterThan(0);
    }
  });
});
