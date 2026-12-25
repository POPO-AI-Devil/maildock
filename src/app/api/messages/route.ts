import { NextRequest, NextResponse } from "next/server";
import { listMessages } from "@/lib/mail/message-service";
import { guardReadRequest } from "@/lib/security/http-guard";

export async function GET(req: NextRequest): Promise<NextResponse> {
  const denied = guardReadRequest(req);
  if (denied) return denied;

  const url = new URL(req.url);
  const query = url.searchParams.get("q") ?? undefined;
  const accountId = url.searchParams.get("accountId") ?? undefined;
  const folder = url.searchParams.get("folder") ?? undefined;
  const unreadOnly = url.searchParams.get("unread") === "1";
  const starredOnly = url.searchParams.get("starred") === "1";
  const hasAttachments = url.searchParams.get("attachments") === "1";
  const limit = Number(url.searchParams.get("limit") ?? "50");
  const offset = Number(url.searchParams.get("offset") ?? "0");

  const data = listMessages({
    query,
    accountId: accountId || undefined,
    folder: folder || undefined,
    unreadOnly,
    starredOnly,
    hasAttachments,
    limit: Number.isFinite(limit) ? limit : 50,
    offset: Number.isFinite(offset) ? offset : 0,
  });

  return NextResponse.json(data);
}
