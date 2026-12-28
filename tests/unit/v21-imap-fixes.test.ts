import crypto from "node:crypto";
import dns from "node:dns/promises";
import type { ImapFlow } from "imapflow";
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as batchMessagesRoute } from "@/app/api/messages/batch/route";
import { GET as getMessagesRoute } from "@/app/api/messages/route";
import { getDbContext } from "@/db";
import { attachments, folders, messages } from "@/db/schema";
import { upsertMessageFts } from "@/db/search";
import { resolveFinanceTrackerUrl } from "@/lib/integrations/finance-tracker";
import { createAccount } from "@/lib/mail/account-service";
import {
  batchUpdateMessageState,
  DEFAULT_JUNK_TRASH_INITIAL_LIMIT,
  syncAccount,
  updateMessageState,
} from "@/lib/mail/imap-sync";
import { listMessages } from "@/lib/mail/message-service";
import {
  mapRemoteFolderToRole,
  normalizeMessageId,
  providerAutoSavesSent,
} from "@/lib/mail/providers";
import { sendMailViaAccount } from "@/lib/mail/smtp-send";
import {
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  generateCsrfPair,
} from "@/lib/security/http-guard";
import {
  assertSafeHostLiteral,
  getAllowedPrivateMailHosts,
  isBlockedIpAddress,
  isCloudMetadataIp,
  isUnsafeRemoteUrl,
  resolveAndPinHost,
  SsrfBlockedError,
} from "@/lib/security/ssrf";
import { createIsolatedTestEnv, type IsolatedTestEnv } from "../helpers/test-env";
import { MockImapServer } from "../mocks/mock-imap-server";
import { MockSmtpServer } from "../mocks/mock-smtp-server";

function makeRawEmail(opts: {
  from: string;
  to: string;
  subject: string;
  text: string;
  messageId: string;
  date?: string;
}): Buffer {
  return Buffer.from(
    [
      `From: ${opts.from}`,
      `To: ${opts.to}`,
      `Subject: =?UTF-8?B?${Buffer.from(opts.subject, "utf8").toString("base64")}?=`,
      `Message-ID: ${opts.messageId}`,
      `Date: ${opts.date ?? "Thu, 25 Dec 2026 10:00:00 +0800"}`,
      `MIME-Version: 1.0`,
      `Content-Type: text/plain; charset=utf-8`,
      `Content-Transfer-Encoding: base64`,
      ``,
      Buffer.from(opts.text, "utf8").toString("base64"),
      ``,
    ].join("\r\n")
  );
}

