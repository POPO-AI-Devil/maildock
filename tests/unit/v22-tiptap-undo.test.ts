import fs from "node:fs";
import path from "node:path";
import { simpleParser } from "mailparser";
import { NextRequest } from "next/server";
import { SMTPServer } from "smtp-server";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DELETE as deleteScheduledByIdRoute,
  GET as getScheduledByIdRoute,
} from "@/app/api/scheduled-sends/[id]/route";
import { POST as sendScheduledNowRoute } from "@/app/api/scheduled-sends/[id]/send-now/route";
import {
  DELETE as deleteScheduledLegacyRoute,
  POST as createScheduledRoute,
} from "@/app/api/scheduled-sends/route";
import {
  GET as getPreferencesRoute,
  PATCH as patchPreferencesRoute,
} from "@/app/api/settings/preferences/route";
import {
  exportComposeHtmlWithCids,
  isSafeEditorHref,
  simpleMarkdownToHtml,
} from "@/components/RichTextEditor";
import { getDbContext } from "@/db";
import { attachments, scheduledSends } from "@/db/schema";
import { createAccount } from "@/lib/mail/account-service";
import {
  cancelScheduledSend,
  createScheduledSend,
  processDueScheduledSends,
  sendScheduledSendNow,
} from "@/lib/mail/scheduled-send-service";
import { sendMailViaAccount } from "@/lib/mail/smtp-send";
import {
  MAX_INLINE_IMAGE_BYTES,
  appendSanitizedSignatureHtml,
  htmlToPlainTextFallback,
  sanitizeComposeHtml,
  validateInlineCidImage,
} from "@/lib/security/compose-sanitizer";
import { getStoragePaths } from "@/lib/security/config-isolation";
import {
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  generateCsrfPair,
} from "@/lib/security/http-guard";
import { createIsolatedTestEnv, type IsolatedTestEnv } from "../helpers/test-env";

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const VALID_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const VALID_GIF = Buffer.from("GIF89a\x01\x00\x01\x00\x00\x00\x00;", "binary");
const VALID_WEBP = Buffer.from("RIFF\x1a\x00\x00\x00WEBPVP8 \x0e\x00\x00\x00", "binary");

