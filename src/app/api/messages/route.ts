import { NextRequest, NextResponse } from "next/server";
import { listMessages } from "@/lib/mail/message-service";
import { guardReadRequest } from "@/lib/security/http-guard";

function parseStrictNonNegInt(raw: string | null, defaultValue: number): number | null {
  if (raw === null || raw === "") return defaultValue;
  if (!/^\d+$/.test(raw)) return null;
  const num = Number(raw);
  return Number.isSafeInteger(num) ? num : null;
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const denied = guardReadRequest(req);
  if (denied) return denied;

  const url = new URL(req.url);
  const query = url.searchParams.get("q") ?? undefined;
  if (query !== undefined && query.length > 500) {
    return NextResponse.json({ error: "搜索关键词长度不能超过 500 字符" }, { status: 400 });
  }

  const limit = parseStrictNonNegInt(url.searchParams.get("limit"), 50);
  const offset = parseStrictNonNegInt(url.searchParams.get("offset"), 0);
  if (limit === null || limit < 1 || limit > 100 || offset === null || offset < 0) {
    return NextResponse.json({ error: "分页参数 limit 或 offset 无效" }, { status: 400 });
  }

  const accountId = url.searchParams.get("accountId") ?? undefined;
  const folder = url.searchParams.get("folder") ?? undefined;
  const customFolder = url.searchParams.get("customFolder") ?? undefined;
  const unreadOnly = url.searchParams.get("unread") === "1";
  const starredOnly = url.searchParams.get("starred") === "1";
  const hasAttachments = url.searchParams.get("attachments") === "1";

  try {
    const data = listMessages({
      query,
      accountId: accountId || undefined,
      folder: folder || undefined,
      customFolder: customFolder || undefined,
      unreadOnly,
      starredOnly,
      hasAttachments,
      limit,
      offset,
    });

    return NextResponse.json(data);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "查询邮件失败";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
