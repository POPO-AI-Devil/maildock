import { NextRequest, NextResponse } from "next/server";
import { getAccountById } from "@/lib/mail/account-service";
import { formatSafeImapError, testImapConnection } from "@/lib/mail/imap-sync";
import { testSmtpConnection } from "@/lib/mail/smtp-send";
import { guardMutatingRequest } from "@/lib/security/http-guard";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const { id } = await context.params;
  const account = getAccountById(id);
  if (!account) {
    return NextResponse.json({ error: "账号不存在" }, { status: 404 });
  }

  try {
    const imapResult = await testImapConnection(account);
    await testSmtpConnection(account.id);
    return NextResponse.json({
      ok: true,
      imap: imapResult,
      smtp: { ok: true },
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: formatSafeImapError(err) },
      { status: 400 }
    );
  }
}
