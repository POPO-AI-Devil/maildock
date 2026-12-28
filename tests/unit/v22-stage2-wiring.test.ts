import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  GET as getPreferencesRoute,
  PATCH as patchPreferencesRoute,
} from "@/app/api/settings/preferences/route";
import { I18N_DICTIONARY } from "@/lib/client/i18n";
import { extractSearchChips, parseStructuredSearchQuery, removeSearchChip } from "@/lib/client/search-query";
import { MAIL_PROVIDER_LIST, MAIL_PROVIDER_PRESETS } from "@/lib/presets";
import {
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  generateCsrfPair,
} from "@/lib/security/http-guard";
import { DARK_THEMES, LIGHT_THEMES, THEME_LIST } from "@/lib/themes";
import { GLASS_STYLES, UNDO_SEND_OPTIONS } from "@/lib/v22-types";
import { createIsolatedTestEnv, type IsolatedTestEnv } from "../helpers/test-env";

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
  describe("SettingsModal: 6 themes, GlassStylePicker, 0/30/60/120s Undo Send, Notifications tab & 740x580 opaque geometry", () => {
    const settingsSrc = readComponent("SettingsModal.tsx");

    it("mounts 6 curated Apple themes (4 light + 2 dark), ThemePicker, and GlassStylePicker", () => {
      expect(THEME_LIST.length).toBe(6);
      expect(LIGHT_THEMES.length).toBe(4);
      expect(DARK_THEMES.length).toBe(2);

      expect(settingsSrc).toContain("<ThemePicker");
      expect(settingsSrc).toContain("<GlassStylePicker");
      expect(settingsSrc).toContain("LIGHT_THEMES");
      expect(settingsSrc).toContain("DARK_THEMES");
      expect(settingsSrc).toContain("useMaildockGlassStyle");
      expect(settingsSrc).toContain("updatePreferencesApi({ glassStyle: next })");
    });

    it("wires 0/30/60/120s Undo Send selector persisted via /api/settings/preferences", () => {
      expect(UNDO_SEND_OPTIONS).toEqual([0, 30, 60, 120]);
      expect(settingsSrc).toContain("UNDO_SEND_OPTIONS");
      expect(settingsSrc).toContain("settings.reading.undoOption0");
      expect(settingsSrc).toContain("settings.reading.undoOption30");
      expect(settingsSrc).toContain("settings.reading.undoOption60");
      expect(settingsSrc).toContain("settings.reading.undoOption120");
      expect(settingsSrc).toContain("fetchPreferencesApi()");
      expect(settingsSrc).toContain("updatePreferencesApi({ undoSendSeconds: next })");
    });

    it("mounts NotificationSettingsPanel under the Notifications navigation tab", () => {
      expect(settingsSrc).toContain('"notifications"');
      expect(settingsSrc).toContain('tr("settings.tab.notifications")');
      expect(settingsSrc).toContain("<NotificationSettingsPanel");
    });

    it("locks 740x580 fixed geometry and uses opaque --md-surface shell (zero glass-on-glass)", () => {
      expect(settingsSrc).toContain("w-[740px]");
      expect(settingsSrc).toContain("h-[580px]");
      expect(settingsSrc).toContain("max-w-[94vw]");
      expect(settingsSrc).toContain("max-h-[86vh]");
      expect(settingsSrc).toContain("min-h-0 flex-1");
      expect(settingsSrc).toContain("overflow-y-auto");
      expect(settingsSrc).toContain("bg-[var(--md-surface)]");
      expect(settingsSrc).not.toContain("md-glass-panel");
    });
  });

  describe("MaildockWorkspace: Liquid Glass islands, Undo Send roundtrip, SSE realtime, Search chips, Drag-and-Drop & zero inline <kbd>", () => {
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

    it("wires ComposeModal <-> UndoSendToast with full draft restoration and mobile bottom bar clearance", () => {
      expect(workspaceSrc).toContain("<UndoSendToast");
      expect(workspaceSrc).toContain("undoSendSeconds={undoSendSeconds}");
      expect(workspaceSrc).toContain("onQueuedUndoSend=");
      expect(workspaceSrc).toContain("handleUndoRestored");
      expect(workspaceSrc).toContain("handleUndoSentNow");
      expect(workspaceSrc).toContain("htmlBody: draft.htmlBody");
      expect(workspaceSrc).toContain("inReplyTo: draft.inReplyTo");
      expect(workspaceSrc).toContain("references: draft.references");
      expect(workspaceSrc).toContain("fetchPendingUndoSendsApi()");

      // UndoSendToast clears MobileBottomBar (z-30) on mobile and sits at z-50
      expect(undoToastSrc).toContain("z-50");
      expect(undoToastSrc).toContain("safe-area-inset-bottom");
    });

    it("wires SSE EventSource('/api/events') with backoff, 401/403 stop, cleanup, and hidden-tab browser notification", () => {
      expect(workspaceSrc).toContain('new EventSource("/api/events"');
      expect(workspaceSrc).toContain('source.addEventListener("sync"');
      expect(workspaceSrc).toContain('source.addEventListener("send"');
      expect(workspaceSrc).toContain('source.addEventListener("unread"');
      expect(workspaceSrc).toContain('source.addEventListener("notification"');
      expect(workspaceSrc).toContain("res.status === 401 || res.status === 403");
      expect(workspaceSrc).toContain("es.close()");
      expect(workspaceSrc).toContain("Notification.permission === \"granted\"");
      expect(workspaceSrc).toContain("document.hidden");
    });

    it("wires HTML5 drag-and-drop folder triage on desktop sidebar with highlight and same-folder guard", () => {
      expect(workspaceSrc).toContain("MAILDOCK_DRAG_MIME");
      expect(workspaceSrc).toContain("parseDraggedMessageIds");
      expect(workspaceSrc).toContain("onDragOver=");
      expect(workspaceSrc).toContain("onDragLeave=");
      expect(workspaceSrc).toContain("onDrop=");
      expect(workspaceSrc).toContain("handleDropOnSystemFolder");
      expect(workspaceSrc).toContain("handleDropOnCustomFolder");
      expect(workspaceSrc).toContain("activeFolder === targetFolder");
      expect(workspaceSrc).toContain("activeCustomFolder === folderName");
      expect(workspaceSrc).toContain("ring-[var(--md-accent)]");
      expect(workspaceSrc).toContain("onDragMessagesStart=");
      expect(workspaceSrc).toContain("onDragMessagesEnd=");
    });

    it("wires structured search syntax chips with one-click removal and AnchoredPopover quick syntax menu", () => {
      expect(workspaceSrc).toContain("extractSearchChips(searchInput)");
      expect(workspaceSrc).toContain("removeSearchChip(prev, chip)");
      expect(workspaceSrc).toContain('"search-syntax"');
      expect(workspaceSrc).toContain("insertSearchSyntaxToken");

      // Functional verification of search chip extraction + removal pipeline
      const raw = 'from:alice@example.com has:attachment is:unread invoice';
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
      const afterRemove = removeSearchChip(raw, chips[1]!);
      expect(afterRemove).toBe("from:alice@example.com is:unread invoice");
    });

    it("renders discovered remote custom folders in both desktop sidebar and MobileDrawer", () => {
      expect(workspaceSrc).toContain("remoteCustomFolders");
      expect(workspaceSrc).toContain('tr("workspace.remoteFoldersTitle")');
      expect(drawerSrc).toContain("remoteCustomFolders");
      expect(drawerSrc).toContain('tr("workspace.remoteFoldersTitle")');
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

  describe("Preferences API & Notification API contract alignment", () => {
    let env: IsolatedTestEnv;

    beforeEach(() => {
      env = createIsolatedTestEnv("stage2-prefs");
    });

    afterEach(() => {
      env.cleanup();
    });

    it("persists glassStyle and sseEnabled via /api/settings/preferences and rejects invalid glassStyle", async () => {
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
      expect(loaded.glassStyle).toBe("mica");
      expect(loaded.sseEnabled).toBe(true);
    });

    it("keeps v22-notify-api PATCH payload strictly aligned with /api/settings/preferences schema", () => {
      const notifyApiSrc = fs.readFileSync(
        path.resolve(process.cwd(), "src/lib/client/v22-notify-api.ts"),
        "utf8"
      );
      expect(notifyApiSrc).not.toContain("imap_idle_enabled: next.imapIdleEnabled");
      expect(notifyApiSrc).toContain("NOTIFY_PREFS_CHANGE_EVENT");
    });

    it("provides symmetrical zh-CN and en i18n keys for all Stage 2 features", () => {
      const zhKeys = Object.keys(I18N_DICTIONARY["zh-CN"]).sort();
      const enKeys = Object.keys(I18N_DICTIONARY.en).sort();
      expect(zhKeys).toEqual(enKeys);
    });
  });
});
