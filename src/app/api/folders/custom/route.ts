import { NextRequest, NextResponse } from "next/server";
import { z, ZodError } from "zod";
import {
  createCustomFolder,
  deleteCustomFolder,
  listCustomFolders,
} from "@/lib/mail/message-service";
import { guardMutatingRequest, guardReadRequest } from "@/lib/security/http-guard";

export async function GET(req: NextRequest): Promise<NextResponse> {
  const denied = guardReadRequest(req);
  if (denied) return denied;

  return NextResponse.json({ folders: listCustomFolders() });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  try {
    const body = z.object({ name: z.string().max(128) }).parse(await req.json());
    const folders = createCustomFolder(body.name);
    return NextResponse.json({ ok: true, folders }, { status: 201 });
  } catch (err) {
    if (err instanceof ZodError || err instanceof SyntaxError) {
      return NextResponse.json({ error: "自定义文件夹名称无效" }, { status: 400 });
    }
    const msg = err instanceof Error ? err.message : "创建自定义文件夹失败";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const url = new URL(req.url);
  let name = url.searchParams.get("name")?.trim() ?? "";

  if (!name) {
    try {
      const rawText = await req.text();
      if (rawText.trim()) {
        const parsed = z.object({ name: z.string().trim().min(1).max(128) }).parse(JSON.parse(rawText));
        name = parsed.name;
      }
    } catch {
      return NextResponse.json({ error: "缺少或无效的文件夹名称" }, { status: 400 });
    }
  }

  try {
    const folders = deleteCustomFolder(name);
    return NextResponse.json({ ok: true, folders });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "删除自定义文件夹失败";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
