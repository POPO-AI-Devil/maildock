import { NextRequest, NextResponse } from "next/server";
import {
  AttachmentAccessError,
  getPreviewableAttachment,
} from "@/lib/mail/message-service";
import { guardReadRequest } from "@/lib/security/http-guard";

const PREVIEW_CSP =
  "sandbox; default-src 'none'; img-src 'self' blob: data:; object-src 'self'; frame-ancestors 'self'";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string; attId: string }> }
): Promise<NextResponse> {
  const denied = guardReadRequest(req);
  if (denied) return denied;

  const { id, attId } = await context.params;
  try {
    const preview = getPreviewableAttachment(id, attId);
    const encodedName = encodeURIComponent(preview.filename);

    return new NextResponse(new Uint8Array(preview.bytes), {
      status: 200,
      headers: {
        "Content-Type": preview.mimeType,
        "Content-Length": String(preview.bytes.length),
        "Content-Disposition": `inline; filename="preview"; filename*=UTF-8''${encodedName}`,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": PREVIEW_CSP,
        "X-Frame-Options": "SAMEORIGIN",
        "Referrer-Policy": "no-referrer",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    if (err instanceof AttachmentAccessError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: "在线预览附件失败" }, { status: 500 });
  }
}