function buildLocalAuthedRequest(
  urlPath: string,
  options: { method?: string; body?: unknown; skipCsrf?: boolean } = {}
): NextRequest {
  const method = options.method ?? "GET";
  const headers = new Headers({
    host: "127.0.0.1:3000",
    origin: "http://127.0.0.1:3000",
  });

  if (method !== "GET" && method !== "HEAD" && !options.skipCsrf) {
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

async function startMockSmtpServer(): Promise<{
  port: number;
  receivedRaw: Buffer[];
  close: () => Promise<void>;
}> {
  const receivedRaw: Buffer[] = [];
  const server = new SMTPServer({
    disabledCommands: ["STARTTLS"],
    onAuth(_auth, _session, callback) {
      callback(null, { user: "tester" });
    },
    onData(stream, _session, callback) {
      const chunks: Buffer[] = [];
      stream.on("data", (chunk: Buffer) => chunks.push(chunk));
      stream.on("end", () => {
        receivedRaw.push(Buffer.concat(chunks));
        callback();
      });
    },
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const addr = server.server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;

  return {
    port,
    receivedRaw,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

describe("Maildock v2.2.0: Compose Sanitizer, CID Inline Images, Preferences & Undo Send", () => {
  let env: IsolatedTestEnv;

  beforeEach(() => {
    env = createIsolatedTestEnv("maildock-v22-tiptap-undo-");
    delete process.env.MAILDOCK_DEMO;
  });

  afterEach(() => {
    delete process.env.MAILDOCK_DEMO;
    vi.restoreAllMocks();
    env.cleanup();
  });

  describe("sanitizeComposeHtml & inline CID image validation", () => {
    it("strips XSS vectors (<script>, onerror, javascript:, <iframe>, <svg>, <style>, <form>) and remote/data images while allowing cid:", () => {
      const maliciousHtml = [
        "<h2>Project Update</h2>",
        "<p>Hello <strong>Team</strong> &amp; <em>Friends</em></p>",
        "<script>alert('xss')</script>",
        "<style>body { background: url(https://evil.example/track.png); }</style>",
        '<iframe src="https://evil.example/frame"></iframe>',
        '<object data="https://evil.example/a.swf"></object>',
        '<embed src="https://evil.example/b.swf" />',
        '<form action="https://evil.example/phish"><input name="pw" /></form>',
        '<svg onload="alert(1)"><script>alert(2)</script></svg>',
        '<p onclick="alert(3)" onmouseover="alert(4)">Clean paragraph</p>',
        '<a href="javascript:alert(5)">Bad JS Link</a>',
        '<a href="data:text/html,<script>alert(6)</script>">Bad Data Link</a>',
        '<a href="https://maildock.dev/docs">Safe Docs</a>',
        '<a href="mailto:support@maildock.dev">Mail Link</a>',
        '<img src="x" onerror="alert(7)" alt="bad" />',
        '<img src="https://tracker.evil.example/pixel.gif" alt="tracker" />',
        '<img src="//tracker.evil.example/pixel.gif" alt="proto-rel" />',
        '<img src="data:image/png;base64,iVBORw0KGgo=" alt="data-uri" />',
        '<img src="cid:inline-chart1" alt="Q4 Chart" width="600" height="400" onerror="alert(8)" />',
        "<blockquote><p>Quoted line</p></blockquote>",
        "<pre><code>const x = 1;</code></pre>",
        "<ul><li>Item 1</li><li>Item 2</li></ul>",
      ].join("\n");

      const sanitized = sanitizeComposeHtml(maliciousHtml);

      expect(sanitized).toContain("<h2>Project Update</h2>");
      expect(sanitized).toContain("<strong>Team</strong>");
      expect(sanitized).toContain("<em>Friends</em>");
      expect(sanitized).toContain("<p>Clean paragraph</p>");
      expect(sanitized).toContain('href="https://maildock.dev/docs"');
      expect(sanitized).toContain('rel="noopener noreferrer nofollow"');
      expect(sanitized).toContain('href="mailto:support@maildock.dev"');
      expect(sanitized).toContain('<img src="cid:inline-chart1" alt="Q4 Chart" width="600" height="400" />');
      expect(sanitized).toContain("<blockquote><p>Quoted line</p></blockquote>");
      expect(sanitized).toContain("<pre><code>const x = 1;</code></pre>");
      expect(sanitized).toContain("<ul><li>Item 1</li><li>Item 2</li></ul>");

      // All dangerous vectors must be completely absent
      expect(sanitized).not.toMatch(/<script/i);
      expect(sanitized).not.toContain("alert(");
      expect(sanitized).not.toMatch(/<iframe/i);
      expect(sanitized).not.toMatch(/<object/i);
      expect(sanitized).not.toMatch(/<embed/i);
      expect(sanitized).not.toMatch(/<style/i);
      expect(sanitized).not.toMatch(/<form/i);
      expect(sanitized).not.toMatch(/<svg/i);
      expect(sanitized).not.toMatch(/on(?:error|click|load|mouseover)/i);
      expect(sanitized).not.toMatch(/javascript:/i);
      expect(sanitized).not.toContain("data:text/html");
      expect(sanitized).not.toContain("data:image/png");
      expect(sanitized).not.toContain("tracker.evil.example");

      // When allowedCids is supplied, unattached cid references are also stripped
      const restricted = sanitizeComposeHtml(
        '<p>Hi</p><img src="cid:inline-chart1" /><img src="cid:unattached-cid" />',
        { allowedCids: new Set(["inline-chart1"]) }
      );
      expect(restricted).toContain('src="cid:inline-chart1"');
      expect(restricted).not.toContain("unattached-cid");
    });

    it("produces clean plain-text fallback and safely appends sanitized HTML signatures without duplication", () => {
      const plain = htmlToPlainTextFallback(
        '<h2>Hello</h2><p>Line 1<br/>Line 2</p><ul><li>Alpha</li><li>Beta</li></ul><script>evil()</script>'
      );
      expect(plain).toContain("Hello");
      expect(plain).toContain("Line 1\nLine 2");
      expect(plain).toContain("- Alpha");
      expect(plain).toContain("- Beta");
      expect(plain).not.toContain("evil()");

      const withSig = appendSanitizedSignatureHtml(
        "<p>Body content</p>",
        '<p>Best regards,<br/><a href="https://example.com">Alice</a></p><script>pwn()</script>'
      );
      expect(withSig).toContain("<p>Body content</p><hr /><div>");
      expect(withSig).toContain('href="https://example.com/"');
      expect(withSig).not.toContain("<script");
      expect(withSig).not.toContain("pwn()");

      // Re-appending identical signature should not duplicate
      const deduped = appendSanitizedSignatureHtml(
        withSig,
        '<p>Best regards,<br/><a href="https://example.com">Alice</a></p>'
      );
      expect(deduped).toBe(withSig);
    });

    it("validates PNG/JPEG/GIF/WebP magic bytes for inline cid images and blocks spoofed/SVG/oversized payloads", () => {
      expect(
        validateInlineCidImage({
          cid: "img-png",
          filename: "shot.png",
          mimeType: "image/png",
          content: VALID_PNG,
        }).normalizedMime
      ).toBe("image/png");
      expect(
        validateInlineCidImage({
          cid: "img-jpg",
          filename: "photo.jpg",
          mimeType: "image/jpeg",
          content: VALID_JPEG,
        }).normalizedMime
      ).toBe("image/jpeg");
      expect(
        validateInlineCidImage({
          cid: "img-gif",
          filename: "anim.gif",
          mimeType: "image/gif",
          content: VALID_GIF,
        }).normalizedMime
      ).toBe("image/gif");
      expect(
        validateInlineCidImage({
          cid: "img-webp",
          filename: "pic.webp",
          mimeType: "image/webp",
          content: VALID_WEBP,
        }).normalizedMime
      ).toBe("image/webp");

      // Reject SVG MIME
      expect(() =>
        validateInlineCidImage({
          cid: "img-svg",
          filename: "xss.svg",
          mimeType: "image/svg+xml",
          content: Buffer.from('<svg onload="alert(1)"></svg>'),
        })
      ).toThrow();

      // Reject spoofed PNG magic bytes
      expect(() =>
        validateInlineCidImage({
          cid: "img-fake",
          filename: "fake.png",
          mimeType: "image/png",
          content: Buffer.from("MZ\x90\x00not-really-a-png"),
        })
      ).toThrow();

      // Reject oversized inline image (> 5MB)
      const huge = Buffer.alloc(MAX_INLINE_IMAGE_BYTES + 16);
      VALID_PNG.copy(huge, 0);
      expect(() =>
        validateInlineCidImage({
          cid: "img-big",
          filename: "big.png",
          mimeType: "image/png",
          content: huge,
        })
      ).toThrow();
    });

    it("validates RichTextEditor URL, CID export, and Markdown conversion helpers", () => {
      expect(isSafeEditorHref("https://example.com/path?a=1")).toBe(true);
      expect(isSafeEditorHref("http://example.com")).toBe(true);
      expect(isSafeEditorHref("mailto:team@example.com")).toBe(true);
      expect(isSafeEditorHref("javascript:alert(1)")).toBe(false);
      expect(isSafeEditorHref("data:text/html,<script>1</script>")).toBe(false);

      const exported = exportComposeHtmlWithCids(
        '<p>Hi</p><img src="blob:http://localhost/123" data-cid="inline-1" alt="shot" /><img src="https://evil.example/p.gif" />',
        []
      );
      expect(exported).toContain('<img src="cid:inline-1" alt="shot" />');
      expect(exported).not.toContain("evil.example");
      expect(exported).not.toContain("blob:");

      const mdHtml = simpleMarkdownToHtml(
        "## Title\n\n- **Bold** item\n- [Safe](https://example.com)\n- [Bad](javascript:alert(1))\n\n![Shot](cid:inline-1)"
      );
      expect(mdHtml).toContain("<h2>Title</h2>");
      expect(mdHtml).toContain("<strong>Bold</strong>");
      expect(mdHtml).toContain('href="https://example.com"');
      expect(mdHtml).not.toContain("javascript:");
      expect(mdHtml).toContain('data-cid="inline-1"');
    });
  });

  describe("SMTP send with sanitized HTML, signatureHtml & inline cid: attachments", () => {
    it("sends multipart/alternative email with sanitized HTML, account signatureHtml, and real inline cid: image", async () => {
      const smtp = await startMockSmtpServer();
      try {
        const acc = createAccount({
          provider: "custom",
          email: "sender@example.com",
          displayName: "Sender",
          imapHost: "127.0.0.1",
          imapPort: 9993,
          imapSecurity: "plain",
          smtpHost: "127.0.0.1",
          smtpPort: smtp.port,
          smtpSecurity: "plain",
          username: "sender@example.com",
          secret: "smtp-secret-123",
          signatureHtml: '<p>Regards, <strong>Sender</strong></p><script>steal()</script>',
        });

        const res = await sendMailViaAccount(
          {
            accountId: acc.id,
            to: ["receiver@example.com"],
            subject: "Rich CID Email",
            textBody: "",
            htmlBody:
              '<p>See chart:</p><img src="cid:chart-1" alt="Chart" /><img src="https://evil.example/p.gif" /><script>bad()</script>',
            inlineAttachments: [
              {
                cid: "chart-1",
                filename: "chart.png",
                mimeType: "image/png",
                content: VALID_PNG,
              },
            ],
          },
          { allowLoopbackMock: true }
        );

        expect(smtp.receivedRaw).toHaveLength(1);
        const rawMimeStr = smtp.receivedRaw[0]!.toString("utf8");
        expect(rawMimeStr).toContain("Content-ID: <chart-1>");
        const parsed = await simpleParser(smtp.receivedRaw[0]!, { keepCidLinks: true });
        expect(parsed.subject).toBe("Rich CID Email");
        expect(parsed.html).toContain('src="cid:chart-1"');
        expect(parsed.html).toContain("Regards, <strong>Sender</strong>");
        expect(parsed.html).not.toContain("<script");
        expect(parsed.html).not.toContain("evil.example");
        expect(parsed.text).toContain("See chart:");
        expect(parsed.attachments).toHaveLength(1);
        expect(parsed.attachments[0]?.cid).toBe("chart-1");
        expect(parsed.attachments[0]?.contentDisposition).toBe("inline");

        // Persisted inline attachment in local SQLite for Sent folder display
        const ctx = getDbContext();
        const savedAtts = ctx.db
          .select()
          .from(attachments)
          .where(eq(attachments.messageId, res.messageId))
          .all();
        expect(savedAtts).toHaveLength(1);
        expect(savedAtts[0]?.isInline).toBe(true);
        expect(savedAtts[0]?.contentId).toBe("chart-1");

        // Demo mode blocks sendMailViaAccount directly
        process.env.MAILDOCK_DEMO = "1";
        await expect(
          sendMailViaAccount(
            {
              accountId: acc.id,
              to: ["receiver@example.com"],
              subject: "Blocked",
              textBody: "demo blocked",
            },
            { allowLoopbackMock: true }
          )
        ).rejects.toThrow(/演示沙箱/);
      } finally {
        await smtp.close();
      }
    });
  });

  describe("GET / PATCH /api/settings/preferences allowlist & guards", () => {
    it("reads defaults, accepts 0/30/60/120 and booleans, rejects invalid values (5/999/-1), and enforces Demo 403", async () => {
      // Default GET
      const getRes1 = await getPreferencesRoute(
        buildLocalAuthedRequest("/api/settings/preferences")
      );
      expect(getRes1.status).toBe(200);
      const data1 = (await getRes1.json()) as {
        undoSendSeconds: number;
        imapIdleEnabled: boolean;
        browserNotificationsEnabled: boolean;
      };
      expect(data1.undoSendSeconds).toBe(30);
      expect(typeof data1.imapIdleEnabled).toBe("boolean");
      expect(typeof data1.browserNotificationsEnabled).toBe("boolean");

      // Valid allowlist values: 0, 30, 60, 120
      for (const sec of [0, 30, 60, 120]) {
        const patchRes = await patchPreferencesRoute(
          buildLocalAuthedRequest("/api/settings/preferences", {
            method: "PATCH",
            body: {
              undoSendSeconds: sec,
              imapIdleEnabled: sec > 0,
              browserNotificationsEnabled: sec === 120,
            },
          })
        );
        expect(patchRes.status).toBe(200);
        const body = (await patchRes.json()) as {
          undoSendSeconds: number;
          imapIdleEnabled: boolean;
          browserNotificationsEnabled: boolean;
        };
        expect(body.undoSendSeconds).toBe(sec);
        expect(body.imapIdleEnabled).toBe(sec > 0);
        expect(body.browserNotificationsEnabled).toBe(sec === 120);
      }

      // Persists across GET
      const getRes2 = await getPreferencesRoute(
        buildLocalAuthedRequest("/api/settings/preferences")
      );
      const data2 = (await getRes2.json()) as {
        undoSendSeconds: number;
        imapIdleEnabled: boolean;
        browserNotificationsEnabled: boolean;
      };
      expect(data2.undoSendSeconds).toBe(120);
      expect(data2.imapIdleEnabled).toBe(true);
      expect(data2.browserNotificationsEnabled).toBe(true);

      // Rejects non-whitelisted values
      for (const badVal of [5, 999, -1, 30.5, "60", null]) {
        const badRes = await patchPreferencesRoute(
          buildLocalAuthedRequest("/api/settings/preferences", {
            method: "PATCH",
            body: { undoSendSeconds: badVal },
          })
        );
        expect(badRes.status).toBe(400);
      }

      // Missing CSRF rejected with 403
      const noCsrfRes = await patchPreferencesRoute(
        buildLocalAuthedRequest("/api/settings/preferences", {
          method: "PATCH",
          body: { undoSendSeconds: 30 },
          skipCsrf: true,
        })
      );
      expect(noCsrfRes.status).toBe(403);

      // Demo mode blocks PATCH with 403
      process.env.MAILDOCK_DEMO = "1";
      const demoRes = await patchPreferencesRoute(
        buildLocalAuthedRequest("/api/settings/preferences", {
          method: "PATCH",
          body: { undoSendSeconds: 60 },
        })
      );
      expect(demoRes.status).toBe(403);
      const demoJson = (await demoRes.json()) as { demoMode?: boolean };
      expect(demoJson.demoMode).toBe(true);
    });
  });

  describe("Undo Send queue (undo_grace), draft restoration on cancel, atomic send-now & Demo 403", () => {
    it("enqueues undo_grace with sanitized HTML & CID image, cancels and returns full draft payload while cleaning up files", async () => {
      const acc = createAccount({
        provider: "163",
        email: "undo@163.com",
        displayName: "Undo User",
        secret: "secret-undo-123",
      });

      // Invalid delaySeconds rejected with 400
      for (const badDelay of [0, 5, 999, -1]) {
        const badRes = await createScheduledRoute(
          buildLocalAuthedRequest("/api/scheduled-sends", {
            method: "POST",
            body: {
              accountId: acc.id,
              kind: "undo_grace",
              delaySeconds: badDelay,
              to: ["alice@example.com"],
              subject: "Bad delay",
              textBody: "hi",
            },
          })
        );
        expect(badRes.status).toBe(400);
      }

      // Valid undo_grace enqueue (60s) with HTML + inline PNG
      const beforeTs = Date.now();
      const createRes = await createScheduledRoute(
        buildLocalAuthedRequest("/api/scheduled-sends", {
          method: "POST",
          body: {
            accountId: acc.id,
            kind: "undo_grace",
            delaySeconds: 60,
            to: ["alice@example.com"],
            cc: ["bob@example.com"],
            bcc: ["secret@example.com"],
            subject: "Quarterly Report",
            textBody: "Plain fallback body",
            htmlBody:
              '<p>See inline:</p><img src="cid:inline-1" alt="Chart" /><script>alert(1)</script>',
            inReplyTo: "<orig@example.com>",
            references: "<orig@example.com>",
            inlineAttachments: [
              {
                cid: "inline-1",
                filename: "chart.png",
                mimeType: "image/png",
                contentBase64: VALID_PNG.toString("base64"),
              },
            ],
          },
        })
      );

      expect(createRes.status).toBe(201);
      const createdJson = (await createRes.json()) as {
        ok: boolean;
        scheduledSend: {
          id: string;
          kind: string;
          status: string;
          sendAt: number;
          htmlBody: string;
          inlineAttachments: Array<{ cid: string; filename: string }>;
        };
      };
      const job = createdJson.scheduledSend;
      expect(job.kind).toBe("undo_grace");
      expect(job.status).toBe("pending");
      expect(job.sendAt).toBeGreaterThanOrEqual(beforeTs + 59_000);
      expect(job.sendAt).toBeLessThanOrEqual(Date.now() + 61_000);
      expect(job.htmlBody).toContain('src="cid:inline-1"');
      expect(job.htmlBody).not.toContain("<script");
      expect(job.inlineAttachments).toHaveLength(1);

      // Verify GET /api/scheduled-sends/[id]
      const getByIdRes = await getScheduledByIdRoute(
        buildLocalAuthedRequest(`/api/scheduled-sends/${job.id}`),
        { params: Promise.resolve({ id: job.id }) }
      );
      expect(getByIdRes.status).toBe(200);

      // Capture stored inline file path to confirm cleanup after undo
      const ctx = getDbContext();
      const dbRowBefore = ctx.db
        .select()
        .from(scheduledSends)
        .where(eq(scheduledSends.id, job.id))
        .get()!;
      const parsedInline = JSON.parse(dbRowBefore.inlineAttachmentsJson) as Array<{
        storageKey: string;
      }>;
      const storedInlinePath = path.join(getStoragePaths().attachmentsDir, parsedInline[0]!.storageKey);
      expect(fs.existsSync(storedInlinePath)).toBe(true);

      // Undo via DELETE /api/scheduled-sends/[id] -> returns full draft payload
      const deleteRes = await deleteScheduledByIdRoute(
        buildLocalAuthedRequest(`/api/scheduled-sends/${job.id}`, { method: "DELETE" }),
        { params: Promise.resolve({ id: job.id }) }
      );
      expect(deleteRes.status).toBe(200);
      const deletedJson = (await deleteRes.json()) as {
        ok: boolean;
        scheduledSend: { status: string };
        draft: {
          accountId: string;
          to: string[];
          cc: string[];
          bcc: string[];
          subject: string;
          textBody: string;
          htmlBody: string;
          inReplyTo: string;
          references: string;
          kind: string;
        };
      };

      expect(deletedJson.ok).toBe(true);
      expect(deletedJson.scheduledSend.status).toBe("canceled");
      expect(deletedJson.draft).toMatchObject({
        accountId: acc.id,
        to: ["alice@example.com"],
        cc: ["bob@example.com"],
        bcc: ["secret@example.com"],
        subject: "Quarterly Report",
        textBody: "Plain fallback body",
        inReplyTo: "<orig@example.com>",
        references: "<orig@example.com>",
        kind: "undo_grace",
      });
      expect(deletedJson.draft.htmlBody).toContain('src="cid:inline-1"');
      expect(fs.existsSync(storedInlinePath)).toBe(false);

      // Attempting send-now on canceled task must return 409 ALREADY_CANCELED
      const sendAfterUndoRes = await sendScheduledNowRoute(
        buildLocalAuthedRequest(`/api/scheduled-sends/${job.id}/send-now`, { method: "POST" }),
        { params: Promise.resolve({ id: job.id }) }
      );
      expect(sendAfterUndoRes.status).toBe(409);
      const sendAfterUndoJson = (await sendAfterUndoRes.json()) as { code?: string };
      expect(sendAfterUndoJson.code).toBe("ALREADY_CANCELED");
    });

    it("enforces atomic single-send lock on concurrent send-now calls, persists sanitized error on failure, and enforces Demo 403", async () => {
      const acc = createAccount({
        provider: "163",
        email: "atomic@163.com",
        displayName: "Atomic Sender",
        secret: "super-secret-password",
      });

      const job = createScheduledSend({
        accountId: acc.id,
        kind: "undo_grace",
        delaySeconds: 30,
        to: ["peer@example.com"],
        subject: "Concurrent Test",
        textBody: "Hello concurrent",
        htmlBody: "<p>Hello concurrent</p>",
      });

      let sendInvocations = 0;
      const slowSendMail = async () => {
        sendInvocations += 1;
        await new Promise((resolve) => setTimeout(resolve, 40));
        return { messageId: "msg-atomic-1", smtpMessageId: "<msg-atomic-1@163.com>" };
      };

      // Fire two concurrent send-now calls simultaneously
      const [r1, r2] = await Promise.all([
        sendScheduledSendNow(job.id, { sendMailFn: slowSendMail }),
        sendScheduledSendNow(job.id, { sendMailFn: slowSendMail }),
      ]);

      expect(sendInvocations).toBe(1);
      const okCount = [r1, r2].filter((r) => r.ok).length;
      const conflictCount = [r1, r2].filter((r) => !r.ok && r.statusCode === 409).length;
      expect(okCount).toBe(1);
      expect(conflictCount).toBe(1);

      const ctx = getDbContext();
      const finalRow = ctx.db
        .select()
        .from(scheduledSends)
        .where(eq(scheduledSends.id, job.id))
        .get()!;
      expect(finalRow.status).toBe("sent");

      // Failure path persists status = "failed" with redacted error
      const failJob = createScheduledSend({
        accountId: acc.id,
        kind: "undo_grace",
        delaySeconds: 120,
        to: ["peer@example.com"],
        subject: "Fail Test",
        textBody: "Will fail",
      });

      const failRes = await sendScheduledSendNow(failJob.id, {
        sendMailFn: async () => {
          throw new Error("SMTP auth failed: password=my-raw-secret");
        },
      });
      expect(failRes.ok).toBe(false);
      expect(failRes.statusCode).toBe(500);
      expect(failRes.record?.status).toBe("failed");
      expect(failRes.error).not.toContain("my-raw-secret");

      // Demo mode blocks POST /send-now, DELETE /[id], and legacy DELETE /api/scheduled-sends with HTTP 403
      const demoJob = createScheduledSend({
        accountId: acc.id,
        kind: "undo_grace",
        delaySeconds: 30,
        to: ["peer@example.com"],
        subject: "Demo Guard Test",
        textBody: "Hello",
        htmlBody: '<p>Hi</p><img src="cid:demo-1" />',
        inlineAttachments: [
          {
            cid: "demo-1",
            filename: "demo.png",
            mimeType: "image/png",
            content: VALID_PNG,
          },
        ],
      });

      const demoDbBefore = ctx.db
        .select()
        .from(scheduledSends)
        .where(eq(scheduledSends.id, demoJob.id))
        .get()!;
      const demoInlineMeta = JSON.parse(demoDbBefore.inlineAttachmentsJson) as Array<{
        storageKey: string;
      }>;
      const demoInlinePath = path.join(getStoragePaths().attachmentsDir, demoInlineMeta[0]!.storageKey);
      expect(fs.existsSync(demoInlinePath)).toBe(true);

      process.env.MAILDOCK_DEMO = "1";
      const demoSendNowRes = await sendScheduledNowRoute(
        buildLocalAuthedRequest(`/api/scheduled-sends/${demoJob.id}/send-now`, { method: "POST" }),
        { params: Promise.resolve({ id: demoJob.id }) }
      );
      expect(demoSendNowRes.status).toBe(403);
      expect(((await demoSendNowRes.json()) as { demoMode?: boolean }).demoMode).toBe(true);

      const demoDeleteRes = await deleteScheduledByIdRoute(
        buildLocalAuthedRequest(`/api/scheduled-sends/${demoJob.id}`, { method: "DELETE" }),
        { params: Promise.resolve({ id: demoJob.id }) }
      );
      expect(demoDeleteRes.status).toBe(403);
      expect(((await demoDeleteRes.json()) as { demoMode?: boolean }).demoMode).toBe(true);

      const demoLegacyDeleteRes = await deleteScheduledLegacyRoute(
        buildLocalAuthedRequest(`/api/scheduled-sends?id=${demoJob.id}`, { method: "DELETE" })
      );
      expect(demoLegacyDeleteRes.status).toBe(403);
      expect(((await demoLegacyDeleteRes.json()) as { demoMode?: boolean }).demoMode).toBe(true);

      // Defense-in-depth: direct cancelScheduledSend also blocks in Demo mode and leaves DB + file untouched
      const demoDirectCancel = cancelScheduledSend(demoJob.id);
      expect(demoDirectCancel.ok).toBe(false);
      expect(demoDirectCancel.statusCode).toBe(403);
      const demoDbAfter = ctx.db
        .select()
        .from(scheduledSends)
        .where(eq(scheduledSends.id, demoJob.id))
        .get()!;
      expect(demoDbAfter.status).toBe("pending");
      expect(fs.existsSync(demoInlinePath)).toBe(true);
    });

    it("supports retry or undo-to-edit after undo_grace send-now failure, prevents symlink traversal, and blocks send-now vs processDue race", async () => {
      const ctx = getDbContext();
      const acc = createAccount({
        provider: "custom",
        email: "recover@example.com",
        displayName: "Recover User",
        imapHost: "127.0.0.1",
        imapPort: 9993,
        imapSecurity: "plain",
        smtpHost: "127.0.0.1",
        smtpPort: 2525,
        smtpSecurity: "plain",
        username: "recover@example.com",
        secret: "recover-secret-123",
      });

      // 1. After a failed send-now on undo_grace, user can retry and succeed
      const retryJob = createScheduledSend({
        accountId: acc.id,
        kind: "undo_grace",
        delaySeconds: 60,
        to: ["dest@example.com"],
        subject: "Retryable Undo Mail",
        textBody: "Body for retry",
      });

      const firstAttempt = await sendScheduledSendNow(retryJob.id, {
        sendMailFn: async () => {
          throw new Error("Temporary SMTP timeout");
        },
      });
      expect(firstAttempt.ok).toBe(false);
      expect(firstAttempt.record?.status).toBe("failed");

      const retryAttempt = await sendScheduledSendNow(retryJob.id, {
        sendMailFn: async () => ({
          messageId: "msg-retry-ok",
          smtpMessageId: "<msg-retry-ok@example.com>",
        }),
      });
      expect(retryAttempt.ok).toBe(true);
      expect(retryAttempt.record?.status).toBe("sent");

      // 2. After a failed send-now on undo_grace, user can undo & recover full draft
      const undoAfterFailJob = createScheduledSend({
        accountId: acc.id,
        kind: "undo_grace",
        delaySeconds: 60,
        to: ["dest@example.com"],
        subject: "Undo After Fail",
        textBody: "Edit me after failure",
        htmlBody: "<p>Edit me after failure</p>",
      });

      const failRes = await sendScheduledSendNow(undoAfterFailJob.id, {
        sendMailFn: async () => {
          throw new Error("SMTP rejected");
        },
      });
      expect(failRes.ok).toBe(false);
      expect(failRes.record?.status).toBe("failed");

      const undoRes = await deleteScheduledByIdRoute(
        buildLocalAuthedRequest(`/api/scheduled-sends/${undoAfterFailJob.id}`, {
          method: "DELETE",
        }),
        { params: Promise.resolve({ id: undoAfterFailJob.id }) }
      );
      expect(undoRes.status).toBe(200);
      const undoJson = (await undoRes.json()) as {
        ok: boolean;
        draft: { subject: string; textBody: string; htmlBody: string };
      };
      expect(undoJson.ok).toBe(true);
      expect(undoJson.draft.subject).toBe("Undo After Fail");
      expect(undoJson.draft.textBody).toBe("Edit me after failure");

      // 3. Symlink traversal inside attachmentsDir is blocked on read and cleanup
      const { attachmentsDir } = getStoragePaths();
      fs.mkdirSync(attachmentsDir, { recursive: true, mode: 0o700 });
      const outsideSecretPath = path.join(env.rootDir, "outside-secret.txt");
      fs.writeFileSync(outsideSecretPath, "TOP-SECRET-OUTSIDE-FILE", "utf8");
      const symlinkKey = "sched-inline-symlink-test.bin";
      const symlinkPath = path.join(attachmentsDir, symlinkKey);
      fs.symlinkSync(outsideSecretPath, symlinkPath);

      const symJobId = "sym-test-job-1";
      const now = Date.now();
      ctx.db
        .insert(scheduledSends)
        .values({
          id: symJobId,
          accountId: acc.id,
          payloadJson: JSON.stringify({
            accountId: acc.id,
            to: ["dest@example.com"],
            subject: "Symlink Attack",
            textBody: "hi",
          }),
          sendAt: now + 60_000,
          status: "pending",
          kind: "undo_grace",
          htmlBody: '<p>Hi</p><img src="cid:sym-1" />',
          inlineAttachmentsJson: JSON.stringify([
            {
              cid: "sym-1",
              filename: "secret.png",
              mimeType: "image/png",
              size: 20,
              storageKey: symlinkKey,
            },
          ]),
          retryCount: 0,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      const symRes = await sendScheduledSendNow(symJobId, {
        sendMailFn: async () => {
          throw new Error("Should never reach sendMailFn for symlink attachment");
        },
      });
      expect(symRes.ok).toBe(false);
      expect(symRes.error).toContain("符号链接");
      // Cleanup/cancel must also never follow/unlink the outside target
      expect(fs.existsSync(outsideSecretPath)).toBe(true);
      fs.unlinkSync(symlinkPath);

      // 4. Race between sendScheduledSendNow and processDueScheduledSends sends at most once
      const smtp = await startMockSmtpServer();
      try {
        const raceAcc = createAccount({
          provider: "custom",
          email: "race@example.com",
          displayName: "Race User",
          imapHost: "127.0.0.1",
          imapPort: 9993,
          imapSecurity: "plain",
          smtpHost: "127.0.0.1",
          smtpPort: smtp.port,
          smtpSecurity: "plain",
          username: "race@example.com",
          secret: "race-secret",
        });

        const baseNow = Date.now();
        const raceJob = createScheduledSend(
          {
            accountId: raceAcc.id,
            kind: "undo_grace",
            delaySeconds: 30,
            to: ["dest@example.com"],
            subject: "Race Single Send",
            textBody: "Only once",
          },
          { nowMs: baseNow }
        );

        const [nowRes, procRes] = await Promise.all([
          sendScheduledSendNow(raceJob.id, { sendOptions: { allowLoopbackMock: true } }),
          processDueScheduledSends({
            nowMs: baseNow + 31_000,
            sendOptions: { allowLoopbackMock: true },
          }),
        ]);

        const totalSent = (nowRes.ok ? 1 : 0) + procRes.sent;
        expect(totalSent).toBe(1);
        expect(smtp.receivedRaw).toHaveLength(1);
      } finally {
        await smtp.close();
      }
    });
  });
});
