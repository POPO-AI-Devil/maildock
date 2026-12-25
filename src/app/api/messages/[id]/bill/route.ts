import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { getDbContext } from "@/db";
import { messages } from "@/db/schema";
import { resolveFinanceTrackerUrl } from "@/lib/integrations/finance-tracker";
import {
  buildBillExportCsv,
  buildBillExportPayload,
  hydrateBillMetadata,
  parseBillEmail,
  type ParsedBillMetadata,
} from "@/lib/mail/bill-parser";
import { guardReadRequest } from "@/lib/security/http-guard";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const denied = guardReadRequest(req);
  if (denied) return denied;

  const { id } = await context.params;
  const ctx = getDbContext();
  const row = ctx.db.select().from(messages).where(eq(messages.id, id)).get();
  if (!row) {
    return NextResponse.json({ error: "邮件不存在" }, { status: 404 });
  }

  const url = new URL(req.url);
  const forceRefresh = url.searchParams.get("refresh") === "1";

  let bill: ParsedBillMetadata | null = null;
  if (!forceRefresh && row.billMetaJson) {
    try {
      bill = hydrateBillMetadata(JSON.parse(row.billMetaJson));
    } catch {
      bill = null;
    }
  }

  if (!bill) {
    bill = parseBillEmail({
      subject: row.subject,
      fromName: row.fromName,
      fromAddress: row.fromAddress,
      textBody: row.textBody,
      rawHtmlBody: row.rawHtmlBody,
      dateMs: row.dateMs,
    });

    ctx.db
      .update(messages)
      .set({
        billMetaJson: JSON.stringify(bill),
        updatedAt: Date.now(),
      })
      .where(eq(messages.id, row.id))
      .run();
  }

  const exportJson = buildBillExportPayload(
    { id: row.id, subject: row.subject, fromAddress: row.fromAddress },
    bill
  );
  const exportCsv = buildBillExportCsv(
    { id: row.id, subject: row.subject, fromAddress: row.fromAddress },
    bill
  );

  const download = url.searchParams.get("download") === "1";
  const format = url.searchParams.get("format");
  const safeId = row.id.replace(/[^a-zA-Z0-9_-]/g, "");

  if (download && format === "csv") {
    return new NextResponse(exportCsv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="maildock-bill-${safeId || "export"}.csv"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  if (download && format === "json") {
    return new NextResponse(JSON.stringify(exportJson, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="maildock-bill-${safeId || "export"}.json"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  const trackerCfg = resolveFinanceTrackerUrl();

  return NextResponse.json(
    {
      messageId: row.id,
      bill,
      financeTrackerConfigured: trackerCfg.configured,
      exports: {
        json: exportJson,
        csv: exportCsv,
      },
    },
    {
      headers: {
        "Cache-Control": "private, no-store",
      },
    }
  );
}
