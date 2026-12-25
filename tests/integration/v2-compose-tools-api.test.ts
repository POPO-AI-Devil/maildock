import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { simpleParser } from "mailparser";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import nextConfig from "../../next.config";
import { PATCH as patchAccountRoute } from "@/app/api/accounts/[id]/route";
import { POST as postAccountsRoute } from "@/app/api/accounts/route";
import { POST as loginRoute } from "@/app/api/auth/login/route";
import { POST as backupExportRoute } from "@/app/api/backup/export/route";
import { GET as getContactsRoute } from "@/app/api/contacts/route";
import { GET as getCsrfRoute } from "@/app/api/csrf/route";
import {
  DELETE as deleteCustomFolderRoute,
  GET as getCustomFoldersRoute,
  POST as postCustomFolderRoute,
} from "@/app/api/folders/custom/route";
import { GET as previewAttachmentRoute } from "@/app/api/messages/[id]/attachments/[attId]/preview/route";
import { GET as exportEmlRoute } from "@/app/api/messages/[id]/export/route";
import { POST as moveMessageRoute } from "@/app/api/messages/[id]/move/route";
import { POST as snoozeMessageRoute } from "@/app/api/messages/[id]/snooze/route";
import { GET as getMessagesRoute } from "@/app/api/messages/route";
import { POST as sendMessageRoute } from "@/app/api/messages/send/route";
import { POST as applyRulesRoute } from "@/app/api/rules/apply/route";
import {
  DELETE as deleteRuleRoute,
  GET as getRulesRoute,
  PATCH as patchRuleRoute,
  POST as postRuleRoute,
} from "@/app/api/rules/route";
import { POST as processScheduledRoute } from "@/app/api/scheduled-sends/process/route";
import {
  DELETE as deleteScheduledRoute,
  GET as getScheduledRoute,
  POST as postScheduledRoute,
} from "@/app/api/scheduled-sends/route";
import { getDbContext } from "@/db";
import { attachments, contacts, messages } from "@/db/schema";
import {
  MAX_PENDING_SCHEDULED_SENDS,
  processDueScheduledSends,
} from "@/lib/mail/scheduled-send-service";
import { SESSION_COOKIE_NAME } from "@/lib/security/auth";
import { getStoragePaths } from "@/lib/security/config-isolation";
import {
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  generateCsrfPair,
} from "@/lib/security/http-guard";
import { hashPasswordScrypt } from "@/lib/security/password";
import { createIsolatedTestEnv, type IsolatedTestEnv } from "../helpers/test-env";
import { MockSmtpServer } from "../mocks/mock-smtp-server";

