import { NextRequest, NextResponse } from "next/server";
import { buildNonSensitiveBackupExport } from "@/lib/mail/backup-export";
import { guardMutatingRequest } from "@/lib/security/http-guard";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const payload = buildNonSensitiveBackupExport();
  const dateStamp = new Date(payload.exportedAtMs).toISOString().slice(0, 10);
  const jsonText = JSON.stringify(payload, null, 2);

  return new NextResponse(jsonText, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="maildock-backup-${dateStamp}.json"`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox; default-src 'none'",
      "Cache-Control": "private, no-store",
    },
  });
}
