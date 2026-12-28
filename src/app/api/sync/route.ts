import { NextRequest, NextResponse } from "next/server";
import { guardDemoModeMutation } from "@/lib/demo-mode";
import { listAccounts } from "@/lib/mail/account-service";
import { formatSafeImapError, syncAccount } from "@/lib/mail/imap-sync";
import { guardMutatingRequest } from "@/lib/security/http-guard";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const demoBlocked = guardDemoModeMutation("全量同步远端邮箱");
  if (demoBlocked) return demoBlocked;

  const enabledAccounts = listAccounts().filter((a) => a.enabled);
  const settled = await Promise.allSettled(
    enabledAccounts.map((acc) => syncAccount(acc.id))
  );

  const results = settled.map((item, idx) => {
    const account = enabledAccounts[idx]!;
    if (item.status === "fulfilled") {
      return { accountId: account.id, email: account.email, ok: true, result: item.value };
    }
    return {
      accountId: account.id,
      email: account.email,
      ok: false,
      error: formatSafeImapError(item.reason),
    };
  });

  return NextResponse.json({ ok: true, results });
}
