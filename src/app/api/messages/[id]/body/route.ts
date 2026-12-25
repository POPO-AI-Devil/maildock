import { NextRequest, NextResponse } from "next/server";
import { getMessageDetail } from "@/lib/mail/message-service";
import { buildEmailBodyCsp } from "@/lib/security/email-sanitizer";
import { guardReadRequest } from "@/lib/security/http-guard";
import { resolveStrictThemeId } from "@/lib/themes";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const denied = guardReadRequest(req);
  if (denied) return denied;

  const { id } = await context.params;
  const url = new URL(req.url);
  const allowRemote = url.searchParams.get("allowRemote") === "1";
  const theme = resolveStrictThemeId(url.searchParams.get("theme"));

  const detail = getMessageDetail(id, { allowRemoteImages: allowRemote, theme });
  if (!detail) {
    return new NextResponse("邮件不存在", {
      status: 404,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  return new NextResponse(detail.sandboxedHtml, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": buildEmailBodyCsp({
        allowRemoteImages: allowRemote,
        includeSandbox: true,
      }),
      "X-Frame-Options": "SAMEORIGIN",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "private, no-store",
    },
  });
}
