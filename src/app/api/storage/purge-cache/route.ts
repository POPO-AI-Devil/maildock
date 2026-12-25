import { NextRequest, NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { purgeAttachmentCache } from "@/lib/mail/storage-service";
import { guardMutatingRequest } from "@/lib/security/http-guard";

const purgeCacheSchema = z
  .object({
    scope: z.enum(["non_inline", "all"]).optional(),
    accountId: z.string().trim().min(1).max(128).optional(),
  })
  .optional();

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  try {
    let rawBody: unknown = undefined;
    const rawText = await req.text();
    if (rawText.trim()) {
      rawBody = JSON.parse(rawText);
    }
    const parsed = purgeCacheSchema.parse(rawBody);
    const result = purgeAttachmentCache({
      scope: parsed?.scope ?? "non_inline",
      accountId: parsed?.accountId,
    });
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof ZodError || err instanceof SyntaxError) {
      return NextResponse.json({ error: "缓存清理参数无效" }, { status: 400 });
    }
    const msg = err instanceof Error ? err.message : "清理附件缓存失败";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