describe("Maildock v2.0 Compose, Preview, Rules, Snooze & Backup API Integration", () => {
  let env: IsolatedTestEnv;

  beforeEach(() => {
    env = createIsolatedTestEnv("maildock-v2-api-");
  });

  afterEach(() => {
    env.cleanup();
  });

  async function obtainLocalCsrfHeaders() {
    const csrfRes = await getCsrfRoute(
      new NextRequest("http://127.0.0.1:3000/api/csrf", { headers: { host: "127.0.0.1:3000" } })
    );
    const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
    const setCookie = csrfRes.headers.get("set-cookie") ?? "";
    const nonce =
      setCookie.match(new RegExp(`${CSRF_COOKIE_NAME}=([^;]+)`))?.[1] ??
      generateCsrfPair().nonce;

    return {
      host: "127.0.0.1:3000",
      origin: "http://127.0.0.1:3000",
      cookie: `${CSRF_COOKIE_NAME}=${nonce}`,
      [CSRF_HEADER_NAME]: csrfToken,
    };
  }

  it("supports full compose/forward/scheduled-send/preview/eml/rules/snooze/move/backup API flow", async () => {
    const smtp = new MockSmtpServer({
      cert: env.tlsCert,
      key: env.tlsKey,
      expectedUser: "alice@163.com",
      expectedPass: "alice-auth-code-secret",
    });
    const smtpPort = await smtp.start();

    try {
      const headers = await obtainLocalCsrfHeaders();

      // 1. Create account with signature
      const createAccRes = await postAccountsRoute(
        new NextRequest("http://127.0.0.1:3000/api/accounts", {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({
            provider: "163",
            email: "alice@163.com",
            displayName: "Alice Work",
            secret: "alice-auth-code-secret",
            signatureText: "Best,\nAlice",
            signatureHtml: "<p>Best,<br>Alice</p><script>evil()</script>",
            imapHost: "127.0.0.1",
            imapPort: 993,
            imapSecurity: "tls",
            smtpHost: "127.0.0.1",
            smtpPort,
            smtpSecurity: "tls",
          }),
        })
      );
      expect(createAccRes.status).toBe(201);
      const { account } = (await createAccRes.json()) as {
        account: { id: string; signatureText: string; signatureHtml: string };
      };
      expect(account.signatureText).toBe("Best,\nAlice");
      expect(account.signatureHtml).toBe("<p>Best,<br />Alice</p>");
      expect(account.signatureHtml).not.toContain("<script");

      // Update signature via PATCH
      const patchAccRes = await patchAccountRoute(
        new NextRequest(`http://127.0.0.1:3000/api/accounts/${account.id}`, {
          method: "PATCH",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({ signatureText: "Regards,\nAlice Chen" }),
        }),
        { params: Promise.resolve({ id: account.id }) }
      );
      expect(patchAccRes.status).toBe(200);
      const patchedAcc = (await patchAccRes.json()) as { account: { signatureText: string } };
      expect(patchedAcc.account.signatureText).toBe("Regards,\nAlice Chen");

      // 2. Seed an inbound message with PNG, PDF, HTML, and SVG attachments
      const ctx = getDbContext();
      const { attachmentsDir } = getStoragePaths();
      fs.mkdirSync(attachmentsDir, { recursive: true, mode: 0o700 });

      const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]);
      const pdfBytes = Buffer.from("%PDF-1.5\n%invoice-bytes");
      const htmlBytes = Buffer.from("<html><script>alert(1)</script></html>");
      const svgBytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');

      const writeAtt = (buf: Buffer) => {
        const key = `${crypto.randomUUID()}.bin`;
        fs.writeFileSync(path.join(attachmentsDir, key), buf, { mode: 0o600 });
        return key;
      };

      const msgId = crypto.randomUUID();
      const pngAttId = crypto.randomUUID();
      const pdfAttId = crypto.randomUUID();
      const htmlAttId = crypto.randomUUID();
      const svgAttId = crypto.randomUUID();
      const blockedAttId = crypto.randomUUID();
      const now = Date.now();

      ctx.db
        .insert(messages)
        .values({
          id: msgId,
          accountId: account.id,
          folderRole: "inbox",
          remoteFolder: "INBOX",
          imapUid: 101,
          messageId: "<inbound-101@partner.com>",
          subject: "季度发票与设计稿",
          fromName: "Partner Finance",
          fromAddress: "finance@partner.com",
          toJson: JSON.stringify([{ name: "Alice Work", address: "alice@163.com" }]),
          ccJson: JSON.stringify([{ name: "Manager", address: "manager@163.com" }]),
          textBody: "请查看随附 PDF 与 PNG。",
          rawHtmlBody: "<p>请查看随附 PDF 与 PNG。</p>",
          hasAttachments: true,
          listUnsubscribeUrl: "<https://partner.com/unsub?t=1>, <javascript:alert(1)>",
          dateMs: now - 10_000,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      ctx.db
        .insert(attachments)
        .values([
          {
            id: pngAttId,
            messageId: msgId,
            accountId: account.id,
            filename: "preview.png",
            mimeType: "image/png",
            size: pngBytes.length,
            isBlocked: false,
            storageKey: writeAtt(pngBytes),
            createdAt: now,
          },
          {
            id: pdfAttId,
            messageId: msgId,
            accountId: account.id,
            filename: "invoice.pdf",
            mimeType: "application/pdf",
            size: pdfBytes.length,
            isBlocked: false,
            storageKey: writeAtt(pdfBytes),
            createdAt: now,
          },
          {
            id: htmlAttId,
            messageId: msgId,
            accountId: account.id,
            filename: "tricky.html",
            mimeType: "text/html",
            size: htmlBytes.length,
            isBlocked: false,
            storageKey: writeAtt(htmlBytes),
            createdAt: now,
          },
          {
            id: svgAttId,
            messageId: msgId,
            accountId: account.id,
            filename: "vector.svg",
            mimeType: "image/svg+xml",
            size: svgBytes.length,
            isBlocked: false,
            storageKey: writeAtt(svgBytes),
            createdAt: now,
          },
          {
            id: blockedAttId,
            messageId: msgId,
            accountId: account.id,
            filename: "payload.exe",
            mimeType: "application/x-msdownload",
            size: 32,
            isBlocked: true,
            blockReason: "high risk",
            storageKey: null,
            createdAt: now,
          },
        ])
        .run();

      // 3. Contacts search API backfills & validates query length
      const contactsRes = await getContactsRoute(
        new NextRequest("http://127.0.0.1:3000/api/contacts?q=partner", {
          headers: { host: "127.0.0.1:3000" },
        })
      );
      expect(contactsRes.status).toBe(200);
      const contactsBody = (await contactsRes.json()) as {
        contacts: Array<{ email: string }>;
      };
      expect(contactsBody.contacts.some((c) => c.email === "finance@partner.com")).toBe(true);

      const longContactsRes = await getContactsRoute(
        new NextRequest(`http://127.0.0.1:3000/api/contacts?q=${"a".repeat(201)}`, {
          headers: { host: "127.0.0.1:3000" },
        })
      );
      expect(longContactsRes.status).toBe(400);

      // 4. Attachment preview endpoint: whitelist passes with strict CSP/nosniff/inline, HTML/SVG rejected
      const headersConfig = await nextConfig.headers!();
      const globalRe = new RegExp(`^${headersConfig[0]!.source}$`);
      expect(globalRe.test(`/api/messages/${msgId}/attachments/${pdfAttId}/preview`)).toBe(false);

      const pngPreview = await previewAttachmentRoute(
        new NextRequest(`http://127.0.0.1:3000/api/messages/${msgId}/attachments/${pngAttId}/preview`, {
          headers: { host: "127.0.0.1:3000" },
        }),
        { params: Promise.resolve({ id: msgId, attId: pngAttId }) }
      );
      expect(pngPreview.status).toBe(200);
      expect(pngPreview.headers.get("content-type")).toBe("image/png");
      expect(pngPreview.headers.get("x-content-type-options")).toBe("nosniff");
      expect(pngPreview.headers.get("content-disposition")).toContain("inline");
      expect(pngPreview.headers.get("content-security-policy")).toBe(
        "sandbox; default-src 'none'; img-src 'self' blob: data:; frame-ancestors 'self'"
      );

      // PDF preview drops sandbox directive (with %PDF- magic bytes + nosniff) so browser PDF viewer renders
      const pdfPreview = await previewAttachmentRoute(
        new NextRequest(`http://127.0.0.1:3000/api/messages/${msgId}/attachments/${pdfAttId}/preview`, {
          headers: { host: "127.0.0.1:3000" },
        }),
        { params: Promise.resolve({ id: msgId, attId: pdfAttId }) }
      );
      expect(pdfPreview.status).toBe(200);
      expect(pdfPreview.headers.get("content-type")).toBe("application/pdf");
      expect(pdfPreview.headers.get("x-content-type-options")).toBe("nosniff");
      expect(pdfPreview.headers.get("content-disposition")).toContain("inline");
      expect(pdfPreview.headers.get("content-security-policy")).toBe(
        "default-src 'none'; object-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'"
      );

      const htmlPreview = await previewAttachmentRoute(
        new NextRequest(`http://127.0.0.1:3000/api/messages/${msgId}/attachments/${htmlAttId}/preview`, {
          headers: { host: "127.0.0.1:3000" },
        }),
        { params: Promise.resolve({ id: msgId, attId: htmlAttId }) }
      );
      expect(htmlPreview.status).toBe(403);
      expect(htmlPreview.headers.get("x-content-type-options")).toBe("nosniff");

      const svgPreview = await previewAttachmentRoute(
        new NextRequest(`http://127.0.0.1:3000/api/messages/${msgId}/attachments/${svgAttId}/preview`, {
          headers: { host: "127.0.0.1:3000" },
        }),
        { params: Promise.resolve({ id: msgId, attId: svgAttId }) }
      );
      expect(svgPreview.status).toBe(403);
      expect(svgPreview.headers.get("x-content-type-options")).toBe("nosniff");

      const missingPreview = await previewAttachmentRoute(
        new NextRequest(`http://127.0.0.1:3000/api/messages/${msgId}/attachments/nonexistent/preview`, {
          headers: { host: "127.0.0.1:3000" },
        }),
        { params: Promise.resolve({ id: msgId, attId: "nonexistent" }) }
      );
      expect(missingPreview.status).toBe(404);
      expect(missingPreview.headers.get("x-content-type-options")).toBe("nosniff");

      // 5. .eml export endpoint
      const emlRes = await exportEmlRoute(
        new NextRequest(`http://127.0.0.1:3000/api/messages/${msgId}/export`, {
          headers: { host: "127.0.0.1:3000" },
        }),
        { params: Promise.resolve({ id: msgId }) }
      );
      expect(emlRes.status).toBe(200);
      expect(emlRes.headers.get("content-disposition")).toContain("attachment;");
      expect(emlRes.headers.get("x-content-type-options")).toBe("nosniff");
      const emlBuf = Buffer.from(await emlRes.arrayBuffer());
      const parsedEml = await simpleParser(emlBuf);
      expect(parsedEml.subject).toBe("季度发票与设计稿");
      expect(parsedEml.attachments.map((a) => a.filename)).toEqual(
        expect.arrayContaining(["preview.png", "invoice.pdf"])
      );
      expect(parsedEml.attachments.some((a) => a.filename === "payload.exe")).toBe(false);

      // 6. Forward message preserving original PDF attachment + auto-upserting new recipient
      const forwardRes = await sendMessageRoute(
        new NextRequest("http://127.0.0.1:3000/api/messages/send", {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({
            accountId: account.id,
            to: ["auditor@external.org"],
            subject: "Fwd: 季度发票与设计稿",
            textBody: "转呈审计查收。",
            forwardAttachments: [{ messageId: msgId, attachmentId: pdfAttId }],
          }),
        })
      );
      expect(forwardRes.status).toBe(201);
      expect(smtp.receivedMessages).toHaveLength(1);
      const fwdParsed = await simpleParser(smtp.receivedMessages[0]!.raw);
      expect(fwdParsed.attachments).toHaveLength(1);
      expect(fwdParsed.attachments[0]?.filename).toBe("invoice.pdf");
      expect(fwdParsed.attachments[0]?.content.toString("utf8")).toContain("%PDF-1.5");

      // Forwarding a blocked attachment must fail with 403/400
      const badForwardRes = await sendMessageRoute(
        new NextRequest("http://127.0.0.1:3000/api/messages/send", {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({
            accountId: account.id,
            to: ["auditor@external.org"],
            subject: "Bad Forward",
            textBody: "Should block",
            forwardAttachments: [{ messageId: msgId, attachmentId: blockedAttId }],
          }),
        })
      );
      expect(badForwardRes.status).toBe(400);

      // Malformed forwardAttachments JSON in multipart/form-data returns sanitized 400
      const malformedForm = new FormData();
      malformedForm.set("accountId", account.id);
      malformedForm.set("to", "auditor@external.org");
      malformedForm.set("subject", "Malformed");
      malformedForm.set("textBody", "Test");
      malformedForm.set("forwardAttachments", "{bad-json");
      const malformedForwardRes = await sendMessageRoute(
        new NextRequest("http://127.0.0.1:3000/api/messages/send", {
          method: "POST",
          headers,
          body: malformedForm,
        })
      );
      expect(malformedForwardRes.status).toBe(400);
      const malformedErr = (await malformedForwardRes.json()) as { error: string };
      expect(malformedErr.error).toBe("请求 JSON 或附件引用格式无效");

      // Sent recipient was upserted into contacts
      const auditorRow = ctx.db
        .select()
        .from(contacts)
        .where(eq(contacts.email, "auditor@external.org"))
        .get();
      expect(auditorRow).toBeDefined();

      // 7. Scheduled sends: past time rejected, cancel works, due send processes via SMTP
      const pastSched = await postScheduledRoute(
        new NextRequest("http://127.0.0.1:3000/api/scheduled-sends", {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({
            accountId: account.id,
            sendAt: Date.now() - 10_000,
            to: ["later@example.com"],
            subject: "Past",
            textBody: "Fail",
          }),
        })
      );
      expect(pastSched.status).toBe(400);

      const futureTime = Date.now() + 120_000;
      const schedCreateRes = await postScheduledRoute(
        new NextRequest("http://127.0.0.1:3000/api/scheduled-sends", {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({
            accountId: account.id,
            sendAt: futureTime,
            to: ["scheduled@example.com"],
            subject: "定时发送测试",
            textBody: "准时到达。",
            attachments: [
              {
                filename: "note.txt",
                mimeType: "text/plain",
                contentBase64: Buffer.from("定时附件", "utf8").toString("base64"),
              },
            ],
          }),
        })
      );
      expect(schedCreateRes.status).toBe(201);
      const { scheduledSend } = (await schedCreateRes.json()) as {
        scheduledSend: { id: string; status: string };
      };
      expect(scheduledSend.status).toBe("pending");

      const schedListRes = await getScheduledRoute(
        new NextRequest("http://127.0.0.1:3000/api/scheduled-sends?status=pending", {
          headers: { host: "127.0.0.1:3000" },
        })
      );
      expect(schedListRes.status).toBe(200);
      const schedListData = (await schedListRes.json()) as {
        scheduledSends: Array<{ id: string }>;
      };
      expect(schedListData.scheduledSends).toHaveLength(1);

      // Simulate due clock & execute processDueScheduledSends()
      const procRes = await processDueScheduledSends({ nowMs: futureTime + 1000 });
      expect(procRes.processed).toBe(1);
      expect(procRes.sent).toBe(1);
      expect(smtp.receivedMessages).toHaveLength(2);
      const schedParsed = await simpleParser(smtp.receivedMessages[1]!.raw);
      expect(schedParsed.subject).toBe("定时发送测试");
      expect(schedParsed.attachments[0]?.filename).toBe("note.txt");

      // Create another scheduled send & cancel it via DELETE
      const cancelTargetRes = await postScheduledRoute(
        new NextRequest("http://127.0.0.1:3000/api/scheduled-sends", {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({
            accountId: account.id,
            sendAt: Date.now() + 300_000,
            to: ["cancel@example.com"],
            subject: "Will cancel",
            textBody: "Cancel me",
          }),
        })
      );
      const cancelTarget = (await cancelTargetRes.json()) as {
        scheduledSend: { id: string };
      };
      const delSchedRes = await deleteScheduledRoute(
        new NextRequest(
          `http://127.0.0.1:3000/api/scheduled-sends?id=${cancelTarget.scheduledSend.id}`,
          { method: "DELETE", headers }
        )
      );
      expect(delSchedRes.status).toBe(200);

      // Exceeding MAX_PENDING_SCHEDULED_SENDS returns HTTP 429
      const createdIds: string[] = [];
      for (let i = 0; i < MAX_PENDING_SCHEDULED_SENDS; i++) {
        const res = await postScheduledRoute(
          new NextRequest("http://127.0.0.1:3000/api/scheduled-sends", {
            method: "POST",
            headers: { ...headers, "content-type": "application/json" },
            body: JSON.stringify({
              accountId: account.id,
              sendAt: Date.now() + 600_000 + i * 1000,
              to: ["queue@example.com"],
              subject: `Queue item ${i}`,
              textBody: "Body",
            }),
          })
        );
        expect(res.status).toBe(201);
        const body = (await res.json()) as { scheduledSend: { id: string } };
        createdIds.push(body.scheduledSend.id);
      }
      const overflowSchedRes = await postScheduledRoute(
        new NextRequest("http://127.0.0.1:3000/api/scheduled-sends", {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({
            accountId: account.id,
            sendAt: Date.now() + 900_000,
            to: ["queue@example.com"],
            subject: "Overflow",
            textBody: "Body",
          }),
        })
      );
      expect(overflowSchedRes.status).toBe(429);
      for (const sid of createdIds) {
        await deleteScheduledRoute(
          new NextRequest(`http://127.0.0.1:3000/api/scheduled-sends?id=${sid}`, {
            method: "DELETE",
            headers,
          })
        );
      }

      // 8. Snooze & Custom Folders API
      const snoozeUntil = Date.now() + 60 * 60 * 1000;
      const snoozeRes = await snoozeMessageRoute(
        new NextRequest(`http://127.0.0.1:3000/api/messages/${msgId}/snooze`, {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({ snoozedUntil: snoozeUntil }),
        }),
        { params: Promise.resolve({ id: msgId }) }
      );
      expect(snoozeRes.status).toBe(200);

      const inboxWhileSnoozed = await getMessagesRoute(
        new NextRequest("http://127.0.0.1:3000/api/messages?folder=inbox", {
          headers: { host: "127.0.0.1:3000" },
        })
      );
      const inboxIds = ((await inboxWhileSnoozed.json()) as { messages: Array<{ id: string }> })
        .messages;
      expect(inboxIds.some((m) => m.id === msgId)).toBe(false);

      const snoozedView = await getMessagesRoute(
        new NextRequest("http://127.0.0.1:3000/api/messages?folder=snoozed", {
          headers: { host: "127.0.0.1:3000" },
        })
      );
      const snoozedList = ((await snoozedView.json()) as { messages: Array<{ id: string }> }).messages;
      expect(snoozedList.some((m) => m.id === msgId)).toBe(true);

      // Clear snooze
      await snoozeMessageRoute(
        new NextRequest(`http://127.0.0.1:3000/api/messages/${msgId}/snooze`, {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({ snoozedUntil: null }),
        }),
        { params: Promise.resolve({ id: msgId }) }
      );

      // Reject unsafe folder traversal name
      const badMoveRes = await moveMessageRoute(
        new NextRequest(`http://127.0.0.1:3000/api/messages/${msgId}/move`, {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({ customFolder: "../escape" }),
        }),
        { params: Promise.resolve({ id: msgId }) }
      );
      expect(badMoveRes.status).toBe(400);

      const moveRes = await moveMessageRoute(
        new NextRequest(`http://127.0.0.1:3000/api/messages/${msgId}/move`, {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({ customFolder: "重要财务" }),
        }),
        { params: Promise.resolve({ id: msgId }) }
      );
      expect(moveRes.status).toBe(200);

      const customListRes = await getMessagesRoute(
        new NextRequest(
          `http://127.0.0.1:3000/api/messages?customFolder=${encodeURIComponent("重要财务")}`,
          { headers: { host: "127.0.0.1:3000" } }
        )
      );
      const customMsgs = ((await customListRes.json()) as { messages: Array<{ id: string }> })
        .messages;
      expect(customMsgs.map((m) => m.id)).toEqual([msgId]);

      const customFoldersRes = await getCustomFoldersRoute(
        new NextRequest("http://127.0.0.1:3000/api/folders/custom", {
          headers: { host: "127.0.0.1:3000" },
        })
      );
      const customFoldersData = (await customFoldersRes.json()) as {
        folders: Array<{ name: string; count: number }>;
      };
      expect(customFoldersData.folders).toEqual([{ name: "重要财务", count: 1 }]);

      await postCustomFolderRoute(
        new NextRequest("http://127.0.0.1:3000/api/folders/custom", {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({ name: "临时待删" }),
        })
      );
      const delFolderRes = await deleteCustomFolderRoute(
        new NextRequest(
          `http://127.0.0.1:3000/api/folders/custom?name=${encodeURIComponent("临时待删")}`,
          { method: "DELETE", headers }
        )
      );
      expect(delFolderRes.status).toBe(200);

      // 9. Rules API (ReDoS rejection + CRUD + apply)
      const redosRes = await postRuleRoute(
        new NextRequest("http://127.0.0.1:3000/api/rules", {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({
            name: "ReDoS attempt",
            conditions: [{ field: "subject", operator: "matches_regex", value: "(a+)+$" }],
            actions: [{ type: "archive" }],
          }),
        })
      );
      expect(redosRes.status).toBe(400);

      const ruleRes = await postRuleRoute(
        new NextRequest("http://127.0.0.1:3000/api/rules", {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({
            name: "Star partner emails",
            conditions: [{ field: "from", operator: "contains", value: "partner.com" }],
            actions: [{ type: "star" }, { type: "mark_read" }],
          }),
        })
      );
      expect(ruleRes.status).toBe(201);
      const { rule } = (await ruleRes.json()) as { rule: { id: string } };

      const listRulesRes = await getRulesRoute(
        new NextRequest("http://127.0.0.1:3000/api/rules", {
          headers: { host: "127.0.0.1:3000" },
        })
      );
      expect(((await listRulesRes.json()) as { rules: unknown[] }).rules).toHaveLength(1);

      const applyRes = await applyRulesRoute(
        new NextRequest("http://127.0.0.1:3000/api/rules/apply", {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({ ruleId: rule.id }),
        })
      );
      expect(applyRes.status).toBe(200);
      expect(((await applyRes.json()) as { matched: number }).matched).toBe(1);

      const patchRuleRes = await patchRuleRoute(
        new NextRequest("http://127.0.0.1:3000/api/rules", {
          method: "PATCH",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({ id: rule.id, enabled: false }),
        })
      );
      expect(patchRuleRes.status).toBe(200);

      const delRuleRes = await deleteRuleRoute(
        new NextRequest(`http://127.0.0.1:3000/api/rules?id=${rule.id}`, {
          method: "DELETE",
          headers,
        })
      );
      expect(delRuleRes.status).toBe(200);

      // 10. Non-sensitive backup export API
      const backupRes = await backupExportRoute(
        new NextRequest("http://127.0.0.1:3000/api/backup/export", {
          method: "POST",
          headers,
        })
      );
      expect(backupRes.status).toBe(200);
      expect(backupRes.headers.get("content-disposition")).toContain("attachment;");
      expect(backupRes.headers.get("x-content-type-options")).toBe("nosniff");
      const backupText = await backupRes.text();
      expect(backupText).not.toContain("alice-auth-code-secret");
      expect(backupText).not.toContain("encryptedSecret");
      expect(backupText).not.toContain("encryptedOauthTokens");
      const backupObj = JSON.parse(backupText) as {
        version: string;
        accounts: Array<{ email: string }>;
        messagesMetadata: Array<{ id: string }>;
      };
      expect(backupObj.version).toBe("2.0");
      expect(backupObj.accounts[0]?.email).toBe("alice@163.com");
      expect(backupObj.messagesMetadata.some((m) => m.id === msgId)).toBe(true);
    } finally {
      await smtp.stop();
    }
  });

  it("enforces online authentication (401) and CSRF (403) across all new v2 API routes", async () => {
    const PUBLIC_ORIGIN = "https://mail.example.com";
    const USERNAME = "admin@example.com";
    const PASSWORD = "StrongOnlinePassword#2026";
    process.env.MAILDOCK_MODE = "online";
    process.env.MAILDOCK_TRUST_PROXY = "true";
    process.env.MAILDOCK_PUBLIC_ORIGIN = PUBLIC_ORIGIN;
    process.env.MAILDOCK_AUTH_USERNAME = USERNAME;
    process.env.MAILDOCK_AUTH_PASSWORD_HASH = hashPasswordScrypt(PASSWORD);

    const makeOnlineReq = (
      pathname: string,
      init: { method?: string; headers?: Record<string, string>; body?: string } = {}
    ) =>
      new NextRequest(`${PUBLIC_ORIGIN}${pathname}`, {
        method: init.method ?? "GET",
        headers: {
          host: "mail.example.com",
          "x-forwarded-proto": "https",
          "x-forwarded-for": "203.0.113.10",
          ...init.headers,
        },
        body: init.body,
      });

    // Unauthenticated requests must all return 401
    expect((await getContactsRoute(makeOnlineReq("/api/contacts?q=a"))).status).toBe(401);
    expect((await getScheduledRoute(makeOnlineReq("/api/scheduled-sends"))).status).toBe(401);
    expect((await getRulesRoute(makeOnlineReq("/api/rules"))).status).toBe(401);
    expect((await getCustomFoldersRoute(makeOnlineReq("/api/folders/custom"))).status).toBe(401);
    expect(
      (
        await previewAttachmentRoute(
          makeOnlineReq("/api/messages/m1/attachments/a1/preview"),
          { params: Promise.resolve({ id: "m1", attId: "a1" }) }
        )
      ).status
    ).toBe(401);
    expect(
      (
        await exportEmlRoute(makeOnlineReq("/api/messages/m1/export"), {
          params: Promise.resolve({ id: "m1" }),
        })
      ).status
    ).toBe(401);
    expect(
      (
        await backupExportRoute(
          makeOnlineReq("/api/backup/export", {
            method: "POST",
            headers: { origin: PUBLIC_ORIGIN },
          })
        )
      ).status
    ).toBe(401);
    expect(
      (
        await processScheduledRoute(
          makeOnlineReq("/api/scheduled-sends/process", {
            method: "POST",
            headers: { origin: PUBLIC_ORIGIN },
          })
        )
      ).status
    ).toBe(401);

    // Login and verify authenticated access works while missing CSRF returns 403
    const csrfRes = await getCsrfRoute(makeOnlineReq("/api/csrf"));
    const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
    const csrfNonce =
      (csrfRes.headers.get("set-cookie") ?? "").match(
        new RegExp(`${CSRF_COOKIE_NAME}=([^;]+)`)
      )?.[1] ?? "";

    const loginRes = await loginRoute(
      makeOnlineReq("/api/auth/login", {
        method: "POST",
        headers: {
          origin: PUBLIC_ORIGIN,
          "content-type": "application/json",
          cookie: `${CSRF_COOKIE_NAME}=${csrfNonce}`,
          [CSRF_HEADER_NAME]: csrfToken,
        },
        body: JSON.stringify({ username: USERNAME, password: PASSWORD }),
      })
    );
    expect(loginRes.status).toBe(200);
    const sessionToken =
      (loginRes.headers.get("set-cookie") ?? "").match(
        new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`)
      )?.[1] ?? "";
    const authCookie = `${CSRF_COOKIE_NAME}=${csrfNonce}; ${SESSION_COOKIE_NAME}=${sessionToken}`;

    // Authenticated GET succeeds
    expect(
      (await getContactsRoute(makeOnlineReq("/api/contacts?q=", { headers: { cookie: authCookie } })))
        .status
    ).toBe(200);

    // Authenticated POST without CSRF fails with 403
    expect(
      (
        await backupExportRoute(
          makeOnlineReq("/api/backup/export", {
            method: "POST",
            headers: { origin: PUBLIC_ORIGIN, cookie: authCookie },
          })
        )
      ).status
    ).toBe(403);

    // Authenticated POST with CSRF succeeds
    expect(
      (
        await backupExportRoute(
          makeOnlineReq("/api/backup/export", {
            method: "POST",
            headers: {
              origin: PUBLIC_ORIGIN,
              cookie: authCookie,
              [CSRF_HEADER_NAME]: csrfToken,
            },
          })
        )
      ).status
    ).toBe(200);
  });
});
