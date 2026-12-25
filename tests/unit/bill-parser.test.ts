import { describe, expect, it } from "vitest";
import { resolveFinanceTrackerUrl } from "@/lib/integrations/finance-tracker";
import {
  buildBillExportCsv,
  buildBillExportPayload,
  hydrateBillMetadata,
  parseBillEmail,
} from "@/lib/mail/bill-parser";

describe("Bill & Subscription Email Parser", () => {
  it("extracts 招商银行信用卡 RMB statement bill accurately while ignoring credit limit and minimum payment", () => {
    const bill = parseBillEmail({
      subject: "招商银行信用卡电子账单-2026年12月",
      fromName: "招商银行信用卡",
      fromAddress: "cc@cmbchina.com",
      textBody: `
        尊敬的持卡人：
        您的招商银行信用卡2026年12月电子账单已生成：
        账单日：2026/12/25
        最后还款日：2027/01/13
        信用额度：RMB 50,000.00
        本期应还金额：RMB 3,280.50
        最低还款额：RMB 328.05
      `,
      dateMs: Date.UTC(2026, 11, 25, 8, 0, 0),
    });

    expect(bill.isBill).toBe(true);
    expect(bill.merchant).toBe("招商银行信用卡");
    expect(bill.vendor).toBe("招商银行信用卡");
    expect(bill.amount).toBe(3280.5);
    expect(bill.currency).toBe("CNY");
    expect(bill.formattedAmount).toBe("¥3,280.50");
    expect(bill.category).toBe("statement");
    expect(bill.isSubscription).toBe(false);
    expect(bill.billingDate).toBe("2026-12-25");
    expect(bill.dueDateMs).toBe(Date.UTC(2027, 0, 13));
    expect(bill.confidence).toBeGreaterThanOrEqual(0.8);
  });

  it("extracts HTML-formatted 招商银行 bill accurately", () => {
    const bill = parseBillEmail({
      subject: "招商银行信用卡电子账单",
      fromAddress: "service@cmbchina.com",
      rawHtmlBody: `
        <table>
          <tr><td>信用额度</td><td>￥80,000.00</td></tr>
          <tr><td>本期应还金额</td><td>￥1,980.25</td></tr>
          <tr><td>账单日</td><td>2026年12月20日</td></tr>
        </table>
      `,
    });

    expect(bill.isBill).toBe(true);
    expect(bill.merchant).toBe("招商银行信用卡");
    expect(bill.amount).toBe(1980.25);
    expect(bill.currency).toBe("CNY");
    expect(bill.billingDate).toBe("2026-12-20");
    expect(bill.category).toBe("statement");
  });

  it("extracts OpenAI / ChatGPT USD monthly subscription receipt", () => {
    const bill = parseBillEmail({
      subject: "Your receipt from OpenAI (#2A4B-8812)",
      fromName: "OpenAI",
      fromAddress: "noreply@tm.openai.com",
      textBody: `
        Receipt from OpenAI
        Receipt #2A4B-8812
        Date paid: December 25, 2026
        ChatGPT Plus Subscription (Monthly)
        Qty 1  $20.00
        Amount paid: $20.00 USD
      `,
      dateMs: Date.UTC(2026, 11, 25, 10, 0, 0),
    });

    expect(bill.isBill).toBe(true);
    expect(bill.merchant).toBe("OpenAI");
    expect(bill.vendor).toBe("OpenAI");
    expect(bill.amount).toBe(20);
    expect(bill.currency).toBe("USD");
    expect(bill.formattedAmount).toBe("$20.00");
    expect(bill.category).toBe("subscription");
    expect(bill.isSubscription).toBe(true);
    expect(bill.billingCycle).toBe("monthly");
    expect(bill.billingDate).toBe("2026-12-25");
    expect(bill.invoiceNumber).toBe("2A4B-8812");
    expect(bill.confidence).toBeGreaterThanOrEqual(0.85);
  });

  it("extracts Apple, Aliyun, Tencent Cloud, AWS, and GitHub Copilot bills & subscriptions", () => {
    const apple = parseBillEmail({
      subject: "您的 Apple 收据",
      fromAddress: "no_reply@email.apple.com",
      textBody: "订单号：MQ9X2K8L1P\niCloud+ 200GB (连续包月)\n开票日期：2026-12-18\n合计：¥21.00",
    });
    expect(apple.isBill).toBe(true);
    expect(apple.merchant).toBe("Apple");
    expect(apple.amount).toBe(21);
    expect(apple.currency).toBe("CNY");
    expect(apple.isSubscription).toBe(true);
    expect(apple.billingCycle).toBe("monthly");
    expect(apple.orderId).toBe("MQ9X2K8L1P");

    const aliyun = parseBillEmail({
      subject: "阿里云月度账单及电子发票通知",
      fromAddress: "noreply@aliyun.com",
      textBody: "发票号码：INV20261201\n账单金额：¥358.40\n开票日期：2026-12-01",
    });
    expect(aliyun.isBill).toBe(true);
    expect(aliyun.merchant).toBe("阿里云");
    expect(aliyun.amount).toBe(358.4);
    expect(aliyun.currency).toBe("CNY");
    expect(aliyun.category).toBe("invoice");

    const tencent = parseBillEmail({
      subject: "腾讯云扣款通知",
      fromAddress: "billing@tencent.com",
      textBody: "腾讯云产品续费成功，扣款金额：99.00元，交易日期：2026-12-05",
    });
    expect(tencent.isBill).toBe(true);
    expect(tencent.merchant).toBe("腾讯云");
    expect(tencent.amount).toBe(99);
    expect(tencent.currency).toBe("CNY");

    const aws = parseBillEmail({
      subject: "Amazon Web Services Billing Statement Available",
      fromAddress: "no-reply-aws@amazonaws.com",
      textBody: "Invoice #AWS-99210\nBilling date: 2026-12-03\nTotal Amount: $142.85 USD",
    });
    expect(aws.isBill).toBe(true);
    expect(aws.merchant).toBe("AWS");
    expect(aws.amount).toBe(142.85);
    expect(aws.currency).toBe("USD");

    const copilot = parseBillEmail({
      subject: "GitHub Copilot Subscription Receipt",
      fromAddress: "noreply@github.com",
      textBody: "GitHub, Inc.\nGitHub Copilot Individual Annual Plan\nTotal Paid: $100.00\nDate paid: 2026-12-10",
    });
    expect(copilot.isBill).toBe(true);
    expect(copilot.merchant).toBe("GitHub");
    expect(copilot.amount).toBe(100);
    expect(copilot.currency).toBe("USD");
    expect(copilot.isSubscription).toBe(true);
    expect(copilot.billingCycle).toBe("yearly");
  });

  it("does NOT false-positive on regular emails, OTP alerts, PR notifications, or budget discussions", () => {
    const cases = [
      {
        subject: "本周研发周报 - 2026年第52周",
        fromAddress: "colleague@company.com",
        textBody: "本周完成了 3 个需求，修复了 12 个 Bug，预计下周继续优化。",
      },
      {
        subject: "[maildock] PR #128 merged: Fix parser edge cases",
        fromName: "GitHub",
        fromAddress: "notifications@github.com",
        textBody: "Merged commit 1234abc into main. 20 files changed.",
      },
      {
        subject: "招商银行安全提醒：验证码 884512",
        fromName: "招商银行",
        fromAddress: "security@cmbchina.com",
        textBody: "您正在登录手机银行，本次验证码：884512，请勿泄露给他人。",
      },
      {
        subject: "明天下午3点项目预算讨论会议",
        fromAddress: "pm@company.com",
        textBody: "各位好，明天会议讨论明年 Q1 预算 50000 元，请准时参加。",
      },
      {
        subject: "双十二限时优惠 ¥99 起！免费试用会员",
        fromAddress: "promo@shop.example.com",
        textBody: "限时折扣立减 50 元，点击领取优惠券。",
      },
    ];

    for (const sample of cases) {
      const parsed = parseBillEmail(sample);
      expect(parsed.isBill).toBe(false);
      expect(parsed.amount).toBeNull();
    }
  });

  it("neutralizes CSV formula injection and builds valid JSON/CSV exports", () => {
    const bill = parseBillEmail({
      subject: "=HYPERLINK(\"http://evil.com\",\"Invoice\")",
      fromName: "+EvilVendor",
      fromAddress: "billing@example.com",
      textBody: "Invoice #INV-7788\nAmount paid: $15.00\nDate paid: 2026-12-20",
    });
    expect(bill.isBill).toBe(true);

    const csv = buildBillExportCsv(
      {
        id: "msg-1",
        subject: '=CMD("calc")',
        fromAddress: "billing@example.com",
      },
      bill
    );
    expect(csv).toContain("'=CMD");
    expect(csv).toContain("'+EvilVendor");

    // Leading spaces, tabs, and newlines before formula characters must also be escaped
    const sneakyCases = [
      { subj: '  =CMD("calc")', merch: "  +1+1", expectedSubj: "'  =CMD", expectedMerch: "'  +1+1" },
      { subj: "\n=HYPERLINK()", merch: "\t-SUM(A1)", expectedSubj: "'\n=HYPERLINK()", expectedMerch: "'\t-SUM(A1)" },
      { subj: " \t@SUM(1,2)", merch: "\r\n=1+1", expectedSubj: "' \t@SUM(1,2)", expectedMerch: "'\r\n=1+1" },
    ];
    for (const c of sneakyCases) {
      const sneakyCsv = buildBillExportCsv(
        { id: "msg-sneaky", subject: c.subj, fromAddress: "a@b.com" },
        { ...bill, merchant: c.merch, vendor: c.merch }
      );
      expect(sneakyCsv).toContain(c.expectedSubj);
      expect(sneakyCsv).toContain(c.expectedMerch);
    }

    const json = buildBillExportPayload(
      { id: "msg-1", subject: "Test", fromAddress: "billing@example.com" },
      bill
    );
    expect(json.source).toBe("maildock");
    expect(json.amount).toBe(15);
    expect(json.currency).toBe("USD");

    // Verify base BillMetadata from v2-types hydrates cleanly
    const hydrated = hydrateBillMetadata({
      isBill: true,
      category: "subscription",
      vendor: "OpenAI",
      amount: 20,
      currency: "USD",
      formattedAmount: "$20.00",
      invoiceNumber: null,
      dueDateMs: null,
      billingDateMs: Date.UTC(2026, 11, 25),
      orderId: null,
      confidence: 0.9,
      extractedAt: Date.now(),
    });
    expect(hydrated?.merchant).toBe("OpenAI");
    expect(hydrated?.billingDate).toBe("2026-12-25");
    expect(hydrated?.isSubscription).toBe(true);
  });

  it("enforces strict SSRF whitelist on MAILDOCK_FINANCE_TRACKER_URL", () => {
    expect(resolveFinanceTrackerUrl(undefined)).toEqual({
      configured: false,
      reason: "unset",
    });
    expect(resolveFinanceTrackerUrl("   ")).toEqual({
      configured: false,
      reason: "unset",
    });

    // Allowed targets
    const localRes = resolveFinanceTrackerUrl("http://127.0.0.1:4100/api/bills/import");
    expect(localRes.configured).toBe(true);

    const httpsRes = resolveFinanceTrackerUrl("https://finance.example.com/api/import");
    expect(httpsRes.configured).toBe(true);

    // Blocked targets (SSRF / insecure HTTP / userinfo / private IPs / metadata)
    const blockedUrls = [
      "http://evil.example.com/steal",
      "http://169.254.169.254/latest/meta-data",
      "http://10.0.0.5:8080/api",
      "http://192.168.1.10/api",
      "http://localhost:3100/api",
      "https://169.254.169.254/latest",
      "https://10.0.0.1/api",
      "https://172.16.0.1/api",
      "https://192.168.1.1/api",
      "https://metadata.google.internal/computeMetadata",
      "https://localhost/api",
      "https://user:pass@finance.example.com/api",
      "http://127.0.0.1:3100@evil.com/api",
      "ftp://127.0.0.1:21/file",
      "javascript:alert(1)",
    ];

    for (const bad of blockedUrls) {
      const res = resolveFinanceTrackerUrl(bad);
      expect(res.configured).toBe(false);
    }
  });

  it("handles 60KB alternating whitespace/newline ReDoS payloads in < 50ms", () => {
    const alternatingWs = " \n".repeat(30_000); // 60KB alternating space + newline
    const inputs = [
      {
        subject: "Invoice Statement",
        fromAddress: "billing@example.com",
        textBody: `Amount Due${alternatingWs}Total${alternatingWs}Date${alternatingWs}`,
      },
      {
        subject: "Receipt",
        fromAddress: "billing@example.com",
        textBody: `${"Total \n \t Date \n \t ".repeat(3500)}Amount Paid: $19.99`,
      },
      {
        subject: "HTML Statement",
        fromAddress: "cc@cmbchina.com",
        rawHtmlBody: `${"<style>body{color:red}".repeat(2000)}<div>本期应还金额：RMB 120.00</div>`,
      },
    ];

    for (const payload of inputs) {
      const start = performance.now();
      parseBillEmail(payload);
      const elapsedMs = performance.now() - start;
      expect(elapsedMs).toBeLessThan(50);
    }
  });

  it("handles unclosed <style> and <script> tags cleanly without losing body or bypassing strip", () => {
    // Unclosed <style> before real bill table must preserve the rest of the body
    const unclosedStyleBill = parseBillEmail({
      subject: "招商银行信用卡电子账单",
      fromAddress: "cc@cmbchina.com",
      rawHtmlBody: `<style>body{font-size:12px} <div>本期应还金额：RMB 1,280.00</div><div>账单日：2026-12-25</div>`,
    });
    expect(unclosedStyleBill.isBill).toBe(true);
    expect(unclosedStyleBill.amount).toBe(1280);
    expect(unclosedStyleBill.currency).toBe("CNY");

    // Unclosed <script> with fake bill payload and no trailing HTML must not bypass stripping
    const unclosedScriptBypass = parseBillEmail({
      subject: "Payment notification",
      fromAddress: "billing@example.com",
      rawHtmlBody: `<script>const msg = "Invoice #999 Amount paid: $999.00";`,
    });
    expect(unclosedScriptBypass.isBill).toBe(false);
    expect(unclosedScriptBypass.amount).toBeNull();

    // Unclosed <script> containing `<` comparison before real HTML tag recovers cleanly
    const unclosedScriptRecover = parseBillEmail({
      subject: "Invoice from Vercel",
      fromAddress: "billing@vercel.com",
      rawHtmlBody: `<script>if (1 < 2) { fake(); } <p>Invoice #V-2026</p><p>Amount paid: $20.00</p>`,
    });
    expect(unclosedScriptRecover.isBill).toBe(true);
    expect(unclosedScriptRecover.amount).toBe(20);
  });
});
