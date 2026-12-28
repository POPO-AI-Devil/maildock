import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { guardDemoModeMutation } from "@/lib/demo-mode";
import {
  createAccount,
  listAccounts,
  validateNewAccountInput,
} from "@/lib/mail/account-service";
import { formatSafeImapError, verifyImapCredentials } from "@/lib/mail/imap-sync";
import { verifySmtpCredentials } from "@/lib/mail/smtp-send";
import { guardMutatingRequest, guardReadRequest } from "@/lib/security/http-guard";
import { SsrfBlockedError } from "@/lib/security/ssrf";

export async function GET(req: NextRequest): Promise<NextResponse> {
  const denied = guardReadRequest(req);
  if (denied) return denied;

  const items = listAccounts();
  return NextResponse.json({ accounts: items });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const demoBlocked = guardDemoModeMutation("创建邮箱账号");
  if (demoBlocked) return demoBlocked;

  try {
    const body = await req.json();
    const { parsed, resolved } = validateNewAccountInput(body);

    if (parsed.verifyConnection) {
      try {
        await verifyImapCredentials({
          provider: resolved.provider,
          email: resolved.email,
          imapHost: resolved.imapHost,
          imapPort: resolved.imapPort,
          imapSecurity: resolved.imapSecurity,
          username: resolved.username,
          secret: parsed.secret,
        });
        await verifySmtpCredentials({
          smtpHost: resolved.smtpHost,
          smtpPort: resolved.smtpPort,
          smtpSecurity: resolved.smtpSecurity,
          username: resolved.username,
          secret: parsed.secret,
        });
      } catch (connErr) {
        return NextResponse.json(
          { error: formatSafeImapError(connErr) },
          { status: 400 }
        );
      }
    }

    const created = createAccount(body);
    return NextResponse.json({ account: created }, { status: 201 });
  } catch (err) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: err.issues[0]?.message || "参数格式错误" },
        { status: 400 }
      );
    }
    if (err instanceof SsrfBlockedError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 400 });
    }
    const msg = err instanceof Error ? err.message : "创建账号失败";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
