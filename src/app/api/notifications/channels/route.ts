import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { guardDemoModeMutation } from "@/lib/demo-mode";
import {
  createNotificationChannel,
  listNotificationChannels,
} from "@/lib/notifications/channel-service";
import {
  NotificationSsrfError,
  sanitizeNotificationError,
} from "@/lib/notifications/ssrf-guard";
import {
  guardMutatingRequest,
  guardReadRequest,
  readBoundedJsonBody,
} from "@/lib/security/http-guard";

export async function GET(req: NextRequest): Promise<NextResponse> {
  const denied = guardReadRequest(req);
  if (denied) return denied;

  const channels = listNotificationChannels();
  return NextResponse.json(
    { channels },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const demoBlocked = guardDemoModeMutation("新增通知渠道");
  if (demoBlocked) return demoBlocked;

  const parsedBody = await readBoundedJsonBody(req, 32 * 1024);
  if (!parsedBody.ok) {
    return NextResponse.json({ error: parsedBody.error }, { status: parsedBody.status });
  }

  try {
    const channel = createNotificationChannel(parsedBody.data);
    return NextResponse.json(
      { channel },
      {
        status: 201,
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
    return NextResponse.json({ error: sanitizeNotificationError(err) }, { status: 400 });
  }
}
