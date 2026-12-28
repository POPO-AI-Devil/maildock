import { NextRequest, NextResponse } from "next/server";
import { guardDemoModeMutation } from "@/lib/demo-mode";
import {
  TEST_NOTIFY_GLOBAL_RATE_LIMIT_MAX_REQUESTS,
  consumeNotificationTestRateLimit,
  getNotificationChannelPublic,
} from "@/lib/notifications/channel-service";
import { sendTestNotificationForChannel } from "@/lib/notifications/dispatcher";
import { guardMutatingRequest } from "@/lib/security/http-guard";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const demoBlocked = guardDemoModeMutation("测试通知推送");
  if (demoBlocked) return demoBlocked;

  const { id } = await context.params;

  // 1. Global outbound test ceiling first (max 15 requests / minute across all channels)
  const globalLimit = consumeNotificationTestRateLimit(
    "global:notify-test",
    Date.now(),
    TEST_NOTIFY_GLOBAL_RATE_LIMIT_MAX_REQUESTS
  );
  if (!globalLimit.allowed) {
    return NextResponse.json(
      {
        error: `测试推送请求过于频繁，请 ${globalLimit.retryAfterSeconds} 秒后重试。`,
        retryAfterSeconds: globalLimit.retryAfterSeconds,
      },
      {
        status: 429,
        headers: {
          "Cache-Control": "no-store",
          "Retry-After": String(globalLimit.retryAfterSeconds),
        },
      }
    );
  }

  // 2. Verify channel exists before allocating a per-channel limiter bucket (prevents fake-ID eviction)
  const existing = getNotificationChannelPublic(id);
  if (!existing) {
    return NextResponse.json({ error: "通知渠道不存在" }, { status: 404 });
  }

  // 3. Per-channel sliding-window limit (max 5 requests / minute)
  const channelLimit = consumeNotificationTestRateLimit(`channel:${id}`);
  if (!channelLimit.allowed) {
    return NextResponse.json(
      {
        error: `测试推送过于频繁，请 ${channelLimit.retryAfterSeconds} 秒后重试。`,
        retryAfterSeconds: channelLimit.retryAfterSeconds,
      },
      {
        status: 429,
        headers: {
          "Cache-Control": "no-store",
          "Retry-After": String(channelLimit.retryAfterSeconds),
        },
      }
    );
  }

  const result = await sendTestNotificationForChannel(id);
  if (result.notFound) {
    return NextResponse.json({ error: result.error || "通知渠道不存在" }, { status: 404 });
  }

  if (!result.ok) {
    const status = result.ssrfBlocked ? 400 : 502;
    return NextResponse.json(
      {
        ok: false,
        error: result.error || "测试推送失败",
        ...(result.ssrfBlocked ? { code: "NOTIFICATION_SSRF_BLOCKED" } : {}),
        channel: result.channel ?? null,
      },
      {
        status,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  }

  return NextResponse.json(
    {
      ok: true,
      channel: result.channel ?? null,
    },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
}
