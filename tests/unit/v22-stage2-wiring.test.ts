import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as batchMessagesRoute } from "@/app/api/messages/batch/route";
import { GET as getMessagesRoute } from "@/app/api/messages/route";
import {
  GET as getPreferencesRoute,
  PATCH as patchPreferencesRoute,
} from "@/app/api/settings/preferences/route";
import { MAX_DRAGGED_MESSAGE_IDS } from "@/components/MessageListPane";
import { getDbContext } from "@/db";
import { messages } from "@/db/schema";
import { upsertMessageFts } from "@/db/search";
import { batchMessagesApi } from "@/lib/client/api";
import { I18N_DICTIONARY } from "@/lib/client/i18n";
import {
  extractSearchChips,
  parseStructuredSearchQuery,
  removeSearchChip,
} from "@/lib/client/search-query";
import {
  NOTIFY_PREFS_CHANGE_EVENT,
  updateRealtimeNotificationPreferencesApi,
} from "@/lib/client/v22-notify-api";
import { createAccount } from "@/lib/mail/account-service";
import { batchUpdateMessageState } from "@/lib/mail/imap-sync";
import { listMessages } from "@/lib/mail/message-service";
import {
  cancelScheduledSend,
  createScheduledSend,
} from "@/lib/mail/scheduled-send-service";
import { MAIL_PROVIDER_LIST, MAIL_PROVIDER_PRESETS } from "@/lib/presets";
import {
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  generateCsrfPair,
} from "@/lib/security/http-guard";
import { DARK_THEMES, LIGHT_THEMES, THEME_LIST } from "@/lib/themes";
import { GLASS_STYLES, UNDO_SEND_OPTIONS } from "@/lib/v22-types";
import { createIsolatedTestEnv, type IsolatedTestEnv } from "../helpers/test-env";

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

function readComponent(filename: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), "src/components", filename), "utf8");
}

function buildLocalAuthedRequest(
  pathname: string,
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
  return new NextRequest(`http://127.0.0.1:3000${pathname}`, {
    method,
    headers,
    ...(bodyStr !== undefined ? { body: bodyStr } : {}),
  });
}

