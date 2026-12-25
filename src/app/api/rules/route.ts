import { NextRequest, NextResponse } from "next/server";
import { z, ZodError } from "zod";
import {
  createRule,
  deleteRule,
  listRules,
  updateRule,
} from "@/lib/mail/rule-service";
import { guardMutatingRequest, guardReadRequest } from "@/lib/security/http-guard";

export async function GET(req: NextRequest): Promise<NextResponse> {
  const denied = guardReadRequest(req);
  if (denied) return denied;

  const rules = listRules();
  return NextResponse.json({ rules });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  try {
    const body = await req.json();
    const rule = createRule(body);
    return NextResponse.json({ ok: true, rule }, { status: 201 });
  } catch (err) {
    if (err instanceof ZodError || err instanceof SyntaxError) {
      return NextResponse.json(
        {
          error:
            err instanceof ZodError ? err.issues[0]?.message || "规则参数无效" : "JSON 格式无效",
        },
        { status: 400 }
      );
    }
    const msg = err instanceof Error ? err.message : "创建过滤规则失败";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  try {
    const url = new URL(req.url);
    const queryId = url.searchParams.get("id")?.trim();
    const rawBody = (await req.json()) as Record<string, unknown>;
    const payload = queryId && !rawBody.id ? { ...rawBody, id: queryId } : rawBody;
    const rule = updateRule(payload as Parameters<typeof updateRule>[0]);
    return NextResponse.json({ ok: true, rule });
  } catch (err) {
    if (err instanceof ZodError || err instanceof SyntaxError) {
      return NextResponse.json(
        {
          error:
            err instanceof ZodError ? err.issues[0]?.message || "规则更新参数无效" : "JSON 格式无效",
        },
        { status: 400 }
      );
    }
    const msg = err instanceof Error ? err.message : "更新过滤规则失败";
    const status = msg === "规则不存在" ? 404 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const url = new URL(req.url);
  let id = url.searchParams.get("id")?.trim() ?? "";

  if (!id) {
    try {
      const rawText = await req.text();
      if (rawText.trim()) {
        const parsed = z.object({ id: z.string().trim().min(1).max(128) }).parse(JSON.parse(rawText));
        id = parsed.id;
      }
    } catch {
      return NextResponse.json({ error: "缺少或无效的规则 ID" }, { status: 400 });
    }
  }

  if (!id || id.length > 128) {
    return NextResponse.json({ error: "缺少或无效的规则 ID" }, { status: 400 });
  }

  const res = deleteRule(id);
  if (!res.deleted) {
    return NextResponse.json({ error: "规则不存在" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
