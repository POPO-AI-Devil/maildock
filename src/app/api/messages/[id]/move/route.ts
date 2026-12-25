import { NextRequest, NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { AttachmentAccessError, moveMessageToCustomFolder } from "@/lib/mail/message-service";
import { guardMutatingRequest } from "@/lib/security/http-guard";

const moveSchema = z
  .object({
    customFolder: z.string().max(128).nullable().optional(),
    folder: z.string().max(128).nullable().optional(),
  })
  .refine(
    (data) => data.customFolder !== undefined || data.folder !== undefined,
    "请指定目标自定义文件夹（或传入 null 移出）"
  );

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const { id } = await context.params;
  try {
    const body = moveSchema.parse(await req.json());
    const target = body.customFolder !== undefined ? body.customFolder : (body.folder ?? null);
    const res = moveMessageToCustomFolder(id, target);
    return NextResponse.json(res);
  } catch (err) {
    if (err instanceof AttachmentAccessError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    if (err instanceof ZodError || err instanceof SyntaxError) {
      return NextResponse.json(
        { error: err instanceof ZodError ? err.issues[0]?.message || "参数无效" : "JSON 格式无效" },
        { status: 400 }
      );
    }
    const msg = err instanceof Error ? err.message : "移动文件夹失败";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
