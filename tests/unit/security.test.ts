import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import nextConfig from "../../next.config";
import { GET as getCsrfRoute } from "@/app/api/csrf/route";
import { redactString, redactValue } from "@/lib/logger";
import { buildImapTransportOptions, formatSafeImapError } from "@/lib/mail/imap-sync";
import { createAccount } from "@/lib/mail/account-service";
import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_COUNT,
  sanitizeFilename,
  validateAttachmentPolicy,
  validateBatchAttachments,
} from "@/lib/security/attachments";
import { SecurityConfigError, assertKeyDataIsolation } from "@/lib/security/config-isolation";
import { decryptSecret, encryptSecret, getMasterKey } from "@/lib/security/crypto";
import { buildSandboxedEmailDocument, sanitizeEmailHtml } from "@/lib/security/email-sanitizer";
import {
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  generateCsrfPair,
  validateLocalHostAndOrigin,
  verifyCsrfRequest,
} from "@/lib/security/http-guard";
import {
  SsrfBlockedError,
  assertSafeHostLiteral,
  isBlockedIpAddress,
  isUnsafeRemoteUrl,
  validateMailPort,
} from "@/lib/security/ssrf";
import { createIsolatedTestEnv, type IsolatedTestEnv } from "../helpers/test-env";

describe("Security Layer", () => {
  let env: IsolatedTestEnv;

  beforeEach(() => {
    env = createIsolatedTestEnv("maildock-sec-");
  });

  afterEach(() => {
    env.cleanup();
  });

  it("enforces strict key and data directory isolation", () => {
    expect(() => assertKeyDataIsolation("/tmp/md/data", "/tmp/md/data/master.key")).toThrow(
      SecurityConfigError
    );
    expect(() => assertKeyDataIsolation("/tmp/md/data", "/tmp/md/data/sub/master.key")).toThrow(
      SecurityConfigError
    );
    expect(() => assertKeyDataIsolation("/tmp/md/shared", "/tmp/md/shared/master.key")).toThrow(
      SecurityConfigError
    );

    const ok = assertKeyDataIsolation(env.dataDir, env.keyFilePath);
    expect(ok.dataDir).not.toBe(path.dirname(ok.keyFilePath));
  });

  it("encrypts and decrypts secrets with AES-256-GCM + AAD and auto-initializes 0600 key", () => {
    const masterKey = getMasterKey();
    expect(masterKey.length).toBe(32);
    expect(fs.existsSync(env.keyFilePath)).toBe(true);
    const stat = fs.statSync(env.keyFilePath);
    expect(stat.mode & 0o077).toBe(0);

    const secret = "qq-auth-code-1234-abcd";
    const cipher1 = encryptSecret(secret, "account:acc-1:secret");
    const cipher2 = encryptSecret(secret, "account:acc-1:secret");

    expect(cipher1).not.toBe(cipher2); // Random IV per encryption
    expect(cipher1).not.toContain(secret);
    expect(decryptSecret(cipher1, "account:acc-1:secret")).toBe(secret);

    // Wrong AAD context (cross-account transplant) must fail
    expect(() => decryptSecret(cipher1, "account:acc-2:secret")).toThrow();

    // Tampered ciphertext must fail auth tag verification
    const parts = cipher1.split(":");
    const tampered = `${parts[0]}:${parts[1]}:${parts[2]}:AAAA`;
    expect(() => decryptSecret(tampered, "account:acc-1:secret")).toThrow();
  });

  it("blocks SSRF targets across IPv4, IPv6, obfuscated literals, metadata hosts, and dangerous ports", () => {
    const blockedHosts = [
      "127.0.0.1",
      "127.0.1.5",
      "localhost",
      "169.254.169.254",
      "metadata.google.internal",
      "10.0.0.1",
      "172.16.8.4",
      "192.168.1.1",
      "100.64.0.1",
      "0.0.0.0",
      "::1",
      "::ffff:127.0.0.1",
      "::ffff:169.254.169.254",
      "fc00::1",
      "fe80::1",
      "2130706433",
      "0x7f000001",
      "0177.0.0.1",
      "127.1",
      "192.168.1",
      "127.0x0.0.1",
      "0177.1",
      "db.internal",
      "printer.local",
    ];

    for (const host of blockedHosts) {
      expect(() => assertSafeHostLiteral(host, { allowLoopbackMock: false })).toThrow(
        SsrfBlockedError
      );
    }

    // Even when local mock mail mode is enabled, cloud metadata & RFC1918 networks remain blocked
    expect(isBlockedIpAddress("169.254.169.254", { allowLoopbackMock: true })).toBe(true);
    expect(isBlockedIpAddress("10.1.2.3", { allowLoopbackMock: true })).toBe(true);
    expect(isBlockedIpAddress("192.168.0.1", { allowLoopbackMock: true })).toBe(true);
    expect(isBlockedIpAddress("127.0.0.1", { allowLoopbackMock: true })).toBe(false);

    expect(assertSafeHostLiteral("imap.163.com", { allowLoopbackMock: false })).toBe("imap.163.com");
    expect(() => validateMailPort(22, { allowLoopbackMock: false })).toThrow(SsrfBlockedError);
    expect(() => validateMailPort(3306, { allowLoopbackMock: false })).toThrow(SsrfBlockedError);
    expect(() => validateMailPort(993, { allowLoopbackMock: false })).not.toThrow();

    expect(isUnsafeRemoteUrl("http://127.0.0.1:8080/pixel.png")).toBe(true);
    expect(isUnsafeRemoteUrl("http://169.254.169.254/latest/meta-data")).toBe(true);
    expect(isUnsafeRemoteUrl("javascript:alert(1)")).toBe(true);
    expect(isUnsafeRemoteUrl("https://cdn.example.com/logo.png")).toBe(false);
  });

  it("sanitizes XSS payloads, blocks remote resources by default, and generates strict sandbox CSP", () => {
    const dirtyHtml = `
      <div>你好，这是测试邮件</div>
      <script>alert('xss')</script>
      <img src="https://tracker.evil.com/open.png" alt="追踪像素" onerror="alert(1)" />
      <img src="cid:logo-1" alt="Logo" />
      <img src="data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+" />
      <a href="javascript:alert(2)" onclick="steal()">恶意链接</a>
      <a href="https://example.com/docs">正常链接</a>
      <div style="background-image: url('https://tracker.evil.com/bg.png'); color: #2563eb;">样式块</div>
      <iframe src="https://evil.com"></iframe>
      <svg onload="alert(3)"></svg>
    `;

    const cidMap = new Map<string, string>([
      ["logo-1", "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="],
    ]);

    const defaultResult = sanitizeEmailHtml(dirtyHtml, {
      allowRemoteImages: false,
      inlineCidMap: cidMap,
    });

    expect(defaultResult.blockedRemoteCount).toBe(2);
    expect(defaultResult.html).not.toContain("<script");
    expect(defaultResult.html).not.toContain("onerror");
    expect(defaultResult.html).not.toContain("onclick");
    expect(defaultResult.html).not.toContain("javascript:");
    expect(defaultResult.html).not.toContain("tracker.evil.com");
    expect(defaultResult.html).not.toContain("<iframe");
    expect(defaultResult.html).not.toContain("<svg");
    expect(defaultResult.html).not.toContain("image/svg+xml");
    expect(defaultResult.html).toContain("data:image/png;base64");
    expect(defaultResult.html).toContain('rel="noopener noreferrer nofollow"');

    const docBlocked = buildSandboxedEmailDocument(defaultResult.html, { allowRemoteImages: false });
    expect(docBlocked).toContain("script-src 'none'");
    expect(docBlocked).toContain("img-src data:");

    // Opt-in remote image loading still blocks internal SSRF URLs
    const ssrfImgResult = sanitizeEmailHtml(
      `<img src="https://cdn.example.com/pic.png" /><img src="http://169.254.169.254/secret.png" />`,
      { allowRemoteImages: true }
    );
    expect(ssrfImgResult.html).toContain("https://cdn.example.com/pic.png");
    expect(ssrfImgResult.html).not.toContain("169.254.169.254");
    expect(ssrfImgResult.blockedRemoteCount).toBe(1);
  });

  it("enforces attachment type allowlist, dangerous extension blocks, magic bytes, and size limits", () => {
    expect(sanitizeFilename("../../etc/passwd")).toBe("passwd");
    expect(sanitizeFilename('a<b>c"d.pdf')).toBe("a_b_c_d.pdf");

    const validPdf = Buffer.from("%PDF-1.7\nhello");
    expect(
      validateAttachmentPolicy({
        filename: "报销单.pdf",
        mimeType: "application/pdf",
        size: validPdf.length,
        content: validPdf,
      }).allowed
    ).toBe(true);

    // Block executables & double extensions & spoofed PE header
    expect(
      validateAttachmentPolicy({
        filename: "run.exe",
        mimeType: "application/octet-stream",
        size: 100,
      }).allowed
    ).toBe(false);

    expect(
      validateAttachmentPolicy({
        filename: "invoice.pdf.exe",
        mimeType: "application/pdf",
        size: 100,
      }).allowed
    ).toBe(false);

    expect(
      validateAttachmentPolicy({
        filename: "fake.png",
        mimeType: "image/png",
        size: 10,
        content: Buffer.from("MZ\x90\x00\x03\x00\x00\x00\x04\x00"),
      }).allowed
    ).toBe(false);

    expect(
      validateAttachmentPolicy({
        filename: "xss.svg",
        mimeType: "image/svg+xml",
        size: 50,
      }).allowed
    ).toBe(false);

    expect(
      validateAttachmentPolicy({
        filename: "huge.pdf",
        mimeType: "application/pdf",
        size: MAX_ATTACHMENT_BYTES + 1,
      }).allowed
    ).toBe(false);

    const manyFiles = Array.from({ length: MAX_ATTACHMENT_COUNT + 1 }, (_, idx) => ({
      filename: `f${idx}.txt`,
      mimeType: "text/plain",
      size: 10,
      content: Buffer.from("hello"),
    }));
    expect(validateBatchAttachments(manyFiles).ok).toBe(false);
  });

  it("enforces local-only Host/Origin checks and double-submit HMAC CSRF tokens", async () => {
    const evilHostReq = new NextRequest("http://127.0.0.1:3000/api/accounts", {
      headers: { host: "evil.attacker.com:3000" },
    });
    expect(validateLocalHostAndOrigin(evilHostReq).ok).toBe(false);

    const externalProxyReq = new NextRequest("http://127.0.0.1:3000/api/accounts", {
      headers: { host: "127.0.0.1:3000", "x-forwarded-for": "8.8.8.8" },
    });
    expect(validateLocalHostAndOrigin(externalProxyReq).ok).toBe(false);

    const multiHopReq = new NextRequest("http://127.0.0.1:3000/api/accounts", {
      headers: { host: "127.0.0.1:3000", "x-forwarded-for": "127.0.0.1, 172.17.0.1" },
    });
    expect(validateLocalHostAndOrigin(multiHopReq).ok).toBe(false);

    const crossSiteReq = new NextRequest("http://127.0.0.1:3000/api/accounts", {
      method: "POST",
      headers: {
        host: "127.0.0.1:3000",
        "sec-fetch-site": "cross-site",
      },
    });
    expect(validateLocalHostAndOrigin(crossSiteReq).ok).toBe(false);

    const { nonce, token } = generateCsrfPair();
    const missingTokenReq = new NextRequest("http://127.0.0.1:3000/api/accounts", {
      method: "POST",
      headers: {
        host: "127.0.0.1:3000",
        origin: "http://127.0.0.1:3000",
        cookie: `${CSRF_COOKIE_NAME}=${nonce}`,
      },
    });
    expect(verifyCsrfRequest(missingTokenReq).ok).toBe(false);

    const validReq = new NextRequest("http://127.0.0.1:3000/api/accounts", {
      method: "POST",
      headers: {
        host: "127.0.0.1:3000",
        origin: "http://127.0.0.1:3000",
        cookie: `${CSRF_COOKIE_NAME}=${nonce}`,
        [CSRF_HEADER_NAME]: token,
      },
    });
    expect(verifyCsrfRequest(validReq).ok).toBe(true);

    // Low-1: Strict Host regex blocks userinfo@ / invalid port / suffix spoofing
    for (const badHost of [
      "localhost:3000@evil.com",
      "127.0.0.1.evil.com",
      "localhost:99999",
      "localhost:0",
    ]) {
      const badReq = new NextRequest("http://127.0.0.1:3000/api/health", {
        headers: { host: badHost },
      });
      expect(validateLocalHostAndOrigin(badReq).ok).toBe(false);
    }

    // Low-1: Malformed percent-encoded cookie does not throw 500
    const malformedCookieReq = new NextRequest("http://127.0.0.1:3000/api/csrf", {
      headers: {
        host: "127.0.0.1:3000",
        cookie: `${CSRF_COOKIE_NAME}=%E0%A4%A`,
      },
    });
    const csrfRes = await getCsrfRoute(malformedCookieReq);
    expect(csrfRes.status).toBe(200);
  });

  it("enforces STARTTLS doSTARTTLS, rejects plain in production, blocks CRLF in credentials, and excludes body route from XFO DENY", async () => {
    // Medium-1
    expect(buildImapTransportOptions("starttls", false)).toEqual({
      secure: false,
      doSTARTTLS: true,
    });
    expect(buildImapTransportOptions("tls", false)).toEqual({ secure: true });
    expect(buildImapTransportOptions("plain", true)).toEqual({
      secure: false,
      doSTARTTLS: false,
    });
    expect(() => buildImapTransportOptions("plain", false)).toThrow(SecurityConfigError);

    // Medium-2: Verify next.config.ts headers matcher skips /api/messages/:id/body
    const headersList = await nextConfig.headers!();
    const globalRule = headersList[0]!;
    const matcherRe = new RegExp(`^${globalRule.source}$`);
    expect(matcherRe.test("/")).toBe(true);
    expect(matcherRe.test("/api/messages")).toBe(true);
    expect(matcherRe.test("/api/messages/msg-123/body")).toBe(false);
    expect(matcherRe.test("/api/messages/msg-123/body/")).toBe(false);

    // Low-2: validateBatchAttachments normalizes MIME
    const batchRes = validateBatchAttachments([
      {
        filename: "note.txt",
        mimeType: "text/plain; charset=utf-8",
        size: 5,
        content: Buffer.from("hello"),
      },
    ]);
    expect(batchRes.ok).toBe(true);
    expect(batchRes.items[0]?.normalizedMime).toBe("text/plain");

    // Low-3: Control characters rejected in credentials & error redaction strips secrets
    expect(() =>
      createAccount({
        provider: "163",
        email: "crlf@163.com",
        secret: "abc\r\ndef",
      })
    ).toThrow();
    expect(formatSafeImapError(new Error("FAIL PASS supersecret123 v1:aa:bb:cc"))).not.toContain(
      "supersecret123"
    );
  });

  it("redacts sensitive credentials and ciphertext envelopes from log output", () => {
    const redactedObj = redactValue({
      accountId: "acc-1",
      password: "super-secret-password",
      authCode: "my-163-auth-code",
      nested: { encryptedSecret: "v1:iv:tag:cipher" },
    }) as Record<string, unknown>;

    expect(redactedObj.accountId).toBe("acc-1");
    expect(redactedObj.password).toBe("[REDACTED]");
    expect(redactedObj.authCode).toBe("[REDACTED]");
    expect((redactedObj.nested as Record<string, unknown>).encryptedSecret).toBe("[REDACTED]");
    expect(redactString("Error connecting PASS mysecret123")).not.toContain("mysecret123");
  });
});
