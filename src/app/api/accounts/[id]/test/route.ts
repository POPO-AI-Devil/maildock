import { NextRequest, NextResponse } from "next/server";
import { ZodError, z } from "zod";
import { guardDemoModeMutation } from "@/lib/demo-mode";
import { getAccountById } from "@/lib/mail/account-service";
import { formatSafeImapError, verifyImapCredentials } from "@/lib/mail/imap-sync";
import { verifySmtpCredentials } from "@/lib/mail/smtp-send";
import { decryptSecret } from "@/lib/security/crypto";
import { guardMutatingRequest } from "@/lib/security/http-guard";
import { getValidOAuthAccessToken } from "@/lib/security/oauth";
import { assertSafeHostLiteral, SsrfBlockedError, validateMailPort } from "@/lib/security/ssrf";

const testOverrideSchema = z
  .object({
    username: z.string().trim().min(1).max(254).refine((v) => !/[\r\n\0]/.test(v)).optional(),
    secret: z.string().min(1).max(512).refine((v) => !/[\r\n\0]/.test(v)).optional(),
    imapHost: z.string().trim().min(1).max(255).optional(),
    imapPort: z.coerce.number().int().min(1).max(65535).optional(),
    imapSecurity: z.enum(["tls", "starttls", "plain"]).optional(),
    smtpHost: z.string().trim().min(1).max(255).optional(),
    smtpPort: z.coerce.number().int().min(1).max(65535).optional(),
    smtpSecurity: z.enum(["tls", "starttls", "plain"]).optional(),
  })
  .optional();

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const demoBlocked = guardDemoModeMutation("测试邮件服务器连接");
  if (demoBlocked) return demoBlocked;

  const { id } = await context.params;
  const account = getAccountById(id);
  if (!account) {
    return NextResponse.json({ error: "账号不存在" }, { status: 404 });
  }

  try {
    let rawBody: unknown = undefined;
    const rawText = await req.text();
    if (rawText.trim()) {
      rawBody = JSON.parse(rawText);
    }
    const overrides = testOverrideSchema.parse(rawBody);

    const allowMock = process.env.MAILDOCK_ALLOW_LOCAL_MOCK_MAIL === "1";
    const imapHost = overrides?.imapHost ?? account.imapHost;
    const imapPort = overrides?.imapPort ?? account.imapPort;
    const imapSecurity = overrides?.imapSecurity ?? account.imapSecurity;
    const smtpHost = overrides?.smtpHost ?? account.smtpHost;
    const smtpPort = overrides?.smtpPort ?? account.smtpPort;
    const smtpSecurity = overrides?.smtpSecurity ?? account.smtpSecurity;

    if (!allowMock && (imapSecurity === "plain" || smtpSecurity === "plain")) {
      return NextResponse.json(
        { ok: false, error: "出于凭据安全考虑，生产环境仅允许使用 TLS 或 STARTTLS 加密连接。" },
        { status: 400 }
      );
    }

    validateMailPort(imapPort, { allowLoopbackMock: allowMock, purpose: "imap" });
    validateMailPort(smtpPort, { allowLoopbackMock: allowMock, purpose: "smtp" });
    assertSafeHostLiteral(imapHost, { allowLoopbackMock: allowMock, purpose: "imap" });
    assertSafeHostLiteral(smtpHost, { allowLoopbackMock: allowMock, purpose: "smtp" });

    const isOAuthAccount = account.authType === "oauth2" && !overrides?.secret;
    const username = isOAuthAccount ? account.email : (overrides?.username ?? account.username);
    let accessToken: string | undefined;
    let secret: string | undefined;
    if (isOAuthAccount) {
      const tokenInfo = await getValidOAuthAccessToken(account.id);
      accessToken = tokenInfo.accessToken;
    } else {
      secret =
        overrides?.secret ?? decryptSecret(account.encryptedSecret, `account:${account.id}:secret`);
    }

    const imapResult = await verifyImapCredentials({
      provider: account.provider,
      email: account.email,
      imapHost,
      imapPort,
      imapSecurity,
      username,
      authType: isOAuthAccount ? "oauth2" : "password",
      secret,
      accessToken,
    });
    await verifySmtpCredentials({
      smtpHost,
      smtpPort,
      smtpSecurity,
      username,
      email: account.email,
      authType: isOAuthAccount ? "oauth2" : "password",
      secret,
      accessToken,
    });

    return NextResponse.json({
      ok: true,
      imap: imapResult,
      smtp: { ok: true },
    });
  } catch (err) {
    if (err instanceof ZodError || err instanceof SyntaxError) {
      return NextResponse.json({ ok: false, error: "测试参数格式无效" }, { status: 400 });
    }
    if (err instanceof SsrfBlockedError) {
      return NextResponse.json({ ok: false, error: err.message, code: err.code }, { status: 400 });
    }
    return NextResponse.json(
      { ok: false, error: formatSafeImapError(err) },
      { status: 400 }
    );
  }
}
