import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { guardDemoModeMutation } from "@/lib/demo-mode";
import { deleteAccount, updateAccount } from "@/lib/mail/account-service";
import { guardMutatingRequest } from "@/lib/security/http-guard";
import { SsrfBlockedError } from "@/lib/security/ssrf";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const demoBlocked = guardDemoModeMutation("修改邮箱账号");
  if (demoBlocked) return demoBlocked;

  const { id } = await context.params;
  try {
    const body = await req.json();
    const updated = updateAccount(id, body);
    return NextResponse.json({ account: updated });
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
    const msg = err instanceof Error ? err.message : "更新账号失败";
    const status = msg === "账号不存在" ? 404 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const demoBlocked = guardDemoModeMutation("删除邮箱账号");
  if (demoBlocked) return demoBlocked;

  const { id } = await context.params;
  const res = deleteAccount(id);
  if (!res.deleted) {
    return NextResponse.json({ error: "账号不存在" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
