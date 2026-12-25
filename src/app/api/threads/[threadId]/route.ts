import { NextRequest, NextResponse } from "next/server";
import { getThreadDetail } from "@/lib/mail/message-service";
import { guardReadRequest } from "@/lib/security/http-guard";
import { resolveStrictThemeId } from "@/lib/themes";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ threadId: string }> }
): Promise<NextResponse> {
  const denied = guardReadRequest(req);
  if (denied) return denied;

  const { threadId: rawThreadId } = await context.params;
  let threadId: string;
  try {
    threadId = decodeURIComponent(rawThreadId).trim();
  } catch {
    return NextResponse.json({ error: "无效的会话标识" }, { status: 400 });
  }

  if (!threadId || threadId.length > 128 || /[\r\n\0]/.test(threadId)) {
    return NextResponse.json({ error: "无效的会话标识" }, { status: 400 });
  }

  const url = new URL(req.url);
  const allowRemoteImages = url.searchParams.get("allowRemote") === "1";
  const includeTrash = url.searchParams.get("includeTrash") === "1";
  const theme = resolveStrictThemeId(url.searchParams.get("theme"));

  const detail = getThreadDetail(threadId, {
    allowRemoteImages,
    theme,
    includeTrash,
  });
  if (!detail) {
    return NextResponse.json({ error: "会话不存在" }, { status: 404 });
  }

  return NextResponse.json(detail);
}
