import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { guardDemoModeMutation } from "@/lib/demo-mode";
import {
  deleteNotificationChannel,
  updateNotificationChannel,
} from "@/lib/notifications/channel-service";
import {
  NotificationSsrfError,
  sanitizeNotificationError,
} from "@/lib/notifications/ssrf-guard";
import { guardMutatingRequest, readBoundedJsonBody } from "@/lib/security/http-guard";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const demoBlocked = guardDemoModeMutation("修改通知渠道");
  if (demoBlocked) return demoBlocked;

  const { id } = await context.params;
  const parsedBody = await readBoundedJsonBody(req, 32 * 1024);
  if (!parsedBody.ok) {
    return NextResponse.json({ error: parsedBody.error }, { status: parsedBody.status });
  }

  try {
    const channel = updateNotificationChannel(id, parsedBody.data);
    return NextResponse.json(
      { channel },
      {
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  } catch (err) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: err.issues[0]?.message || "通知渠道参数格式错误" },
        { status: 400 }
      );
    }
    if (err instanceof NotificationSsrfError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 400 });
    }
    const msg = sanitizeNotificationError(err);
    const status = msg === "通知渠道不存在" ? 404 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const demoBlocked = guardDemoModeMutation("删除通知渠道");
  if (demoBlocked) return demoBlocked;

  const { id } = await context.params;
  const res = deleteNotificationChannel(id);
  if (!res.deleted) {
    return NextResponse.json({ error: "通知渠道不存在" }, { status: 404 });
  }
  return NextResponse.json(
    { ok: true },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
}
