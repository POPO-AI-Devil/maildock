import fs from "node:fs";
import { NextRequest, NextResponse } from "next/server";
import {
  AttachmentAccessError,
  getDownloadableAttachment,
} from "@/lib/mail/message-service";
import { guardReadRequest } from "@/lib/security/http-guard";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string; attId: string }> }
): Promise<NextResponse> {
  const denied = guardReadRequest(req);
  if (denied) return denied;

  const { id, attId } = await context.params;
  try {
    const fileInfo = getDownloadableAttachment(id, attId);
    const bytes = fs.readFileSync(fileInfo.filePath);
    const encodedName = encodeURIComponent(fileInfo.filename);

    return new NextResponse(bytes, {
      status: 200,
      headers: {
        "Content-Type": fileInfo.mimeType || "application/octet-stream",
        "Content-Length": String(bytes.length),
        "Content-Disposition": `attachment; filename="download"; filename*=UTF-8''${encodedName}`,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox; default-src 'none'",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    if (err instanceof AttachmentAccessError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: "读取附件失败" }, { status: 500 });
  }
}
