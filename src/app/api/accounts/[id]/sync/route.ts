import { NextRequest, NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { guardDemoModeMutation } from "@/lib/demo-mode";
import { getAccountById } from "@/lib/mail/account-service";
import { formatSafeImapError, syncAccount, type SyncAccountOptions } from "@/lib/mail/imap-sync";
import { guardMutatingRequest } from "@/lib/security/http-guard";

const syncOptionsSchema = z
  .object({
    loadOlder: z.boolean().optional(),
    olderWindowDays: z.number().int().min(0).max(3650).optional(),
    olderBatchSize: z.number().int().min(1).max(200).optional(),
    syncWindowDays: z
      .number()
      .int()
      .refine((v) => v === 0 || v === 30 || v === 90 || v === 365, "无效的同步天数窗口")
      .optional(),
  })
  .optional();

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const demoBlocked = guardDemoModeMutation("同步远端邮箱");
  if (demoBlocked) return demoBlocked;

  const { id } = await context.params;
  const account = getAccountById(id);
  if (!account) {
    return NextResponse.json({ error: "账号不存在" }, { status: 404 });
  }

  let syncOpts: SyncAccountOptions = {};
  try {
    const rawText = await req.text();
    if (rawText.trim()) {
      const parsed = syncOptionsSchema.parse(JSON.parse(rawText));
      if (parsed) {
        syncOpts = {
          loadOlder: parsed.loadOlder,
          olderWindowDays: parsed.olderWindowDays,
          olderBatchSize: parsed.olderBatchSize,
          syncWindowDays: parsed.syncWindowDays,
        };
      }
    }
  } catch (err) {
    if (err instanceof ZodError || err instanceof SyntaxError) {
      return NextResponse.json({ ok: false, error: "同步参数格式无效" }, { status: 400 });
    }
    return NextResponse.json({ ok: false, error: "同步参数解析失败" }, { status: 400 });
  }

  try {
    const result = await syncAccount(id, syncOpts);
    return NextResponse.json({ ok: true, result });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: formatSafeImapError(err) },
      { status: 502 }
    );
  }
}
