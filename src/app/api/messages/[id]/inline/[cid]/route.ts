import fs from "node:fs";
import { NextRequest, NextResponse } from "next/server";
import { AttachmentAccessError, getInlineAttachment } from "@/lib/mail/message-service";
import { guardReadRequest } from "@/lib/security/http-guard";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string; cid: string }> }
): Promise<NextResponse> {
  const denied = guardReadRequest(req);
  if (denied) return denied;

  const { id, cid } = await context.params;
  let decodedCid: string;
  try {
    decodedCid = decodeURIComponent(cid);
  } catch {
    return NextResponse.json({ error: "无效的内联图片标识" }, { status: 400 });
  }

  try {
    const fileInfo = getInlineAttachment(id, decodedCid);
    const bytes = fs.readFileSync(fileInfo.filePath);
    const encodedName = encodeURIComponent(fileInfo.filename);

    return new NextResponse(bytes, {
      status: 200,
      headers: {
        "Content-Type": fileInfo.mimeType,
        "Content-Length": String(bytes.length),
        "Content-Disposition": `inline; filename="inline"; filename*=UTF-8''${encodedName}`,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox; default-src 'none'",
        "Referrer-Policy": "no-referrer",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    if (err instanceof AttachmentAccessError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: "读取内联图片失败" }, { status: 500 });
  }
}
