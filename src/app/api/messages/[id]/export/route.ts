import { NextRequest, NextResponse } from "next/server";
import { buildMessageEml } from "@/lib/mail/eml-export";
import { guardReadRequest } from "@/lib/security/http-guard";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const denied = guardReadRequest(req);
  if (denied) return denied;

  const { id } = await context.params;
  try {
    const eml = await buildMessageEml(id);
    if (!eml) {
      return NextResponse.json({ error: "邮件不存在" }, { status: 404 });
    }

    const encodedName = encodeURIComponent(eml.filename);
    return new NextResponse(new Uint8Array(eml.content), {
      status: 200,
      headers: {
        "Content-Type": eml.mimeType,
        "Content-Length": String(eml.content.length),
        "Content-Disposition": `attachment; filename="message.eml"; filename*=UTF-8''${encodedName}`,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox; default-src 'none'",
        "Cache-Control": "private, no-store",
      },
    });
  } catch {
    return NextResponse.json({ error: "导出 .eml 邮件失败" }, { status: 500 });
  }
}
