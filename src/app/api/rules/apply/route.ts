import { NextRequest, NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { applyRulesToExistingMessages } from "@/lib/mail/rule-service";
import { guardMutatingRequest } from "@/lib/security/http-guard";

const applySchema = z
  .object({
    ruleId: z.string().trim().min(1).max(128).optional(),
    accountId: z.string().trim().min(1).max(128).optional(),
  })
  .optional();

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  try {
    const rawText = await req.text();
    const parsed = rawText.trim() ? applySchema.parse(JSON.parse(rawText)) : undefined;
    const res = applyRulesToExistingMessages(parsed ?? {});
    return NextResponse.json({ ok: true, ...res });
  } catch (err) {
    if (err instanceof ZodError || err instanceof SyntaxError) {
      return NextResponse.json({ error: "规则执行参数无效" }, { status: 400 });
    }
    const msg = err instanceof Error ? err.message : "执行过滤规则失败";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
