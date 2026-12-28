import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { createRealtimeSseStream } from "@/lib/realtime/event-bus";
import { guardReadRequest } from "@/lib/security/http-guard";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest): Promise<Response> {
  const denied = guardReadRequest(req);
  if (denied) return denied;

  const created = createRealtimeSseStream({ signal: req.signal });
  if (!created.ok) {
    return NextResponse.json(
      {
        error: "实时事件连接数已达上限，请关闭多余标签页后重试。",
        code: "SSE_CLIENT_LIMIT_EXCEEDED",
      },
      {
        status: 429,
        headers: {
          "Cache-Control": "no-store",
          "Retry-After": "5",
        },
      }
    );
  }

  return new Response(created.stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