describe("Maildock v2.2.0 Stage 2 Unified Workbench Wiring", () => {
  describe("SettingsModal: 7 themes, GlassStylePicker, 0/30/60/120s Undo Send with roving radiogroup, Notifications tab & 740x580 opaque geometry", () => {
    const settingsSrc = readComponent("SettingsModal.tsx");
    const composeSrc = readComponent("ComposeModal.tsx");
    const wizardSrc = readComponent("AccountWizardModal.tsx");
    const notifyPanelSrc = readComponent("NotificationSettingsPanel.tsx");

    it("mounts 7 curated Apple themes (5 light + 2 dark) without redundant ThemePicker popover and mounts GlassStylePicker", () => {
      expect(THEME_LIST.length).toBe(7);
      expect(LIGHT_THEMES.length).toBe(5);
      expect(DARK_THEMES.length).toBe(2);

      expect(settingsSrc).not.toContain("<ThemePicker");
      expect(settingsSrc).toContain("<GlassStylePicker");
      expect(settingsSrc).toContain("LIGHT_THEMES");
      expect(settingsSrc).toContain("DARK_THEMES");
      expect(settingsSrc).toContain("useMaildockGlassStyle");
      expect(settingsSrc).toContain("updatePreferencesApi({ glassStyle: next })");
    });

    it("wires 0/30/60/120s Undo Send selector with roving tabIndex, arrow key navigation, aria-disabled focus retention, and rollback on non-403 error", () => {
      expect(UNDO_SEND_OPTIONS).toEqual([0, 30, 60, 120]);
      expect(settingsSrc).toContain("UNDO_SEND_OPTIONS");
      expect(settingsSrc).toContain("tabIndex={active ? 0 : -1}");
      expect(settingsSrc).toContain("aria-disabled={savingUndo}");
      expect(settingsSrc).not.toMatch(/\sdisabled=\{savingUndo\}/);
      expect(settingsSrc).toContain("handleUndoRadioKeyDown");
      expect(settingsSrc).toContain("e.nativeEvent.isComposing || savingUndo");
      expect(settingsSrc).toContain("setGlassStyle(prev)");
      expect(settingsSrc).toContain("setUndoSendSeconds(prev)");
    });

    it("mounts NotificationSettingsPanel (reusing shared BellIcon & accurate zero-PII copy)", () => {
      expect(settingsSrc).toContain('"notifications"');
      expect(settingsSrc).toContain('tr("settings.tab.notifications")');
      expect(settingsSrc).toContain("<NotificationSettingsPanel");
      expect(notifyPanelSrc).toContain("BellIcon,");
      expect(notifyPanelSrc).not.toContain("function BellIcon(");
      expect(notifyPanelSrc).toContain("隐私保护模式");
      expect(notifyPanelSrc).toContain("privacy-first");
    });

    it("locks 740x580 fixed geometry and keeps SettingsModal, ComposeModal, schedule popover, and AccountWizardModal opaque (zero glass-on-glass)", () => {
      expect(settingsSrc).toContain("w-[740px]");
      expect(settingsSrc).toContain("h-[580px]");
      expect(settingsSrc).toContain("max-w-[94vw]");
      expect(settingsSrc).toContain("max-h-[86vh]");
      expect(settingsSrc).toContain("min-h-0 flex-1");
      expect(settingsSrc).toContain("overflow-y-auto");
      expect(settingsSrc).toContain("bg-[var(--md-surface)]");
      expect(settingsSrc).not.toContain("md-glass-panel");

      expect(composeSrc).toContain("bg-[var(--md-surface)]");
      expect(composeSrc).toContain("<AnchoredPopover");
      expect(composeSrc).not.toContain("md-glass-panel");
      // N1: RichTextEditor receives hydrated blob preview HTML on undo restore
      expect(composeSrc).toContain(
        "initialHtml={restoredState.hydratedHtml || initialData?.htmlBody}"
      );
      // Lean: duplicate schedulePickerOpen Escape listener removed (AnchoredPopover owns Escape)
      expect(composeSrc).not.toContain('window.addEventListener("keydown", onKeyDown, true)');

      expect(wizardSrc).toContain("bg-[var(--md-surface)]");
      expect(wizardSrc).not.toContain("md-glass-panel");
    });
  });

  describe("MaildockWorkspace: Liquid Glass islands, Undo Send stack, SSE window preservation, Search chips, Drag-and-Drop & zero inline <kbd>", () => {
    const workspaceSrc = readComponent("MaildockWorkspace.tsx");
    const listSrc = readComponent("MessageListPane.tsx");
    const readerSrc = readComponent("MessageReaderPane.tsx");
    const drawerSrc = readComponent("MobileDrawer.tsx");
    const undoToastSrc = readComponent("UndoSendToast.tsx");

    it("mounts AmbientBackdrop and Plan 1 Liquid Glass floating island classes across shell, bar, sidebar, list, and reader", () => {
      expect(workspaceSrc).toContain("<AmbientBackdrop />");
      expect(workspaceSrc).toContain("md-ambient-shell");
      expect(workspaceSrc).toContain("md-island-bar");
      expect(workspaceSrc).toContain("md-island-sidebar");
      expect(listSrc).toContain("md-island-list");
      expect(readerSrc).toContain("md-island-reader");
    });

    it("wires ComposeModal <-> UndoSendToast in a unified vertical flex stack with ID-based filtering and queue count", () => {
      expect(workspaceSrc).toContain("<UndoSendToast");
      expect(workspaceSrc).toContain("embedded");
      expect(workspaceSrc).toContain("queueCount={undoQueue.length}");
      expect(workspaceSrc).toContain("mergeUndoQueue");
      expect(workspaceSrc).toContain("prev.filter((item) => item.id !== id)");
      expect(workspaceSrc).not.toContain("setUndoQueue((prev) => prev.slice(1))");
      expect(workspaceSrc).toContain("restoredAttachments: draft.restoredAttachments");
      expect(workspaceSrc).toContain("restoredInlineImages: draft.restoredInlineImages");
      expect(workspaceSrc).toContain("droppedAttachments: draft.droppedAttachments");
      expect(undoToastSrc).toContain("onUndone(item.id, res.draft)");
      expect(undoToastSrc).toContain("1/{queueCount}");
    });

    it("wires SSE EventSource('/api/events') preserving loaded page window & checked selection, with Notification click focus", () => {
      expect(workspaceSrc).toContain('new EventSource("/api/events"');
      expect(workspaceSrc).toContain("refreshMessagesPreservingWindow");
      expect(workspaceSrc).toContain("res.status === 401 || res.status === 403");
      expect(workspaceSrc).toContain("es.close()");
      expect(workspaceSrc).toContain("notif.onclick = () => {");
      expect(workspaceSrc).toContain("window.focus();");
    });

    it("wires HTML5 drag-and-drop with junk support, aligned 100-item cap, relatedTarget guard, and bounded custom-folder concurrency", () => {
      expect(MAX_DRAGGED_MESSAGE_IDS).toBe(100);
      expect(workspaceSrc).toContain('"junk"');
      expect(workspaceSrc).toContain('junk: "moveToJunk"');
      expect(workspaceSrc).toContain("e.currentTarget.contains(e.relatedTarget as Node | null)");
      expect(workspaceSrc).toContain("runWithConcurrency(ids, 5");
      expect(workspaceSrc).toContain("if (customFolders.length === 0 && remoteCustomFolders.length === 0)");
    });

    it("wires structured search syntax chips with one-click removal and AnchoredPopover quick syntax menu", () => {
      const raw = "from:alice@example.com has:attachment is:unread invoice";
      const parsed = parseStructuredSearchQuery(raw);
      expect(parsed.from).toBe("alice@example.com");
      expect(parsed.hasAttachment).toBe(true);
      expect(parsed.isUnread).toBe(true);
      expect(parsed.text).toBe("invoice");

      const chips = extractSearchChips(raw);
      expect(chips.map((c) => c.label)).toEqual([
        "from:alice@example.com",
        "has:attachment",
        "is:unread",
      ]);
      expect(removeSearchChip(raw, chips[1]!)).toBe("from:alice@example.com is:unread invoice");
    });

    it("separates remoteFolder navigation, clears activeRemoteFolder on account switch, guards pending undo races, and refreshes batch errors in finally", () => {
      expect(workspaceSrc).toContain("activeRemoteFolder");
      expect(workspaceSrc).toContain("effectiveRemoteFolder");
      expect(workspaceSrc).toContain(
        "remoteFolder: hasQuery ? undefined : effectiveRemoteFolder?.path || undefined"
      );
      // N2: account switch/clear paths reset activeRemoteFolder
      expect(workspaceSrc).toMatch(/setActiveRemoteFolder\(null\);\s*setActiveAccountId\(acc\.id\)/);
      expect(workspaceSrc).toMatch(
        /setActiveRemoteFolder\(null\);\s*setActiveAccountId\(selected \? null : acc\.id\)/
      );
      expect(workspaceSrc).toMatch(/setActiveRemoteFolder\(null\);\s*setActiveAccountId\(null\)/);
      expect(workspaceSrc).toMatch(/setActiveRemoteFolder\(null\);\s*setActiveAccountId\(accountId\)/);
      // N4: stale pending poll never evicts newly enqueued undo items
      expect(workspaceSrc).toContain("const requestedAt = Date.now()");
      expect(workspaceSrc).toContain("enqueuedAt >= requestedAt");
      // N9: handleBatchAction refreshes list in finally even on partial chunk failure
      expect(workspaceSrc).toContain("let shouldBumpStorage = false;");
      expect(drawerSrc).toContain("activeRemoteFolderPath");
    });

    it("enforces zero visible inline <kbd> shortcut badges outside ShortcutsModal.tsx", () => {
      const componentsDir = path.resolve(process.cwd(), "src/components");
      for (const file of fs.readdirSync(componentsDir)) {
        if (!file.endsWith(".tsx") || file === "ShortcutsModal.tsx") continue;
        const src = fs.readFileSync(path.join(componentsDir, file), "utf8");
        expect(src, `${file} must not contain inline <kbd>`).not.toContain("<kbd");
      }
      expect(readComponent("ShortcutsModal.tsx")).toContain("<kbd");
    });
  });

  describe("AccountWizardModal: all 6 overseas presets available and rendered cleanly", () => {
    const wizardSrc = readComponent("AccountWizardModal.tsx");

    it("exposes Fastmail, Proton Mail Bridge, Yahoo, Zoho, Migadu, and GMX presets", () => {
      const overseasIds = [
        "fastmail",
        "proton_bridge",
        "yahoo",
        "zoho",
        "migadu",
        "gmx",
      ] as const;

      const listIds = new Set(MAIL_PROVIDER_LIST.map((p) => p.id));
      for (const id of overseasIds) {
        expect(listIds.has(id), `MAIL_PROVIDER_LIST should include ${id}`).toBe(true);
        const preset = MAIL_PROVIDER_PRESETS[id];
        expect(preset.imapHost.length).toBeGreaterThan(0);
        expect(preset.smtpHost.length).toBeGreaterThan(0);
        expect(preset.authGuide.length).toBeGreaterThan(0);
      }

      expect(wizardSrc).toContain("MAIL_PROVIDER_LIST");
      expect(wizardSrc).toContain("effectivePresets.map(");
    });
  });

  describe("Runtime regressions: H1 remoteFolder paths, H2 Undo restore/drop metadata, H3 batch errors/junk/inbox cleanup, M2 Demo 403 isolation & i18n", () => {
    let env: IsolatedTestEnv;

    beforeEach(() => {
      env = createIsolatedTestEnv("stage2-runtime");
    });

    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      env.cleanup();
    });

    it("[H1] queries hierarchical remote IMAP folders (with '/') across flat, thread, FTS5, and GET /api/messages while rejecting control chars", async () => {
      const acc = createAccount({
        provider: "gmail",
        email: "remote-folder@gmail.com",
        displayName: "Remote Folder User",
        secret: "app-pass-1234",
      });
      const ctx = getDbContext();
      const now = Date.now();

      const seedMsg = (row: {
        id: string;
        folderRole: string;
        remoteFolder: string;
        customFolder?: string | null;
        subject: string;
        body: string;
      }) => {
        ctx.db
          .insert(messages)
          .values({
            id: row.id,
            accountId: acc.id,
            remoteFolder: row.remoteFolder,
            folderRole: row.folderRole,
            customFolder: row.customFolder ?? null,
            imapUid: null,
            messageId: `<${row.id}@example.com>`,
            threadId: `thread-${row.id}`,
            subject: row.subject,
            fromName: "Billing Bot",
            fromAddress: "billing@vendor.com",
            toJson: JSON.stringify([{ name: "Me", address: acc.email }]),
            ccJson: "[]",
            snippet: row.body,
            textBody: row.body,
            dateMs: now,
            isRead: false,
            isStarred: false,
            isArchived: false,
            hasAttachments: false,
            createdAt: now,
            updatedAt: now,
          })
          .run();
        upsertMessageFts(ctx, {
          messageId: row.id,
          accountId: acc.id,
          folderRole: row.folderRole,
          subject: row.subject,
          sender: "Billing Bot billing@vendor.com",
          recipients: acc.email,
          bodyText: row.body,
          attachmentNames: "",
        });
      };

      seedMsg({
        id: "msg-receipts",
        folderRole: "custom",
        remoteFolder: "INBOX/Receipts",
        subject: "Monthly Cloud Invoice",
        body: "Invoice #2026-04 paid in full",
      });
      seedMsg({
        id: "msg-gmail-imp",
        folderRole: "custom",
        remoteFolder: "[Gmail]/Important",
        subject: "Board Update",
        body: "Q4 summary attached",
      });
      seedMsg({
        id: "msg-inbox",
        folderRole: "inbox",
        remoteFolder: "INBOX",
        subject: "Monthly Cloud Invoice in Inbox",
        body: "Inbox invoice copy",
      });

      // Flat mode (groupBy="message")
      const flatRes = listMessages({
        accountId: acc.id,
        remoteFolder: "INBOX/Receipts",
        groupBy: "message",
      });
      expect(flatRes.total).toBe(1);
      expect(flatRes.messages.map((m) => m.id)).toEqual(["msg-receipts"]);

      // Thread mode (groupBy="thread")
      const threadRes = listMessages({
        accountId: acc.id,
        remoteFolder: "[Gmail]/Important",
        groupBy: "thread",
      });
      expect(threadRes.total).toBe(1);
      expect(threadRes.messages.map((m) => m.id)).toEqual(["msg-gmail-imp"]);

      // FTS5 search scoped to remoteFolder must NOT match INBOX invoice
      const ftsRes = listMessages({
        accountId: acc.id,
        remoteFolder: "INBOX/Receipts",
        query: "Invoice",
        groupBy: "message",
      });
      expect(ftsRes.total).toBe(1);
      expect(ftsRes.messages.map((m) => m.id)).toEqual(["msg-receipts"]);

      // HTTP API GET /api/messages?remoteFolder=... succeeds (no 400 on '/')
      const apiRes = await getMessagesRoute(
        buildLocalAuthedRequest(
          `/api/messages?accountId=${encodeURIComponent(acc.id)}&remoteFolder=${encodeURIComponent("INBOX/Receipts")}&groupBy=message`
        )
      );
      expect(apiRes.status).toBe(200);
      const apiJson = (await apiRes.json()) as { total: number; messages: Array<{ id: string }> };
      expect(apiJson.total).toBe(1);
      expect(apiJson.messages[0]?.id).toBe("msg-receipts");

      // Rejects control characters in remoteFolder
      const badApiRes = await getMessagesRoute(
        buildLocalAuthedRequest(`/api/messages?remoteFolder=INBOX%0ABad`)
      );
      expect(badApiRes.status).toBe(400);
    });

    it("[H2] restores attachments & inline images within 4MB budget on undo and explicitly reports dropped files when over budget", () => {
      const acc = createAccount({
        provider: "163",
        email: "undo-att@163.com",
        displayName: "Undo Att User",
        secret: "secret-123",
      });

      const smallContent = Buffer.from("Hello attachment payload");
      const jobSmall = createScheduledSend({
        accountId: acc.id,
        kind: "undo_grace",
        delaySeconds: 30,
        to: ["peer@example.com"],
        subject: "With Attachment & Inline",
        textBody: "Body",
        htmlBody: '<p>Hi</p><img src="cid:inline-chart" alt="Chart" />',
        attachments: [
          {
            filename: "report.txt",
            mimeType: "text/plain",
            content: smallContent,
          },
        ],
        inlineAttachments: [
          {
            cid: "inline-chart",
            filename: "chart.png",
            mimeType: "image/png",
            content: VALID_PNG,
          },
        ],
      });

      const undoneSmall = cancelScheduledSend(jobSmall.id);
      expect(undoneSmall.ok).toBe(true);
      expect(undoneSmall.draftPayload?.restoredAttachments).toHaveLength(1);
      expect(undoneSmall.draftPayload?.restoredAttachments?.[0]?.filename).toBe("report.txt");
      expect(
        Buffer.from(undoneSmall.draftPayload?.restoredAttachments?.[0]?.contentBase64 ?? "", "base64").toString("utf8")
      ).toBe("Hello attachment payload");
      expect(undoneSmall.draftPayload?.restoredInlineImages).toHaveLength(1);
      expect(undoneSmall.draftPayload?.restoredInlineImages?.[0]?.cid).toBe("inline-chart");
      expect(undoneSmall.draftPayload?.droppedAttachments).toBeUndefined();
      expect(undoneSmall.draftPayload?.droppedInlineImagesCount).toBeUndefined();

      // Oversized (> 4 MiB) attachment is explicitly flagged in droppedAttachments, never silently lost
      const largeBuf = Buffer.alloc(4 * 1024 * 1024 + 512, 0x41);
      largeBuf.write("%PDF-1.7\n", 0, "ascii");
      const jobLarge = createScheduledSend({
        accountId: acc.id,
        kind: "undo_grace",
        delaySeconds: 30,
        to: ["peer@example.com"],
        subject: "Oversized Attachment",
        textBody: "Large file",
        attachments: [
          {
            filename: "huge-deck.pdf",
            mimeType: "application/pdf",
            content: largeBuf,
          },
        ],
      });

      const undoneLarge = cancelScheduledSend(jobLarge.id);
      expect(undoneLarge.ok).toBe(true);
      expect(undoneLarge.draftPayload?.restoredAttachments).toBeUndefined();
      expect(undoneLarge.draftPayload?.droppedAttachments).toEqual(["huge-deck.pdf"]);

      // [N5] Regular kind="scheduled" cancellation skips binary restore & uses statSync pre-check
      const scheduledJob = createScheduledSend({
        accountId: acc.id,
        kind: "scheduled",
        sendAt: Date.now() + 3_600_000,
        to: ["peer@example.com"],
        subject: "Future Scheduled Mail",
        textBody: "Later",
        attachments: [
          {
            filename: "plan.txt",
            mimeType: "text/plain",
            content: Buffer.from("future attachment"),
          },
        ],
      });
      const canceledScheduled = cancelScheduledSend(scheduledJob.id);
      expect(canceledScheduled.ok).toBe(true);
      expect(canceledScheduled.draftPayload?.kind).toBe("scheduled");
      expect(canceledScheduled.draftPayload?.restoredAttachments).toBeUndefined();
      expect(canceledScheduled.draftPayload?.restoredInlineImages).toBeUndefined();
      expect(canceledScheduled.draftPayload?.droppedAttachments).toBeUndefined();

      const scheduledSvcSrc = fs.readFileSync(
        path.resolve(process.cwd(), "src/lib/mail/scheduled-send-service.ts"),
        "utf8"
      );
      expect(scheduledSvcSrc).toContain('if (kind === "undo_grace")');
      expect(scheduledSvcSrc).toContain("fs.statSync(resolved.filePath)");
    });

    it("[H3] supports moveToJunk, clears custom_folder on moveToInbox, and surfaces partial/failed batch results honestly", async () => {
      const acc = createAccount({
        provider: "163",
        email: "dnd-batch@163.com",
        displayName: "DnD User",
        secret: "secret-dnd",
      });
      const ctx = getDbContext();
      const now = Date.now();

      ctx.db
        .insert(messages)
        .values([
          {
            id: "dnd-msg-1",
            accountId: acc.id,
            remoteFolder: "INBOX",
            folderRole: "inbox",
            customFolder: "Projects",
            imapUid: null,
            messageId: "<dnd-1@example.com>",
            threadId: "t-dnd-1",
            subject: "Custom Folder Mail",
            fromName: "Alice",
            fromAddress: "alice@example.com",
            toJson: JSON.stringify([{ name: "Me", address: acc.email }]),
            ccJson: "[]",
            snippet: "Hello",
            textBody: "Hello",
            dateMs: now,
            isRead: false,
            isStarred: false,
            isArchived: false,
            hasAttachments: false,
            createdAt: now,
            updatedAt: now,
          },
          {
            id: "dnd-msg-2",
            accountId: acc.id,
            remoteFolder: "INBOX",
            folderRole: "inbox",
            customFolder: null,
            imapUid: null,
            messageId: "<dnd-2@example.com>",
            threadId: "t-dnd-2",
            subject: "Spam Offer",
            fromName: "Spammer",
            fromAddress: "spam@bad.example",
            toJson: JSON.stringify([{ name: "Me", address: acc.email }]),
            ccJson: "[]",
            snippet: "Buy now",
            textBody: "Buy now",
            dateMs: now - 1000,
            isRead: false,
            isStarred: false,
            isArchived: false,
            hasAttachments: false,
            createdAt: now - 1000,
            updatedAt: now - 1000,
          },
        ])
        .run();

      // Dragging a custom-folder message to Inbox clears custom_folder so it becomes visible in Inbox
      const inboxMoveRes = await batchUpdateMessageState(["dnd-msg-1"], "moveToInbox");
      expect(inboxMoveRes.ok).toBe(true);
      expect(inboxMoveRes.updated).toBe(1);
      const row1 = ctx.db.select().from(messages).where(eq(messages.id, "dnd-msg-1")).get()!;
      expect(row1.folderRole).toBe("inbox");
      expect(row1.customFolder).toBeNull();
      const inboxList = listMessages({ accountId: acc.id, folder: "inbox", groupBy: "message" });
      expect(inboxList.messages.some((m) => m.id === "dnd-msg-1")).toBe(true);

      // Dragging to Junk via /api/messages/batch works and reports missing IDs in failed/errors
      const junkRouteRes = await batchMessagesRoute(
        buildLocalAuthedRequest("/api/messages/batch", {
          method: "POST",
          body: { messageIds: ["dnd-msg-2", "nonexistent-id"], action: "moveToJunk" },
        })
      );
      expect(junkRouteRes.status).toBe(200);
      const junkJson = (await junkRouteRes.json()) as {
        ok: boolean;
        updated: number;
        failed: number;
        errors: Array<{ error: string }>;
      };
      expect(junkJson.ok).toBe(false);
      expect(junkJson.updated).toBe(1);
      expect(junkJson.failed).toBe(1);
      expect(junkJson.errors.length).toBeGreaterThan(0);

      const row2 = ctx.db.select().from(messages).where(eq(messages.id, "dnd-msg-2")).get()!;
      expect(row2.folderRole).toBe("junk");

      // Client batchMessagesApi chunks > 100 IDs into 100-item requests and aggregates { ok, updated, failed, errors }
      const batchPayloads: number[] = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
          const url = String(input);
          if (url === "/api/csrf") {
            return new Response(JSON.stringify({ csrfToken: "tok" }), { status: 200 });
          }
          const body = JSON.parse(String(init?.body ?? "{}")) as { messageIds: string[] };
          batchPayloads.push(body.messageIds.length);
          const isSecond = batchPayloads.length === 2;
          return new Response(
            JSON.stringify({
              ok: !isSecond,
              updated: isSecond ? body.messageIds.length - 1 : body.messageIds.length,
              failed: isSecond ? 1 : 0,
              errors: isSecond ? [{ messageIds: ["m-120"], error: "IMAP failed" }] : [],
            }),
            { status: 200 }
          );
        })
      );

      const manyIds = Array.from({ length: 125 }, (_, i) => `m-${i}`);
      const agg = await batchMessagesApi(manyIds, "archive");
      expect(batchPayloads).toEqual([100, 25]);
      expect(agg.ok).toBe(false);
      expect(agg.updated).toBe(124);
      expect(agg.failed).toBe(1);
      expect(agg.errors).toHaveLength(1);
    });

    it("[M2] does NOT mutate localStorage or broadcast NOTIFY_PREFS_CHANGE_EVENT when PATCH /api/settings/preferences returns Demo 403", async () => {
      const store = new Map<string, string>();
      const dispatchedEvents: string[] = [];
      vi.stubGlobal("window", {
        localStorage: {
          getItem: (k: string) => store.get(k) ?? null,
          setItem: (k: string, v: string) => store.set(k, v),
        },
        dispatchEvent: (evt: Event) => {
          dispatchedEvents.push(evt.type);
          return true;
        },
        location: { pathname: "/" },
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string | URL | Request) => {
          const url = String(input);
          if (url === "/api/csrf") {
            return new Response(JSON.stringify({ csrfToken: "tok" }), { status: 200 });
          }
          return new Response(
            JSON.stringify({ error: "Demo read-only", demoMode: true }),
            { status: 403 }
          );
        })
      );

      await expect(
        updateRealtimeNotificationPreferencesApi({ sseEnabled: false })
      ).rejects.toThrow("Demo read-only");
      expect(store.size).toBe(0);
      expect(dispatchedEvents).not.toContain(NOTIFY_PREFS_CHANGE_EVENT);
    });

    it("persists glassStyle & sseEnabled via /api/settings/preferences and maintains clean symmetrical i18n keys", async () => {
      for (const style of GLASS_STYLES) {
        const res = await patchPreferencesRoute(
          buildLocalAuthedRequest("/api/settings/preferences", {
            method: "PATCH",
            body: { glassStyle: style, sseEnabled: style !== "solid" },
          })
        );
        expect(res.status).toBe(200);
        const data = (await res.json()) as { glassStyle: string; sseEnabled: boolean };
        expect(data.glassStyle).toBe(style);
        expect(data.sseEnabled).toBe(style !== "solid");
      }

      const badRes = await patchPreferencesRoute(
        buildLocalAuthedRequest("/api/settings/preferences", {
          method: "PATCH",
          body: { glassStyle: "neon-invalid" },
        })
      );
      expect(badRes.status).toBe(400);

      const getRes = await getPreferencesRoute(
        buildLocalAuthedRequest("/api/settings/preferences")
      );
      expect(getRes.status).toBe(200);
      const loaded = (await getRes.json()) as { glassStyle: string; sseEnabled: boolean };
      expect(loaded.glassStyle).toBe("crystal");
      expect(loaded.sseEnabled).toBe(true);

      // Symmetrical zh-CN / en i18n keys, unused quickThemeLabel removed (L5), and total 4MB wording (N6)
      const zhKeys = Object.keys(I18N_DICTIONARY["zh-CN"]).sort();
      const enKeys = Object.keys(I18N_DICTIONARY.en).sort();
      expect(zhKeys).toEqual(enKeys);
      expect(zhKeys).not.toContain("settings.appearance.quickThemeLabel");
      expect(I18N_DICTIONARY["zh-CN"]["settings.reading.undoSendDesc"]).toContain("合计 4MB 以内");
      expect(I18N_DICTIONARY.en["settings.reading.undoSendDesc"]).toContain("up to 4MB in total");
    });
  });
});