describe("v2.1 IMAP Engine & SSRF Hardening Fixes", () => {
  let env: IsolatedTestEnv;
  const savedAllowedPrivateHosts = process.env.MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS;

  beforeEach(() => {
    delete process.env.MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS;
    env = createIsolatedTestEnv("maildock-v21-imap-");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (savedAllowedPrivateHosts === undefined) {
      delete process.env.MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS;
    } else {
      process.env.MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS = savedAllowedPrivateHosts;
    }
    env.cleanup();
  });

  describe("1. Batch IMAP single-connection reuse", () => {
    it("reuses a single IMAP connection and mailbox lock for 10 messages in the same (accountId, remoteFolder)", async () => {
      const account = createAccount({
        provider: "qq",
        email: "batch10@qq.com",
        secret: "auth-secret-1234",
        imapHost: "127.0.0.1",
        imapPort: 993,
        imapSecurity: "tls",
        smtpHost: "127.0.0.1",
        smtpPort: 465,
        smtpSecurity: "tls",
      });

      const ctx = getDbContext();
      const now = Date.now();
      const msgIds: string[] = [];
      for (let i = 1; i <= 10; i++) {
        const id = crypto.randomUUID();
        msgIds.push(id);
        ctx.db
          .insert(messages)
          .values({
            id,
            accountId: account.id,
            folderRole: "inbox",
            remoteFolder: "INBOX",
            imapUid: 100 + i,
            messageId: `<batch-${i}@example.com>`,
            subject: `Batch test #${i}`,
            fromName: "Sender",
            fromAddress: "sender@example.com",
            toJson: JSON.stringify([{ name: "", address: account.email }]),
            ccJson: "[]",
            snippet: "body",
            textBody: "body",
            isRead: false,
            isStarred: false,
            isArchived: false,
            hasAttachments: false,
            dateMs: now - i * 1000,
            createdAt: now,
            updatedAt: now,
          })
          .run();
      }

      let createClientCalls = 0;
      let connectCalls = 0;
      let lockCalls = 0;
      let logoutCalls = 0;
      const flagsAddCalls: Array<{ range: unknown; flags: string[]; opts: unknown }> = [];

      const mockClientFactory = async () => {
        createClientCalls += 1;
        const fakeClient = {
          capabilities: new Set<string>(),
          connect: async () => {
            connectCalls += 1;
          },
          getMailboxLock: async (path: string) => {
            expect(path).toBe("INBOX");
            lockCalls += 1;
            return { release: () => undefined };
          },
          messageFlagsAdd: async (range: unknown, flags: string[], opts: unknown) => {
            flagsAddCalls.push({ range, flags, opts });
            return true;
          },
          logout: async () => {
            logoutCalls += 1;
          },
          close: () => undefined,
        };
        return fakeClient as unknown as ImapFlow;
      };

      const res = await batchUpdateMessageState(msgIds, "markRead", {
        createImapClient: mockClientFactory,
      });

      expect(res).toEqual({
        ok: true,
        updated: 10,
        failed: 0,
        errors: [],
      });
      expect(createClientCalls).toBe(1);
      expect(connectCalls).toBe(1);
      expect(lockCalls).toBe(1);
      expect(logoutCalls).toBe(1);
      expect(flagsAddCalls).toHaveLength(1);
      expect(flagsAddCalls[0]).toEqual({
        range: [101, 102, 103, 104, 105, 106, 107, 108, 109, 110],
        flags: ["\\Seen"],
        opts: { uid: true },
      });

      const updatedRows = ctx.db
        .select()
        .from(messages)
        .where(eq(messages.accountId, account.id))
        .all();
      expect(updatedRows).toHaveLength(10);
      expect(updatedRows.every((r) => r.isRead === true)).toBe(true);
    });

    it("isolates single-account failure, updates healthy accounts & local-only rows, and reports { updated, failed, errors }", async () => {
      const accOk = createAccount({
        provider: "qq",
        email: "healthy@qq.com",
        secret: "ok-pass",
        imapHost: "127.0.0.1",
        imapPort: 993,
        imapSecurity: "tls",
        smtpHost: "127.0.0.1",
        smtpPort: 465,
        smtpSecurity: "tls",
      });
      const accFail = createAccount({
        provider: "163",
        email: "broken@163.com",
        secret: "bad-pass",
        imapHost: "127.0.0.1",
        imapPort: 993,
        imapSecurity: "tls",
        smtpHost: "127.0.0.1",
        smtpPort: 465,
        smtpSecurity: "tls",
      });

      const ctx = getDbContext();
      const now = Date.now();
      const okRemoteId = crypto.randomUUID();
      const localOnlyId = crypto.randomUUID();
      const failRemoteId = crypto.randomUUID();
      const missingId = "non-existent-id";

      ctx.db
        .insert(messages)
        .values([
          {
            id: okRemoteId,
            accountId: accOk.id,
            folderRole: "inbox",
            remoteFolder: "INBOX",
            imapUid: 10,
            subject: "Healthy msg",
            fromName: "A",
            fromAddress: "a@example.com",
            toJson: "[]",
            ccJson: "[]",
            snippet: "ok",
            textBody: "ok",
            isRead: false,
            isStarred: false,
            isArchived: false,
            hasAttachments: false,
            dateMs: now,
            createdAt: now,
            updatedAt: now,
          },
          {
            id: localOnlyId,
            accountId: accOk.id,
            folderRole: "sent",
            remoteFolder: "Sent",
            imapUid: null,
            subject: "Local only sent",
            fromName: "Me",
            fromAddress: accOk.email,
            toJson: "[]",
            ccJson: "[]",
            snippet: "local",
            textBody: "local",
            isRead: true,
            isStarred: false,
            isArchived: false,
            hasAttachments: false,
            dateMs: now,
            createdAt: now,
            updatedAt: now,
          },
          {
            id: failRemoteId,
            accountId: accFail.id,
            folderRole: "inbox",
            remoteFolder: "INBOX",
            imapUid: 20,
            subject: "Broken account msg",
            fromName: "B",
            fromAddress: "b@example.com",
            toJson: "[]",
            ccJson: "[]",
            snippet: "fail",
            textBody: "fail",
            isRead: false,
            isStarred: false,
            isArchived: false,
            hasAttachments: false,
            dateMs: now,
            createdAt: now,
            updatedAt: now,
          },
        ])
        .run();

      const res = await batchUpdateMessageState(
        [okRemoteId, localOnlyId, failRemoteId, missingId],
        "star",
        {
          createImapClient: async (account) => {
            if (account.id === accFail.id) {
              throw Object.assign(new Error("Invalid credentials"), {
                authenticationFailed: true,
              });
            }
            return {
              capabilities: new Set<string>(),
              connect: async () => undefined,
              getMailboxLock: async () => ({ release: () => undefined }),
              messageFlagsAdd: async () => true,
              logout: async () => undefined,
              close: () => undefined,
            } as unknown as ImapFlow;
          },
        }
      );

      expect(res.ok).toBe(false);
      expect(res.updated).toBe(2);
      expect(res.failed).toBe(2);
      expect(res.errors).toHaveLength(2);
      expect(res.errors.some((e) => e.messageIds.includes(missingId))).toBe(true);
      expect(
        res.errors.some((e) => e.accountId === accFail.id && e.messageIds.includes(failRemoteId))
      ).toBe(true);

      // Healthy remote + local-only updated; broken account preserved intact
      expect(ctx.db.select().from(messages).where(eq(messages.id, okRemoteId)).get()!.isStarred).toBe(
        true
      );
      expect(ctx.db.select().from(messages).where(eq(messages.id, localOnlyId)).get()!.isStarred).toBe(
        true
      );
      expect(
        ctx.db.select().from(messages).where(eq(messages.id, failRemoteId)).get()!.isStarred
      ).toBe(false);
    });

    it("isolates client.list() failures during archive/moveToTrash and closes client on connect() errors without blocking other accounts", async () => {
      const accListFail = createAccount({
        provider: "163",
        email: "listfail@163.com",
        secret: "listfail-pass",
        imapHost: "127.0.0.1",
        imapPort: 993,
        imapSecurity: "tls",
        smtpHost: "127.0.0.1",
        smtpPort: 465,
        smtpSecurity: "tls",
      });
      const accConnectFail = createAccount({
        provider: "qq",
        email: "connfail@qq.com",
        secret: "connfail-pass",
        imapHost: "127.0.0.1",
        imapPort: 993,
        imapSecurity: "tls",
        smtpHost: "127.0.0.1",
        smtpPort: 465,
        smtpSecurity: "tls",
      });
      const accHealthy = createAccount({
        provider: "gmail",
        email: "healthy-after-fail@gmail.com",
        secret: "healthy-pass",
        imapHost: "127.0.0.1",
        imapPort: 993,
        imapSecurity: "tls",
        smtpHost: "127.0.0.1",
        smtpPort: 465,
        smtpSecurity: "tls",
      });

      const ctx = getDbContext();
      const now = Date.now();
      const msgListFailId = crypto.randomUUID();
      const msgConnFailId = crypto.randomUUID();
      const msgHealthyId = crypto.randomUUID();

      ctx.db
        .insert(folders)
        .values({
          id: crypto.randomUUID(),
          accountId: accHealthy.id,
          remotePath: "[Gmail]/All Mail",
          rawPath: "[Gmail]/All Mail",
          role: "all",
          specialUse: "\\All",
          delimiter: "/",
          uidValidity: 1001,
          lastUid: 0,
        })
        .run();

      ctx.db
        .insert(messages)
        .values([
          {
            id: msgListFailId,
            accountId: accListFail.id,
            folderRole: "inbox",
            remoteFolder: "INBOX",
            imapUid: 11,
            subject: "List fails",
            fromName: "A",
            fromAddress: "a@example.com",
            toJson: "[]",
            ccJson: "[]",
            snippet: "a",
            textBody: "a",
            isRead: false,
            isStarred: false,
            isArchived: false,
            hasAttachments: false,
            dateMs: now,
            createdAt: now,
            updatedAt: now,
          },
          {
            id: msgConnFailId,
            accountId: accConnectFail.id,
            folderRole: "inbox",
            remoteFolder: "INBOX",
            imapUid: 22,
            subject: "Connect fails",
            fromName: "B",
            fromAddress: "b@example.com",
            toJson: "[]",
            ccJson: "[]",
            snippet: "b",
            textBody: "b",
            isRead: false,
            isStarred: false,
            isArchived: false,
            hasAttachments: false,
            dateMs: now,
            createdAt: now,
            updatedAt: now,
          },
          {
            id: msgHealthyId,
            accountId: accHealthy.id,
            folderRole: "inbox",
            remoteFolder: "INBOX",
            imapUid: 33,
            subject: "Healthy archive",
            fromName: "C",
            fromAddress: "c@example.com",
            toJson: "[]",
            ccJson: "[]",
            snippet: "c",
            textBody: "c",
            isRead: false,
            isStarred: false,
            isArchived: false,
            hasAttachments: false,
            dateMs: now,
            createdAt: now,
            updatedAt: now,
          },
        ])
        .run();

      let listFailLogoutCalls = 0;
      let connFailCloseCalls = 0;

      const res = await batchUpdateMessageState(
        [msgListFailId, msgConnFailId, msgHealthyId],
        "archive",
        {
          createImapClient: async (account) => {
            if (account.id === accListFail.id) {
              return {
                capabilities: new Set<string>(),
                connect: async () => undefined,
                list: async () => {
                  throw Object.assign(new Error("LIST command timeout"), { code: "ETIMEDOUT" });
                },
                logout: async () => {
                  listFailLogoutCalls += 1;
                },
                close: () => undefined,
              } as unknown as ImapFlow;
            }
            if (account.id === accConnectFail.id) {
              return {
                capabilities: new Set<string>(),
                connect: async () => {
                  throw Object.assign(new Error("ECONNREFUSED"), { code: "ECONNREFUSED" });
                },
                logout: async () => undefined,
                close: () => {
                  connFailCloseCalls += 1;
                },
              } as unknown as ImapFlow;
            }
            return {
              capabilities: new Set<string>(),
              connect: async () => undefined,
              getMailboxLock: async () => ({ release: () => undefined }),
              messageMove: async () => ({ uidMap: new Map([[33, 303]]) }),
              logout: async () => undefined,
              close: () => undefined,
            } as unknown as ImapFlow;
          },
        }
      );

      expect(res.ok).toBe(false);
      expect(res.updated).toBe(1);
      expect(res.failed).toBe(2);
      expect(res.errors).toHaveLength(2);
      expect(res.errors.some((e) => e.accountId === accListFail.id)).toBe(true);
      expect(res.errors.some((e) => e.accountId === accConnectFail.id)).toBe(true);
      expect(listFailLogoutCalls).toBe(1);
      expect(connFailCloseCalls).toBe(1);

      // Healthy account succeeded while failed accounts preserved local state
      const healthyRow = ctx.db.select().from(messages).where(eq(messages.id, msgHealthyId)).get()!;
      expect(healthyRow.folderRole).toBe("archive");
      expect(healthyRow.isArchived).toBe(true);
      expect(healthyRow.imapUid).toBe(303);

      expect(
        ctx.db.select().from(messages).where(eq(messages.id, msgListFailId)).get()!.folderRole
      ).toBe("inbox");
      expect(
        ctx.db.select().from(messages).where(eq(messages.id, msgConnFailId)).get()!.folderRole
      ).toBe("inbox");
    });

    it("enforces batch route input validation and CSRF guard while executing bulk move via MockImapServer", async () => {
      const imap = new MockImapServer({
        cert: env.tlsCert,
        key: env.tlsKey,
        expectedUser: "bulk@qq.com",
        expectedPass: "bulk-pass",
      });
      imap.addMailbox("Deleted Messages", ["\\HasNoChildren", "\\Trash"]);
      for (let i = 1; i <= 5; i++) {
        imap.appendMessage(
          "INBOX",
          makeRawEmail({
            from: `u${i}@example.com`,
            to: "bulk@qq.com",
            subject: `Bulk trash #${i}`,
            text: `body ${i}`,
            messageId: `<bulk-trash-${i}@example.com>`,
          })
        );
      }
      const imapPort = await imap.start();

      try {
        const account = createAccount({
          provider: "qq",
          email: "bulk@qq.com",
          secret: "bulk-pass",
          imapHost: "127.0.0.1",
          imapPort,
          imapSecurity: "tls",
          smtpHost: "127.0.0.1",
          smtpPort: 465,
          smtpSecurity: "tls",
        });

        await syncAccount(account.id, { allowLoopbackMock: true, tlsExtraCa: env.tlsCert });
        const ctx = getDbContext();
        const synced = ctx.db
          .select()
          .from(messages)
          .where(eq(messages.accountId, account.id))
          .all();
        expect(synced).toHaveLength(5);

        const csrf = generateCsrfPair();
        const headers = {
          host: "127.0.0.1:3000",
          origin: "http://127.0.0.1:3000",
          cookie: `${CSRF_COOKIE_NAME}=${csrf.nonce}`,
          [CSRF_HEADER_NAME]: csrf.token,
          "content-type": "application/json",
        };

        // Invalid action rejected
        const badAction = await batchMessagesRoute(
          new NextRequest("http://127.0.0.1:3000/api/messages/batch", {
            method: "POST",
            headers,
            body: JSON.stringify({ messageIds: [synced[0]!.id], action: "nukeAll" }),
          })
        );
        expect(badAction.status).toBe(400);

        // Over max limit (101 items) rejected
        const tooMany = await batchMessagesRoute(
          new NextRequest("http://127.0.0.1:3000/api/messages/batch", {
            method: "POST",
            headers,
            body: JSON.stringify({
              messageIds: Array.from({ length: 101 }, (_, i) => `id-${i}`),
              action: "markRead",
            }),
          })
        );
        expect(tooMany.status).toBe(400);

        // Valid batch moveToTrash moves all 5 messages to remote Trash
        const okRes = await batchMessagesRoute(
          new NextRequest("http://127.0.0.1:3000/api/messages/batch", {
            method: "POST",
            headers,
            body: JSON.stringify({
              messageIds: synced.map((m) => m.id),
              action: "moveToTrash",
            }),
          })
        );
        expect(okRes.status).toBe(200);
        const body = (await okRes.json()) as {
          ok: boolean;
          updated: number;
          failed: number;
          errors: unknown[];
        };
        expect(body).toEqual({
          ok: true,
          processed: 5,
          updated: 5,
          failed: 0,
          errors: [],
        });
        expect(imap.mailboxes.get("INBOX")!.messages).toHaveLength(0);
        expect(imap.mailboxes.get("Deleted Messages")!.messages).toHaveLength(5);
      } finally {
        await imap.stop();
      }
    });
  });

  describe("2. SMTP sent deduplication & custom-provider IMAP APPEND", () => {
    it("normalizes Message-IDs consistently and classifies auto-saving vs custom providers", () => {
      expect(normalizeMessageId("  <ABC-123@Example.COM>  ")).toBe("abc-123@example.com");
      expect(normalizeMessageId("abc-123@example.com")).toBe("abc-123@example.com");
      expect(normalizeMessageId("<<Nested@Test.ORG>>")).toBe("nested@test.org");
      expect(normalizeMessageId("<>")).toBeNull();
      expect(normalizeMessageId("   ")).toBeNull();
      expect(normalizeMessageId(null)).toBeNull();

      expect(
        providerAutoSavesSent({
          provider: "gmail",
          imapHost: "imap.gmail.com",
          email: "u@gmail.com",
        })
      ).toBe(true);
      expect(
        providerAutoSavesSent({
          provider: "163",
          imapHost: "imap.163.com",
          email: "u@163.com",
        })
      ).toBe(true);
      expect(
        providerAutoSavesSent({
          provider: "qq",
          imapHost: "imap.qq.com",
          email: "u@qq.com",
        })
      ).toBe(true);
      expect(
        providerAutoSavesSent({
          provider: "outlook",
          imapHost: "outlook.office365.com",
          email: "u@outlook.com",
        })
      ).toBe(true);
      expect(
        providerAutoSavesSent({
          provider: "custom",
          imapHost: "mail.selfhosted.org",
          email: "me@selfhosted.org",
        })
      ).toBe(false);
    });

    it("merges remote Sent copy in-place by normalized Message-ID without duplicating Sent emails or attachments", async () => {
      const imap = new MockImapServer({
        cert: env.tlsCert,
        key: env.tlsKey,
        expectedUser: "alice@gmail.com",
        expectedPass: "gmail-app-pass",
      });
      imap.addMailbox("[Gmail]/Sent Mail", ["\\HasNoChildren", "\\Sent"], 4242);

      const smtp = new MockSmtpServer({
        cert: env.tlsCert,
        key: env.tlsKey,
        expectedUser: "alice@gmail.com",
        expectedPass: "gmail-app-pass",
      });

      const [imapPort, smtpPort] = await Promise.all([imap.start(), smtp.start()]);
      try {
        const account = createAccount({
          provider: "gmail",
          email: "alice@gmail.com",
          displayName: "Alice",
          secret: "gmail-app-pass",
          imapHost: "127.0.0.1",
          imapPort,
          imapSecurity: "tls",
          smtpHost: "127.0.0.1",
          smtpPort,
          smtpSecurity: "tls",
        });

        const appendSpy = vi.fn();
        const sendRes = await sendMailViaAccount(
          {
            accountId: account.id,
            to: ["bob@example.com"],
            subject: "Sent dedup test",
            textBody: "Hello Bob, please check the attached note.",
            attachments: [
              {
                filename: "note.txt",
                mimeType: "text/plain",
                content: Buffer.from("local attachment payload", "utf8"),
              },
            ],
          },
          {
            allowLoopbackMock: true,
            tlsExtraCa: env.tlsCert,
            appendSentToImap: appendSpy,
          }
        );

        // Gmail auto-saves sent mail; Maildock must NOT issue redundant IMAP APPEND
        expect(appendSpy).not.toHaveBeenCalled();

        const ctx = getDbContext();
        const localBefore = ctx.db
          .select()
          .from(messages)
          .where(eq(messages.id, sendRes.messageId))
          .get()!;
        expect(localBefore.folderRole).toBe("sent");
        expect(localBefore.imapUid).toBeNull();
        const localAttBefore = ctx.db
          .select()
          .from(attachments)
          .where(eq(attachments.messageId, sendRes.messageId))
          .all();
        expect(localAttBefore).toHaveLength(1);

        // Simulate Gmail automatically saving the sent message to [Gmail]/Sent Mail
        // Use uppercase Message-ID variant to verify normalized matching
        const remoteUid = imap.appendMessage(
          "[Gmail]/Sent Mail",
          makeRawEmail({
            from: "Alice <alice@gmail.com>",
            to: "bob@example.com",
            subject: "Sent dedup test",
            text: "Hello Bob, please check the attached note.",
            messageId: sendRes.smtpMessageId.toUpperCase(),
          }),
          ["\\Seen"]
        );

        await syncAccount(account.id, { allowLoopbackMock: true, tlsExtraCa: env.tlsCert });

        const allSentRows = ctx.db
          .select()
          .from(messages)
          .where(eq(messages.accountId, account.id))
          .all()
          .filter((m) => m.folderRole === "sent");

        // Must be reconciled into 1 row with the original local ID, updated remoteFolder & imapUid
        expect(allSentRows).toHaveLength(1);
        expect(allSentRows[0]!.id).toBe(sendRes.messageId);
        expect(allSentRows[0]!.imapUid).toBe(remoteUid);
        expect(allSentRows[0]!.remoteFolder).toBe("[Gmail]/Sent Mail");

        // Folder UIDVALIDITY recorded and local attachment preserved without duplication
        const sentFolderRow = ctx.db
          .select()
          .from(folders)
          .where(eq(folders.accountId, account.id))
          .all()
          .find((f) => f.role === "sent")!;
        expect(sentFolderRow.uidValidity).toBe(4242);

        const localAttAfter = ctx.db
          .select()
          .from(attachments)
          .where(eq(attachments.messageId, sendRes.messageId))
          .all();
        expect(localAttAfter).toHaveLength(1);
        expect(localAttAfter[0]!.id).toBe(localAttBefore[0]!.id);

        // FTS5 index must preserve the kept local attachment filename so searching "note.txt" still hits
        const ftsAttSearch = listMessages({
          query: "note.txt",
          folder: "sent",
          accountId: account.id,
        });
        expect(ftsAttSearch.total).toBe(1);
        expect(ftsAttSearch.messages[0]?.id).toBe(sendRes.messageId);
      } finally {
        await Promise.all([imap.stop(), smtp.stop()]);
      }
    });

    it("attempts best-effort IMAP APPEND with Message-ID for custom providers and does not fail send if APPEND errors", async () => {
      const smtp = new MockSmtpServer({
        cert: env.tlsCert,
        key: env.tlsKey,
        expectedUser: "me@selfhosted.test",
        expectedPass: "custom-pass",
      });
      const smtpPort = await smtp.start();

      try {
        const account = createAccount({
          provider: "custom",
          email: "me@selfhosted.test",
          displayName: "Selfhosted User",
          secret: "custom-pass",
          imapHost: "127.0.0.1",
          imapPort: 993,
          imapSecurity: "tls",
          smtpHost: "127.0.0.1",
          smtpPort,
          smtpSecurity: "tls",
        });

        let capturedRawMime = "";
        const sendOk = await sendMailViaAccount(
          {
            accountId: account.id,
            to: ["peer@example.com"],
            subject: "Custom APPEND success",
            textBody: "Body for custom server",
          },
          {
            allowLoopbackMock: true,
            tlsExtraCa: env.tlsCert,
            appendSentToImap: async (_acc, rawMime) => {
              capturedRawMime = rawMime.toString("utf8");
              return { remoteFolder: "Sent", imapUid: 77 };
            },
          }
        );

        expect(capturedRawMime).toContain(`Message-ID: ${sendOk.smtpMessageId}`);
        const ctx = getDbContext();
        const savedRow = ctx.db
          .select()
          .from(messages)
          .where(eq(messages.id, sendOk.messageId))
          .get()!;
        expect(savedRow.remoteFolder).toBe("Sent");
        expect(savedRow.imapUid).toBe(77);

        // When IMAP APPEND fails, sendMailViaAccount still succeeds cleanly
        const sendBestEffort = await sendMailViaAccount(
          {
            accountId: account.id,
            to: ["peer@example.com"],
            subject: "Custom APPEND failure tolerated",
            textBody: "Still succeeds despite APPEND failure",
          },
          {
            allowLoopbackMock: true,
            tlsExtraCa: env.tlsCert,
            appendSentToImap: async () => {
              throw new Error("IMAP APPEND quota exceeded");
            },
          }
        );

        const fallbackRow = ctx.db
          .select()
          .from(messages)
          .where(eq(messages.id, sendBestEffort.messageId))
          .get()!;
        expect(fallbackRow.folderRole).toBe("sent");
        expect(fallbackRow.imapUid).toBeNull();
      } finally {
        await smtp.stop();
      }
    });
  });

  describe("3. Remote junk & trash folder recognition, bounded sync, query, and markNotJunk", () => {
    it("maps common Junk/Spam and Trash/Deleted folder names and specialUse attributes accurately", () => {
      expect(
        mapRemoteFolderToRole({ provider: "custom", remotePath: "CustomSpam", specialUse: "\\Junk" })
          .role
      ).toBe("junk");
      expect(mapRemoteFolderToRole({ provider: "custom", remotePath: "Junk" }).role).toBe("junk");
      expect(mapRemoteFolderToRole({ provider: "custom", remotePath: "Spam" }).role).toBe("junk");
      expect(mapRemoteFolderToRole({ provider: "custom", remotePath: "Bulk Mail" }).role).toBe(
        "junk"
      );
      expect(mapRemoteFolderToRole({ provider: "163", remotePath: "垃圾邮件" }).role).toBe("junk");
      expect(mapRemoteFolderToRole({ provider: "gmail", remotePath: "[Gmail]/Spam" }).role).toBe(
        "junk"
      );
      expect(mapRemoteFolderToRole({ provider: "custom", remotePath: "[Gmail]/Spam" }).role).toBe(
        "junk"
      );

      expect(
        mapRemoteFolderToRole({
          provider: "custom",
          remotePath: "RemovedItems",
          specialUse: "\\Trash",
        }).role
      ).toBe("trash");
      expect(mapRemoteFolderToRole({ provider: "custom", remotePath: "Trash" }).role).toBe("trash");
      expect(mapRemoteFolderToRole({ provider: "custom", remotePath: "Deleted" }).role).toBe(
        "trash"
      );
      expect(mapRemoteFolderToRole({ provider: "163", remotePath: "已删除" }).role).toBe("trash");
      expect(mapRemoteFolderToRole({ provider: "gmail", remotePath: "[Gmail]/Trash" }).role).toBe(
        "trash"
      );
    });

    it("syncs junk & trash by default (capped at 50 initial), serves GET /api/messages?folder=junk|trash, and moves not-junk back to INBOX", async () => {
      const imap = new MockImapServer({
        cert: env.tlsCert,
        key: env.tlsKey,
        expectedUser: "spamtest@gmail.com",
        expectedPass: "spam-pass",
      });
      imap.addMailbox("[Gmail]/Spam", ["\\HasNoChildren", "\\Junk"]);
      imap.addMailbox("[Gmail]/Trash", ["\\HasNoChildren", "\\Trash"]);

      imap.appendMessage(
        "INBOX",
        makeRawEmail({
          from: "friend@example.com",
          to: "spamtest@gmail.com",
          subject: "Inbox welcome",
          text: "Normal inbox email",
          messageId: "<inbox-1@example.com>",
        })
      );

      // Put 55 messages in Junk to verify the 50-message initial cap
      for (let i = 1; i <= 55; i++) {
        imap.appendMessage(
          "[Gmail]/Spam",
          makeRawEmail({
            from: `promo${i}@spammer.test`,
            to: "spamtest@gmail.com",
            subject: `Spam offer #${i}`,
            text: `Buy now ${i}`,
            messageId: `<spam-${i}@spammer.test>`,
          })
        );
      }

      imap.appendMessage(
        "[Gmail]/Trash",
        makeRawEmail({
          from: "old@example.com",
          to: "spamtest@gmail.com",
          subject: "Trashed receipt",
          text: "Deleted item",
          messageId: "<trash-1@example.com>",
        })
      );

      const imapPort = await imap.start();
      try {
        const account = createAccount({
          provider: "gmail",
          email: "spamtest@gmail.com",
          secret: "spam-pass",
          imapHost: "127.0.0.1",
          imapPort,
          imapSecurity: "tls",
          smtpHost: "127.0.0.1",
          smtpPort: 465,
          smtpSecurity: "tls",
        });

        const syncRes = await syncAccount(account.id, {
          allowLoopbackMock: true,
          tlsExtraCa: env.tlsCert,
        });

        const junkReport = syncRes.folders.find((f) => f.role === "junk");
        const trashReport = syncRes.folders.find((f) => f.role === "trash");
        expect(junkReport?.fetchedCount).toBe(DEFAULT_JUNK_TRASH_INITIAL_LIMIT);
        expect(trashReport?.fetchedCount).toBe(1);

        // Query via GET /api/messages?folder=junk & folder=trash
        const junkApiRes = await getMessagesRoute(
          new NextRequest("http://127.0.0.1:3000/api/messages?folder=junk", {
            headers: { host: "127.0.0.1:3000" },
          })
        );
        expect(junkApiRes.status).toBe(200);
        const junkPayload = (await junkApiRes.json()) as {
          total: number;
          folderCounts: { junk: number; trash: number; inboxUnread: number };
          messages: Array<{ id: string; folderRole: string }>;
        };
        expect(junkPayload.total).toBe(50);
        expect(junkPayload.folderCounts.junk).toBe(50);
        expect(junkPayload.folderCounts.trash).toBe(1);
        expect(junkPayload.messages.every((m) => m.folderRole === "junk")).toBe(true);

        const trashApiRes = await getMessagesRoute(
          new NextRequest("http://127.0.0.1:3000/api/messages?folder=trash", {
            headers: { host: "127.0.0.1:3000" },
          })
        );
        expect(trashApiRes.status).toBe(200);
        const trashPayload = (await trashApiRes.json()) as {
          total: number;
          messages: Array<{ id: string; folderRole: string }>;
        };
        expect(trashPayload.total).toBe(1);
        expect(trashPayload.messages[0]?.folderRole).toBe("trash");

        // Unsupported folder rejected by allowlist
        const badFolderRes = await getMessagesRoute(
          new NextRequest("http://127.0.0.1:3000/api/messages?folder=nonexistent", {
            headers: { host: "127.0.0.1:3000" },
          })
        );
        expect(badFolderRes.status).toBe(400);

        // Mark a junk message as NOT junk -> moves to INBOX remotely & locally
        const falsePositiveId = junkPayload.messages[0]!.id;
        const rescueRes = await updateMessageState(
          falsePositiveId,
          { markNotJunk: true },
          { allowLoopbackMock: true, tlsExtraCa: env.tlsCert }
        );
        expect(rescueRes.ok).toBe(true);
        expect(rescueRes.remoteSynced).toBe(true);

        const afterRescue = listMessages({ folder: "inbox", accountId: account.id });
        expect(afterRescue.messages.some((m) => m.id === falsePositiveId)).toBe(true);
        expect(afterRescue.folderCounts.junk).toBe(49);
        expect(imap.mailboxes.get("INBOX")!.messages).toHaveLength(2);

        // Incremental sync cap for junk/trash: simulate a spam storm of 70 new messages
        for (let i = 56; i <= 125; i++) {
          imap.appendMessage(
            "[Gmail]/Spam",
            makeRawEmail({
              from: `storm${i}@spammer.test`,
              to: "spamtest@gmail.com",
              subject: `Spam storm #${i}`,
              text: `Flood ${i}`,
              messageId: `<spam-storm-${i}@spammer.test>`,
            })
          );
        }

        const incrementalRes = await syncAccount(account.id, {
          allowLoopbackMock: true,
          tlsExtraCa: env.tlsCert,
        });
        const incJunkReport = incrementalRes.folders.find((f) => f.role === "junk")!;
        expect(incJunkReport.fetchedCount).toBe(DEFAULT_JUNK_TRASH_INITIAL_LIMIT);
        expect(incJunkReport.lastUid).toBe(125);

        // Subsequent sync with no new mail must fetch 0 (lastUid properly advanced past skipped flood)
        const quietRes = await syncAccount(account.id, {
          allowLoopbackMock: true,
          tlsExtraCa: env.tlsCert,
        });
        expect(quietRes.folders.find((f) => f.role === "junk")?.fetchedCount).toBe(0);
      } finally {
        await imap.stop();
      }
    });

    it("updates FTS role when marking local junk message as not junk via batchUpdateMessageState", async () => {
      const account = createAccount({
        provider: "qq",
        email: "fts-junk@qq.com",
        secret: "pass-123",
        imapHost: "127.0.0.1",
        imapPort: 993,
        imapSecurity: "tls",
        smtpHost: "127.0.0.1",
        smtpPort: 465,
        smtpSecurity: "tls",
      });

      const ctx = getDbContext();
      const now = Date.now();
      const msgId = crypto.randomUUID();
      ctx.db
        .insert(messages)
        .values({
          id: msgId,
          accountId: account.id,
          folderRole: "junk",
          remoteFolder: "Junk",
          imapUid: null,
          subject: "Important invoice mistakenly in junk",
          fromName: "Billing",
          fromAddress: "billing@vendor.com",
          toJson: "[]",
          ccJson: "[]",
          snippet: "invoice",
          textBody: "invoice details",
          isRead: false,
          isStarred: false,
          isArchived: false,
          hasAttachments: false,
          dateMs: now,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      upsertMessageFts(ctx, {
        messageId: msgId,
        accountId: account.id,
        folderRole: "junk",
        subject: "Important invoice mistakenly in junk",
        sender: "Billing billing@vendor.com",
        recipients: account.email,
        bodyText: "invoice details",
        attachmentNames: "",
      });

      const batchRes = await batchUpdateMessageState([msgId], "markNotJunk");
      expect(batchRes).toEqual({ ok: true, updated: 1, failed: 0, errors: [] });

      const inboxSearch = listMessages({ query: "invoice", folder: "inbox" });
      expect(inboxSearch.total).toBe(1);
      expect(inboxSearch.messages[0]?.id).toBe(msgId);
    });
  });

  describe("4. MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS explicit private mail host allowlist", () => {
    it("remains strictly Fail-Closed for private/loopback hosts when MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS is unset", async () => {
      delete process.env.MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS;

      expect(() =>
        assertSafeHostLiteral("127.0.0.1", { allowLoopbackMock: false, purpose: "imap" })
      ).toThrow(SsrfBlockedError);
      expect(() =>
        assertSafeHostLiteral("10.0.0.5", { allowLoopbackMock: false, purpose: "smtp" })
      ).toThrow(SsrfBlockedError);
      expect(() =>
        assertSafeHostLiteral("192.168.1.50", { allowLoopbackMock: false, purpose: "imap" })
      ).toThrow(SsrfBlockedError);
      expect(() =>
        assertSafeHostLiteral("mail.internal", { allowLoopbackMock: false, purpose: "imap" })
      ).toThrow(SsrfBlockedError);
      expect(() =>
        assertSafeHostLiteral("fd12:3456:789a::10", { allowLoopbackMock: false, purpose: "imap" })
      ).toThrow(SsrfBlockedError);

      vi.spyOn(dns, "lookup").mockResolvedValueOnce(
        [{ address: "192.168.1.50", family: 4 }] as unknown as Awaited<ReturnType<typeof dns.lookup>>
      );
      await expect(
        resolveAndPinHost("mail.internal.lan", 993, { allowLoopbackMock: false, purpose: "imap" })
      ).rejects.toThrow(SsrfBlockedError);
    });

    it("allows ONLY explicitly listed IMAP/SMTP private hosts/IPs, ignores wildcards, hard-blocks cloud metadata, and never relaxes HTTP webhooks", async () => {
      process.env.MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS = [
        "127.0.0.1",
        "10.0.0.25",
        "[fd12:3456:789a::10]",
        "mail.internal.lan",
        "mail.home.local",
        "*",
        "*.internal.lan",
        "10.0.0.0/8",
        "169.254.169.254",
        "fd00:ec2::254",
        "::ffff:0:169.254.169.254",
        "64:ff9b::169.254.169.254",
        "metadata.google.internal",
      ].join(",");

      const parsed = getAllowedPrivateMailHosts();
      expect(parsed.ips.has("127.0.0.1")).toBe(true);
      expect(parsed.ips.has("10.0.0.25")).toBe(true);
      expect(parsed.hosts.has("mail.internal.lan")).toBe(true);
      expect(parsed.hosts.has("mail.home.local")).toBe(true);
      // Wildcards, CIDRs, and cloud metadata (including SIIT / NAT64 IPv6 encodings) must NEVER enter the allowlist
      expect(parsed.hosts.has("*")).toBe(false);
      expect(parsed.hosts.has("*.internal.lan")).toBe(false);
      expect(parsed.hosts.has("metadata.google.internal")).toBe(false);
      expect(parsed.ips.has("169.254.169.254")).toBe(false);
      expect(parsed.ips.size).toBe(3); // Only 127.0.0.1, 10.0.0.25, fd12:3456:789a::10

      // Explicitly listed hosts/IPs pass for IMAP & SMTP
      expect(
        assertSafeHostLiteral("127.0.0.1", { allowLoopbackMock: false, purpose: "imap" })
      ).toBe("127.0.0.1");
      expect(
        assertSafeHostLiteral("10.0.0.25", { allowLoopbackMock: false, purpose: "smtp" })
      ).toBe("10.0.0.25");
      expect(
        assertSafeHostLiteral("fd12:3456:789a::10", { allowLoopbackMock: false, purpose: "imap" })
      ).toBe("fd12:3456:789a::10");
      expect(
        assertSafeHostLiteral("mail.home.local", { allowLoopbackMock: false, purpose: "smtp" })
      ).toBe("mail.home.local");

      // DNS resolution of allowlisted hostname to private RFC1918 IP passes for IMAP
      vi.spyOn(dns, "lookup").mockResolvedValueOnce(
        [{ address: "192.168.1.50", family: 4 }] as unknown as Awaited<ReturnType<typeof dns.lookup>>
      );
      const pinnedLan = await resolveAndPinHost("mail.internal.lan", 993, {
        allowLoopbackMock: false,
        purpose: "imap",
      });
      expect(pinnedLan.host).toBe("mail.internal.lan");
      expect(pinnedLan.addresses[0]?.address).toBe("192.168.1.50");

      // Non-allowlisted private hosts/IPs remain strictly blocked even when wildcard * was set
      expect(() =>
        assertSafeHostLiteral("127.0.0.2", { allowLoopbackMock: false, purpose: "imap" })
      ).toThrow(SsrfBlockedError);
      expect(() =>
        assertSafeHostLiteral("10.0.0.26", { allowLoopbackMock: false, purpose: "imap" })
      ).toThrow(SsrfBlockedError);
      expect(() =>
        assertSafeHostLiteral("other.internal", { allowLoopbackMock: false, purpose: "imap" })
      ).toThrow(SsrfBlockedError);
      expect(() =>
        assertSafeHostLiteral("other.home.local", { allowLoopbackMock: false, purpose: "imap" })
      ).toThrow(SsrfBlockedError);
      vi.spyOn(dns, "lookup").mockResolvedValueOnce(
        [{ address: "192.168.1.50", family: 4 }] as unknown as Awaited<ReturnType<typeof dns.lookup>>
      );
      await expect(
        resolveAndPinHost("other.internal.lan", 993, { allowLoopbackMock: false, purpose: "imap" })
      ).rejects.toThrow(SsrfBlockedError);

      // Cloud metadata is ALWAYS blocked even if explicitly listed in env var or returned by DNS
      expect(isBlockedIpAddress("169.254.169.254", { allowLoopbackMock: false, purpose: "imap" })).toBe(
        true
      );
      expect(isBlockedIpAddress("fd00:ec2::254", { allowLoopbackMock: false, purpose: "imap" })).toBe(
        true
      );
      expect(
        isBlockedIpAddress("::ffff:169.254.169.254", { allowLoopbackMock: false, purpose: "imap" })
      ).toBe(true);
      expect(isCloudMetadataIp("::ffff:0:169.254.169.254")).toBe(true);
      expect(isCloudMetadataIp("64:ff9b::169.254.169.254")).toBe(true);
      expect(
        isBlockedIpAddress("::ffff:0:169.254.169.254", { allowLoopbackMock: false, purpose: "imap" })
      ).toBe(true);
      expect(
        isBlockedIpAddress("64:ff9b::169.254.169.254", { allowLoopbackMock: false, purpose: "imap" })
      ).toBe(true);
      expect(
        isBlockedIpAddress("::ffff:0:127.0.0.1", { allowLoopbackMock: false, purpose: "imap" })
      ).toBe(true);
      expect(() =>
        assertSafeHostLiteral("::ffff:0:169.254.169.254", {
          allowLoopbackMock: false,
          purpose: "imap",
        })
      ).toThrow(SsrfBlockedError);
      expect(() =>
        assertSafeHostLiteral("64:ff9b::169.254.169.254", {
          allowLoopbackMock: false,
          purpose: "smtp",
        })
      ).toThrow(SsrfBlockedError);
      expect(() =>
        assertSafeHostLiteral("169.254.169.254", { allowLoopbackMock: false, purpose: "imap" })
      ).toThrow(SsrfBlockedError);
      expect(() =>
        assertSafeHostLiteral("fd00:ec2::254", { allowLoopbackMock: false, purpose: "smtp" })
      ).toThrow(SsrfBlockedError);
      expect(() =>
        assertSafeHostLiteral("metadata.google.internal", {
          allowLoopbackMock: false,
          purpose: "imap",
        })
      ).toThrow(SsrfBlockedError);

      vi.spyOn(dns, "lookup").mockResolvedValueOnce(
        [{ address: "169.254.169.254", family: 4 }] as unknown as Awaited<ReturnType<typeof dns.lookup>>
      );
      await expect(
        resolveAndPinHost("mail.internal.lan", 993, { allowLoopbackMock: false, purpose: "imap" })
      ).rejects.toThrow(SsrfBlockedError);

      vi.spyOn(dns, "lookup").mockResolvedValueOnce(
        [{ address: "fd00:ec2::254", family: 6 }] as unknown as Awaited<ReturnType<typeof dns.lookup>>
      );
      await expect(
        resolveAndPinHost("mail.internal.lan", 993, { allowLoopbackMock: false, purpose: "imap" })
      ).rejects.toThrow(SsrfBlockedError);

      vi.spyOn(dns, "lookup").mockResolvedValueOnce(
        [{ address: "::ffff:0:169.254.169.254", family: 6 }] as unknown as Awaited<
          ReturnType<typeof dns.lookup>
        >
      );
      await expect(
        resolveAndPinHost("mail.internal.lan", 993, { allowLoopbackMock: false, purpose: "imap" })
      ).rejects.toThrow(SsrfBlockedError);

      vi.spyOn(dns, "lookup").mockResolvedValueOnce(
        [{ address: "64:ff9b::169.254.169.254", family: 6 }] as unknown as Awaited<
          ReturnType<typeof dns.lookup>
        >
      );
      await expect(
        resolveAndPinHost("mail.internal.lan", 993, { allowLoopbackMock: false, purpose: "imap" })
      ).rejects.toThrow(SsrfBlockedError);

      // External HTTP webhooks / remote resources (finance-tracker, unsubscribe, image proxy) must NEVER be relaxed!
      expect(() =>
        assertSafeHostLiteral("10.0.0.25", {
          allowLoopbackMock: false,
          purpose: "remote-resource",
        })
      ).toThrow(SsrfBlockedError);
      expect(() =>
        assertSafeHostLiteral("10.0.0.25", { allowLoopbackMock: false })
      ).toThrow(SsrfBlockedError);
      expect(isUnsafeRemoteUrl("https://10.0.0.25/unsubscribe")).toBe(true);
      expect(isUnsafeRemoteUrl("https://127.0.0.1/unsubscribe")).toBe(true);
      expect(isUnsafeRemoteUrl("https://mail.home.local/hook")).toBe(true);

      const ftIp = resolveFinanceTrackerUrl("https://10.0.0.25/api/bills");
      expect(ftIp.configured).toBe(false);
      const ftLocal = resolveFinanceTrackerUrl("https://mail.home.local/api/bills");
      expect(ftLocal.configured).toBe(false);
    });
  });
});
