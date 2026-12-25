import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { getDbContext } from "@/db";
import { messages } from "@/db/schema";
import { resolveFinanceTrackerUrl } from "@/lib/integrations/finance-tracker";
import { logger, redactString } from "@/lib/logger";
import {
  buildBillExportPayload,
  formatBillAmount,
  hydrateBillMetadata,
  parseBillEmail,
  type ParsedBillMetadata,
} from "@/lib/mail/bill-parser";
import { guardMutatingRequest } from "@/lib/security/http-guard";

const FORBIDDEN_CLIENT_URL_KEYS = new Set([
  "url",
  "targeturl",
  "webhookurl",
  "endpoint",
  "financetrackerurl",
  "baseurl",
  "host",
  "callbackurl",
  "redirecturl",
  "serverurl",
]);

const pushBillSchema = z
  .object({
    messageId: z.string().trim().min(1).max(128),
    confirm: z.literal(true),
    merchant: z.string().trim().min(1).max(120).optional(),
    amount: z.number().finite().positive().max(100_000_000).optional(),
    currency: z.string().trim().min(1).max(10).optional(),
    billingDate: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    category: z
      .enum(["invoice", "receipt", "statement", "order", "subscription", "utility", "other"])
      .optional(),
    isSubscription: z.boolean().optional(),
    billingCycle: z
      .enum(["monthly", "yearly", "quarterly", "weekly", "one_time"])
      .nullable()
      .optional(),
  })
  .strict();

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json({ error: "请求体必须是合法 JSON。" }, { status: 400 });
  }

  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return NextResponse.json({ error: "请求体格式无效。" }, { status: 400 });
  }

  for (const key of Object.keys(rawBody as Record<string, unknown>)) {
    if (FORBIDDEN_CLIENT_URL_KEYS.has(key.toLowerCase())) {
      return NextResponse.json(
        {
          error:
            "安全策略严禁接受客户端传入目标 URL（防 SSRF），仅允许推送到宿主机配置的可信地址。",
        },
        { status: 400 }
      );
    }
  }

  let input: z.infer<typeof pushBillSchema>;
  try {
    input = pushBillSchema.parse(rawBody);
  } catch (err) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: "账单推送参数不合法或缺少用户确认标识（confirm: true）。" },
        { status: 400 }
      );
    }
    return NextResponse.json({ error: "请求参数解析失败。" }, { status: 400 });
  }

  const trackerCfg = resolveFinanceTrackerUrl();
  if (!trackerCfg.configured) {
    const message =
      trackerCfg.reason === "unset"
        ? "宿主机尚未配置 MAILDOCK_FINANCE_TRACKER_URL，无法直接推送；请使用「一键导出 JSON」或「导出 CSV」手动导入 finance-tracker。"
        : trackerCfg.error;
    return NextResponse.json(
      {
        error: message,
        code:
          trackerCfg.reason === "unset"
            ? "FINANCE_TRACKER_NOT_CONFIGURED"
            : "FINANCE_TRACKER_INVALID_CONFIG",
        configured: false,
      },
      { status: 503 }
    );
  }

  const ctx = getDbContext();
  const row = ctx.db.select().from(messages).where(eq(messages.id, input.messageId)).get();
  if (!row) {
    return NextResponse.json({ error: "邮件不存在" }, { status: 404 });
  }

  let bill: ParsedBillMetadata | null = null;
  if (row.billMetaJson) {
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
      .set({ billMetaJson: JSON.stringify(bill), updatedAt: Date.now() })
      .where(eq(messages.id, row.id))
      .run();
  }

  const finalMerchant = input.merchant ?? bill.merchant ?? bill.vendor;
  const finalAmount = input.amount ?? bill.amount;
  const finalCurrency = (input.currency ?? bill.currency ?? "CNY").toUpperCase();
  const finalBillingDate = input.billingDate ?? bill.billingDate;
  const finalCategory = input.category ?? bill.category;
  const finalIsSubscription = input.isSubscription ?? bill.isSubscription;
  const finalBillingCycle =
    input.billingCycle !== undefined ? input.billingCycle : bill.billingCycle;

  if (finalAmount === null || !Number.isFinite(finalAmount) || finalAmount <= 0) {
    return NextResponse.json(
      { error: "未识别到有效账单金额，无法推送到 finance-tracker。" },
      { status: 400 }
    );
  }

  const mergedBill: ParsedBillMetadata = {
    ...bill,
    isBill: true,
    vendor: finalMerchant,
    merchant: finalMerchant,
    amount: finalAmount,
    currency: finalCurrency,
    formattedAmount: formatBillAmount(finalAmount, finalCurrency),
    billingDate: finalBillingDate,
    category: finalCategory,
    isSubscription: finalIsSubscription,
    billingCycle: finalBillingCycle,
  };

  const payload = buildBillExportPayload(
    { id: row.id, subject: row.subject, fromAddress: row.fromAddress },
    mergedBill
  );

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "User-Agent": "Maildock-BillSync/2.0",
  };
  const apiToken = process.env.MAILDOCK_FINANCE_TRACKER_TOKEN?.trim();
  if (apiToken) {
    headers.Authorization = `Bearer ${apiToken}`;
  }

  try {
    const upstreamRes = await fetch(trackerCfg.normalizedUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
    });

    if (upstreamRes.status >= 300 && upstreamRes.status < 400) {
      return NextResponse.json(
        { error: "finance-tracker 响应了重定向请求，安全策略已拒绝自动跟随重定向。" },
        { status: 502 }
      );
    }

    if (!upstreamRes.ok) {
      logger.warn("finance-tracker push returned non-OK status", {
        messageId: row.id,
        status: upstreamRes.status,
      });
      return NextResponse.json(
        { error: `推送失败：finance-tracker 返回状态码 ${upstreamRes.status}。` },
        { status: 502 }
      );
    }

    return NextResponse.json({
      ok: true,
      pushed: true,
      messageId: row.id,
      bill: payload,
    });
  } catch (err) {
    const safeMsg = err instanceof Error ? redactString(err.message) : "连接失败";
    logger.warn("finance-tracker push network error", {
      messageId: row.id,
      reason: safeMsg,
    });
    return NextResponse.json(
      { error: "无法连接到宿主机配置的 finance-tracker 服务，请稍后重试或改用 JSON/CSV 导出。" },
      { status: 502 }
    );
  }
}
