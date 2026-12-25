import type { BillCategory, BillMetadata } from "@/lib/v2-types";

export type BillingCycle = "monthly" | "yearly" | "quarterly" | "weekly" | "one_time" | null;

export interface ParsedBillMetadata extends BillMetadata {
  merchant: string | null;
  billingDate: string | null;
  isSubscription: boolean;
  billingCycle: BillingCycle;
}

export interface BillParseInput {
  subject: string;
  fromName?: string | null;
  fromAddress?: string | null;
  textBody?: string | null;
  rawHtmlBody?: string | null;
  dateMs?: number;
}

export interface BillExportPayload {
  source: "maildock";
  messageId: string;
  subject: string;
  from: string;
  merchant: string | null;
  vendor: string | null;
  amount: number | null;
  currency: string | null;
  formattedAmount: string | null;
  billingDate: string | null;
  billingDateMs: number | null;
  dueDateMs: number | null;
  category: BillCategory;
  isSubscription: boolean;
  billingCycle: BillingCycle;
  invoiceNumber: string | null;
  orderId: string | null;
  confidence: number;
  exportedAt: string;
}

interface KnownMerchantRule {
  merchant: string;
  domainPatterns: RegExp[];
  textPatterns: RegExp[];
  defaultCurrency: string;
  defaultCategory?: BillCategory;
  subscriptionHint?: boolean;
}

const KNOWN_MERCHANTS: KnownMerchantRule[] = [
  {
    merchant: "招商银行信用卡",
    domainPatterns: [/(?:^|\.)cmbchina\.com$/i],
    textPatterns: [/招商银行信用卡|招行信用卡|掌上生活|China\s+Merchants\s+Bank/i, /招商银行/],
    defaultCurrency: "CNY",
    defaultCategory: "statement",
  },
  {
    merchant: "工商银行",
    domainPatterns: [/(?:^|\.)icbc\.com\.cn$/i],
    textPatterns: [/中国工商银行|工商银行|工行信用卡/],
    defaultCurrency: "CNY",
    defaultCategory: "statement",
  },
  {
    merchant: "建设银行",
    domainPatterns: [/(?:^|\.)ccb\.com$/i],
    textPatterns: [/中国建设银行|建设银行|龙卡信用卡/],
    defaultCurrency: "CNY",
    defaultCategory: "statement",
  },
  {
    merchant: "交通银行",
    domainPatterns: [/(?:^|\.)bankcomm\.com$/i],
    textPatterns: [/交通银行|买单吧/],
    defaultCurrency: "CNY",
    defaultCategory: "statement",
  },
  {
    merchant: "中信银行",
    domainPatterns: [/(?:^|\.)citicbank\.com$/i],
    textPatterns: [/中信银行信用卡|中信银行/],
    defaultCurrency: "CNY",
    defaultCategory: "statement",
  },
  {
    merchant: "OpenAI",
    domainPatterns: [/(?:^|\.)openai\.com$/i],
    textPatterns: [/\bOpenAI\b/i, /\bChatGPT\s+(?:Plus|Pro|Team|Enterprise)?\b/i],
    defaultCurrency: "USD",
    defaultCategory: "subscription",
    subscriptionHint: true,
  },
  {
    merchant: "GitHub",
    domainPatterns: [/(?:^|\.)github\.com$/i],
    textPatterns: [/\bGitHub\s+Copilot\b/i, /\bGitHub,?\s*Inc\.?/i],
    defaultCurrency: "USD",
    defaultCategory: "subscription",
    subscriptionHint: true,
  },
  {
    merchant: "Apple",
    domainPatterns: [/(?:^|\.)apple\.com$/i, /(?:^|\.)icloud\.com$/i],
    textPatterns: [/\bApp\s+Store\b/i, /\biCloud\+?\b/i, /\bApple\s+(?:One|Music|TV\+|Services)\b/i, /Apple\s*收据/i],
    defaultCurrency: "CNY",
    defaultCategory: "receipt",
  },
  {
    merchant: "阿里云",
    domainPatterns: [/(?:^|\.)aliyun\.com$/i, /(?:^|\.)alibabacloud\.com$/i],
    textPatterns: [/阿里云|Alibaba\s+Cloud/i],
    defaultCurrency: "CNY",
    defaultCategory: "invoice",
  },
  {
    merchant: "腾讯云",
    domainPatterns: [/(?:^|\.)tencent\.com$/i, /(?:^|\.)qcloud\.com$/i],
    textPatterns: [/腾讯云|Tencent\s+Cloud/i],
    defaultCurrency: "CNY",
    defaultCategory: "invoice",
  },
  {
    merchant: "AWS",
    domainPatterns: [/(?:^|\.)amazonaws\.com$/i, /(?:^|\.)amazon\.com$/i],
    textPatterns: [/Amazon\s+Web\s+Services/i, /\bAWS\s+(?:Billing|Invoice|Account)\b/i],
    defaultCurrency: "USD",
    defaultCategory: "invoice",
  },
  {
    merchant: "Anthropic",
    domainPatterns: [/(?:^|\.)anthropic\.com$/i],
    textPatterns: [/\bAnthropic\b/i, /\bClaude\s+(?:Pro|Max|Team)\b/i],
    defaultCurrency: "USD",
    defaultCategory: "subscription",
    subscriptionHint: true,
  },
  {
    merchant: "Cursor",
    domainPatterns: [/(?:^|\.)cursor\.(?:sh|com)$/i],
    textPatterns: [/\bCursor\s+(?:Pro|Business|Subscription)\b/i],
    defaultCurrency: "USD",
    defaultCategory: "subscription",
    subscriptionHint: true,
  },
  {
    merchant: "Vercel",
    domainPatterns: [/(?:^|\.)vercel\.com$/i],
    textPatterns: [/\bVercel\b/i],
    defaultCurrency: "USD",
    defaultCategory: "invoice",
  },
  {
    merchant: "Cloudflare",
    domainPatterns: [/(?:^|\.)cloudflare\.com$/i],
    textPatterns: [/\bCloudflare\b/i],
    defaultCurrency: "USD",
    defaultCategory: "invoice",
  },
  {
    merchant: "Google Cloud",
    domainPatterns: [/(?:^|\.)google\.com$/i],
    textPatterns: [/\bGoogle\s+(?:Cloud|Workspace|One|Play)\b/i],
    defaultCurrency: "USD",
    defaultCategory: "invoice",
  },
  {
    merchant: "Microsoft",
    domainPatterns: [/(?:^|\.)microsoft\.com$/i],
    textPatterns: [/\bMicrosoft\s+(?:365|Azure)\b/i],
    defaultCurrency: "USD",
    defaultCategory: "subscription",
  },
  {
    merchant: "支付宝",
    domainPatterns: [/(?:^|\.)alipay\.com$/i],
    textPatterns: [/支付宝电子回单|支付宝账单|支付宝交易/],
    defaultCurrency: "CNY",
    defaultCategory: "receipt",
  },
  {
    merchant: "微信支付",
    domainPatterns: [/(?:^|\.)tenpay\.com$/i],
    textPatterns: [/微信支付电子凭证|微信支付账单/],
    defaultCurrency: "CNY",
    defaultCategory: "receipt",
  },
];

const STATEMENT_KEYWORDS_RE =
  /电子账单|信用卡账单|本期账单|对账单|本期应还(?:金额|款额)?|应还(?:金额|款额)|账单日|最后还款日|到期还款日|credit\s+card\s+statement|billing\s+statement|statement\s+balance|amount\s+due|balance\s+due/i;

const INVOICE_RECEIPT_KEYWORDS_RE =
  /电子发票|普通发票|专用发票|发票号码|价税合计|开票日期|收据|付款成功|扣款成功|自动扣款|扣款通知|支付成功|实付金额|账单金额|续费成功|tax\s+invoice|invoice\s*(?:#|no|number|date)?|receipt\s*(?:#|no|number)?|payment\s+(?:receipt|confirmation|succeeded|received)|amount\s+paid|total\s+paid|total\s+charged|date\s+paid/i;

const SUBSCRIPTION_KEYWORDS_RE =
  /自动续费|连续包月|续费通知|续费成功|包月|包年|订阅周期|会员续费|subscription\s*(?:renewal|receipt|invoice|plan|payment)|renewed\s+your\s+subscription|recurring\s+(?:payment|charge)|billing\s+cycle|monthly\s+plan|annual\s+plan|chatgpt\s+(?:plus|pro|team)|github\s+copilot|icloud\+|apple\s+one/i;

const UTILITY_KEYWORDS_RE =
  /电费账单|水费账单|燃气费|宽带账单|话费账单|电信账单|electricity\s+bill|water\s+bill|utility\s+bill|gas\s+bill|mobile\s+bill/i;

const NEGATIVE_OTP_RE =
  /验证码|动态密码|安全提醒|登录提醒|异常登录|verification\s+code|security\s+code|one-time\s+(?:code|password)|two-factor|login\s+alert/i;

const NEGATIVE_WORK_OR_DEV_RE =
  /pull\s+request|merged\s+into|commit\s+[0-9a-f]{7}|ci\s+passed|周报|会议纪要|邀请您参加会议|日程邀请/i;

const NEGATIVE_PROMO_RE =
  /限时优惠|限时折扣|立即抢购|优惠券|满减|免费试用|预算讨论|报价单|quotation|promo\s+code|flash\s+sale/i;

const MAX_RAW_HTML_CHARS = 128 * 1024;
const MAX_PARSE_TEXT_CHARS = 32 * 1024;

const SKIP_AMOUNT_LABEL_RE =
  /(?:信用额度|可用额度|预借现金额度|取现额度|最低还款(?:额|金额)?|上期账单(?:金额)?|上期余额|积分余额|credit\s+limit|available\s+credit|cash\s+advance\s+limit|minimum\s+payment|previous\s+balance)[:：\s]{0,6}$/i;

const TIER1_AMOUNT_LABELS =
  "(?:本期应还(?:金额|款额)|应还(?:金额|款额)|账单(?:总)?金额|实付(?:金额)?|实收(?:金额)?|应付(?:金额)?|扣款(?:金额)?|续费(?:金额)?|消费(?:总)?金额|合计(?:金额)?|价税合计|总(?:金额|计)|Amount\\s+Due|Total\\s+Due|Amount\\s+Paid|Total\\s+Paid|Total\\s+Charged|Grand\\s+Total|Total\\s+Amount|New\\s+Balance|Statement\\s+Balance|Current\\s+Balance|Balance\\s+Due|Total)";

const CURRENCY_PREFIX_PATTERN =
  "(?<prefix>RMB|CNY|USD|EUR|GBP|HKD|JPY|CAD|AUD|SGD|TWD|US\\$|HK\\$|CA\\$|A\\$|S\\$|NT\\$|¥|￥|\\$|€|£)";

const NUMBER_PATTERN = "(?<num>(?:\\d{1,3}(?:,\\d{3})+|\\d{1,12})(?:\\.\\d{1,2})?)";

const CURRENCY_SUFFIX_PATTERN = "(?<suffix>元|RMB|CNY|USD|EUR|GBP|HKD|JPY)";

const TIER1_PREFIXED_RE = new RegExp(
  `${TIER1_AMOUNT_LABELS}[:：\\s]{0,6}(?:${CURRENCY_PREFIX_PATTERN}[ \\t\\n]{0,3})?${NUMBER_PATTERN}(?:[ \\t\\n]{0,3}${CURRENCY_SUFFIX_PATTERN})?`,
  "gi"
);

const TIER2_CURRENCY_PREFIXED_RE = new RegExp(
  `${CURRENCY_PREFIX_PATTERN}[ \\t\\n]{0,3}${NUMBER_PATTERN}(?:[ \\t\\n]{0,3}${CURRENCY_SUFFIX_PATTERN})?`,
  "gi"
);

const TIER2_YUAN_SUFFIXED_RE = new RegExp(
  `(?<num>(?:\\d{1,3}(?:,\\d{3})+|\\d{1,12})(?:\\.\\d{1,2})?)[ \\t]{0,3}(?<suffix>元|RMB|CNY|USD|EUR|GBP)\\b`,
  "gi"
);

function stripTagBlock(html: string, tagName: "style" | "script"): string {
  const lower = html.toLowerCase();
  const openNeedle = `<${tagName}`;
  const closeNeedle = `</${tagName}`;
  let out = "";
  let cursor = 0;

  while (cursor < html.length) {
    const start = lower.indexOf(openNeedle, cursor);
    if (start === -1) {
      out += html.slice(cursor);
      break;
    }

    const charAfterName = lower[start + openNeedle.length];
    if (
      charAfterName !== undefined &&
      charAfterName !== ">" &&
      charAfterName !== " " &&
      charAfterName !== "\t" &&
      charAfterName !== "\n" &&
      charAfterName !== "\r" &&
      charAfterName !== "/"
    ) {
      out += html.slice(cursor, start + openNeedle.length);
      cursor = start + openNeedle.length;
      continue;
    }

    out += html.slice(cursor, start);
    const openEnd = html.indexOf(">", start + openNeedle.length);
    if (openEnd === -1) {
      break;
    }

    const closeStart = lower.indexOf(closeNeedle, openEnd + 1);
    if (closeStart !== -1) {
      const closeEnd = html.indexOf(">", closeStart + closeNeedle.length);
      if (closeEnd !== -1) {
        out += " ";
        cursor = closeEnd + 1;
        continue;
      }
      break;
    }

    // Unclosed <style> / <script>: strip CSS/JS up to the next HTML tag start (or EOF)
    // so malformed emails neither lose the remaining body nor leak raw script/style content.
    const rest = html.slice(openEnd + 1);
    const nextTagMatch = /<\/?[a-zA-Z][a-zA-Z0-9:-]*[\s>/]/.exec(rest);
    if (nextTagMatch) {
      out += " ";
      cursor = openEnd + 1 + nextTagMatch.index;
    } else {
      break;
    }
  }

  return out;
}

function htmlToPlainText(rawHtml: string): string {
  const bounded = rawHtml.slice(0, MAX_RAW_HTML_CHARS);
  const withoutStyle = stripTagBlock(bounded, "style");
  const withoutScript = stripTagBlock(withoutStyle, "script");
  return withoutScript
    .replace(/<\/(?:td|th|tr|div|p|li|h[1-6]|blockquote|section|article)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/<[^>]*$/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&yen;|&#165;|&#xa5;/gi, "¥")
    .replace(/&#36;/gi, "$")
    .replace(/&euro;|&#8364;/gi, "€")
    .replace(/&pound;|&#163;/gi, "£");
}

function normalizeText(text: string): string {
  return text
    .slice(0, MAX_PARSE_TEXT_CHARS)
    .replace(/\u3000/g, " ")
    .replace(/[￥]/g, "¥")
    .replace(/[：]/g, ":")
    .replace(/[，]/g, ",")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim()
    .slice(0, MAX_PARSE_TEXT_CHARS);
}

function normalizeCurrencyCode(rawToken?: string | null, fallback?: string): string | null {
  if (!rawToken) return fallback ?? null;
  const token = rawToken.trim().toUpperCase();
  if (!token) return fallback ?? null;
  if (token === "¥" || token === "￥" || token === "RMB" || token === "CNY" || token === "元") {
    return "CNY";
  }
  if (token === "$" || token === "US$" || token === "USD") {
    return "USD";
  }
  if (token === "€" || token === "EUR") {
    return "EUR";
  }
  if (token === "£" || token === "GBP") {
    return "GBP";
  }
  if (token === "HK$" || token === "HKD") {
    return "HKD";
  }
  if (token === "CA$" || token === "CAD") {
    return "CAD";
  }
  if (token === "A$" || token === "AUD") {
    return "AUD";
  }
  if (token === "S$" || token === "SGD") {
    return "SGD";
  }
  if (token === "NT$" || token === "TWD") {
    return "TWD";
  }
  if (token === "JPY") {
    return "JPY";
  }
  return fallback ?? null;
}

export function formatBillAmount(amount: number | null, currency: string | null): string | null {
  if (amount === null || !Number.isFinite(amount)) return null;
  const code = (currency || "CNY").toUpperCase();
  const formattedNum = amount.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  switch (code) {
    case "CNY":
      return `¥${formattedNum}`;
    case "USD":
      return `$${formattedNum}`;
    case "EUR":
      return `€${formattedNum}`;
    case "GBP":
      return `£${formattedNum}`;
    case "HKD":
      return `HK$${formattedNum}`;
    case "JPY":
      return `JPY ${Math.round(amount).toLocaleString("en-US")}`;
    default:
      return `${code} ${formattedNum}`;
  }
}

function parseNumericAmount(rawNum: string): number | null {
  const cleaned = rawNum.replace(/,/g, "").trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return null;
  const val = Number(cleaned);
  if (!Number.isFinite(val) || val <= 0 || val >= 100_000_000) return null;
  return Math.round(val * 100) / 100;
}

function extractPrimaryAmount(
  text: string,
  defaultCurrency: string | null
): { amount: number | null; currency: string | null; tier: 1 | 2 | 0 } {
  // Tier 1: Explicit labeled total / due / paid amounts
  TIER1_PREFIXED_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TIER1_PREFIXED_RE.exec(text)) !== null) {
    const contextBefore = text.slice(Math.max(0, match.index - 40), match.index + 20);
    if (SKIP_AMOUNT_LABEL_RE.test(contextBefore)) continue;

    const groups = match.groups ?? {};
    const numStr = groups.num ?? "";
    const prefix = groups.prefix ?? "";
    const suffix = groups.suffix ?? "";
    // Require at least a currency cue OR decimal/labeled match, and skip bare 4-digit years like "2026"
    if (!prefix && !suffix && /^\d{4}$/.test(numStr) && Number(numStr) >= 1900 && Number(numStr) <= 2100) {
      continue;
    }
    const amount = parseNumericAmount(numStr);
    if (amount === null) continue;
    const currency =
      normalizeCurrencyCode(prefix) ?? normalizeCurrencyCode(suffix) ?? defaultCurrency;
    return { amount, currency, tier: 1 };
  }

  // Tier 2: Currency-prefixed amounts (excluding credit limits / minimum payments)
  TIER2_CURRENCY_PREFIXED_RE.lastIndex = 0;
  while ((match = TIER2_CURRENCY_PREFIXED_RE.exec(text)) !== null) {
    const contextBefore = text.slice(Math.max(0, match.index - 40), match.index);
    if (SKIP_AMOUNT_LABEL_RE.test(contextBefore)) continue;

    const groups = match.groups ?? {};
    const amount = parseNumericAmount(groups.num ?? "");
    if (amount === null) continue;
    const currency =
      normalizeCurrencyCode(groups.prefix) ?? normalizeCurrencyCode(groups.suffix) ?? defaultCurrency;
    return { amount, currency, tier: 2 };
  }

  // Tier 2 fallback: Suffixed amounts (e.g. 128.00元)
  TIER2_YUAN_SUFFIXED_RE.lastIndex = 0;
  while ((match = TIER2_YUAN_SUFFIXED_RE.exec(text)) !== null) {
    const contextBefore = text.slice(Math.max(0, match.index - 40), match.index);
    if (SKIP_AMOUNT_LABEL_RE.test(contextBefore)) continue;

    const groups = match.groups ?? {};
    const amount = parseNumericAmount(groups.num ?? "");
    if (amount === null) continue;
    const currency = normalizeCurrencyCode(groups.suffix) ?? defaultCurrency;
    return { amount, currency, tier: 2 };
  }

  return { amount: null, currency: null, tier: 0 };
}

const MONTH_NAME_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function parseDateFragmentToUtcMs(fragment: string): number | null {
  const clean = fragment.trim();
  // YYYY-MM-DD, YYYY/MM/DD, YYYY年MM月DD日
  let m = /\b(20\d{2})[-/年](\d{1,2})[-/月](\d{1,2})日?/.exec(clean);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return Date.UTC(year, month - 1, day);
    }
  }
  // Month DD, YYYY (e.g. December 25, 2026)
  m = /\b([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(20\d{2})\b/.exec(clean);
  if (m) {
    const month = MONTH_NAME_MAP[m[1]!.toLowerCase()];
    const day = Number(m[2]);
    const year = Number(m[3]);
    if (month && day >= 1 && day <= 31) {
      return Date.UTC(year, month - 1, day);
    }
  }
  // DD Month YYYY (e.g. 25 December 2026)
  m = /\b(\d{1,2})\s+([A-Za-z]{3,9})\s+(20\d{2})\b/.exec(clean);
  if (m) {
    const day = Number(m[1]);
    const month = MONTH_NAME_MAP[m[2]!.toLowerCase()];
    const year = Number(m[3]);
    if (month && day >= 1 && day <= 31) {
      return Date.UTC(year, month - 1, day);
    }
  }
  return null;
}

function formatUtcDateIso(ms: number | null): string | null {
  if (ms === null || !Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10);
}

function extractLabeledDateMs(text: string, labelPattern: string): number | null {
  const re = new RegExp(
    `(?:${labelPattern})[:：\\s]{0,6}([^\\n]{3,36})`,
    "i"
  );
  const match = re.exec(text);
  if (!match || !match[1]) return null;
  return parseDateFragmentToUtcMs(match[1]);
}

function detectMerchant(input: BillParseInput, combinedText: string): KnownMerchantRule | null {
  const fromAddr = (input.fromAddress ?? "").trim().toLowerCase();
  const domain = fromAddr.includes("@") ? fromAddr.split("@")[1] ?? "" : "";

  for (const rule of KNOWN_MERCHANTS) {
    if (domain && rule.domainPatterns.some((re) => re.test(domain))) {
      return rule;
    }
  }
  for (const rule of KNOWN_MERCHANTS) {
    if (rule.textPatterns.some((re) => re.test(combinedText))) {
      return rule;
    }
  }
  return null;
}

function extractFallbackMerchant(input: BillParseInput): string | null {
  const rawName = (input.fromName ?? "")
    .replace(/["'<>]/g, "")
    .replace(/\b(?:no[-_]?reply|noreply|billing|receipts?|invoices?|notifications?|support)\b/gi, "")
    .trim();
  if (rawName.length >= 2 && rawName.length <= 48) {
    return rawName;
  }
  const addr = (input.fromAddress ?? "").trim().toLowerCase();
  const atIdx = addr.indexOf("@");
  if (atIdx >= 0) {
    const domain = addr.slice(atIdx + 1);
    const mainPart = domain.split(".").slice(-2, -1)[0];
    if (mainPart && mainPart.length >= 2) {
      return mainPart.charAt(0).toUpperCase() + mainPart.slice(1);
    }
  }
  return null;
}

function detectBillingCycle(text: string): BillingCycle {
  if (/每年|按年|年付|年费|包年|连续包年|\bannual(?:ly)?\b|\byearly\b|\/\s*(?:year|yr)\b|\bper\s+year\b/i.test(text)) {
    return "yearly";
  }
  if (/每季度|按季|季付|\bquarterly\b|\/\s*quarter\b|\bper\s+quarter\b/i.test(text)) {
    return "quarterly";
  }
  if (/每周|按周|周付|\bweekly\b|\/\s*week\b|\bper\s+week\b/i.test(text)) {
    return "weekly";
  }
  if (/每月|按月|月付|连续包月|包月|\bmonthly\b|\/\s*(?:month|mo)\b|\bper\s+month\b/i.test(text)) {
    return "monthly";
  }
  return "one_time";
}

function extractIdentifier(text: string, pattern: RegExp): string | null {
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
  const re = new RegExp(pattern.source, flags);
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const candidate = (m[1] ?? m[2] ?? "").trim().replace(/[.,;)]+$/, "");
    if (candidate.length >= 3 && candidate.length <= 64 && /\d/.test(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function parseBillEmail(input: BillParseInput): ParsedBillMetadata {
  const now = Date.now();
  const bodyPlain = input.textBody?.trim()
    ? input.textBody
    : input.rawHtmlBody
      ? htmlToPlainText(input.rawHtmlBody)
      : "";

  const subjectNorm = normalizeText(input.subject || "");
  const bodyNorm = normalizeText(bodyPlain);
  const fromNorm = normalizeText(`${input.fromName ?? ""} ${input.fromAddress ?? ""}`);
  const combined = `${subjectNorm}\n${fromNorm}\n${bodyNorm}`;

  const matchedMerchant = detectMerchant(input, combined);
  const hasStatement = STATEMENT_KEYWORDS_RE.test(combined);
  const hasInvoiceOrReceipt = INVOICE_RECEIPT_KEYWORDS_RE.test(combined);
  const hasSubKeyword = SUBSCRIPTION_KEYWORDS_RE.test(combined);
  const hasUtilityKeyword = UTILITY_KEYWORDS_RE.test(combined);
  const hasAnyBillProof = hasStatement || hasInvoiceOrReceipt || hasSubKeyword || hasUtilityKeyword;

  const hasOtpNegative = NEGATIVE_OTP_RE.test(combined);
  const hasWorkDevNegative = NEGATIVE_WORK_OR_DEV_RE.test(combined);
  const hasPromoNegative = NEGATIVE_PROMO_RE.test(combined);

  const amountInfo = extractPrimaryAmount(
    `${subjectNorm}\n${bodyNorm}`,
    matchedMerchant?.defaultCurrency ?? null
  );

  // Compute confidence deterministically
  let score = 0;
  if (hasAnyBillProof) {
    if (STATEMENT_KEYWORDS_RE.test(subjectNorm) || INVOICE_RECEIPT_KEYWORDS_RE.test(subjectNorm) || SUBSCRIPTION_KEYWORDS_RE.test(subjectNorm)) {
      score += 0.35;
    } else {
      score += 0.25;
    }

    if (matchedMerchant) {
      score += 0.25;
    }
    if (amountInfo.tier === 1) {
      score += 0.3;
    } else if (amountInfo.tier === 2) {
      score += 0.22;
    }
  }

  const invoiceNumber =
    extractIdentifier(
      combined,
      /(?:发票号码|(?:Invoice|Receipt)\s*(?:#|No\.?|Number|ID)|(?:Invoice|Receipt)[:：#])[:：\s#]{0,6}([A-Za-z0-9][A-Za-z0-9_-]{2,40})/i
    ) ??
    (hasAnyBillProof
      ? extractIdentifier(subjectNorm, /\(\s*#([A-Za-z0-9][A-Za-z0-9_-]{3,32})\s*\)/i)
      : null);
  const orderId = extractIdentifier(
    combined,
    /(?:订单号|订单编号|Order\s*(?:#|ID|No\.?|Number))[:：\s#]{0,6}([A-Za-z0-9][A-Za-z0-9_-]{3,40})/i
  );

  if (hasAnyBillProof && (invoiceNumber || orderId)) {
    score += 0.1;
  }

  if (!hasInvoiceOrReceipt && !hasStatement) {
    if (hasOtpNegative) score -= 0.6;
    if (hasWorkDevNegative) score -= 0.5;
    if (hasPromoNegative) score -= 0.4;
  } else if (hasOtpNegative && !amountInfo.amount) {
    score -= 0.5;
  }

  const confidence = Math.max(0, Math.min(1, Math.round(score * 100) / 100));
  const isBill = Boolean(
    hasAnyBillProof &&
      confidence >= 0.55 &&
      amountInfo.amount !== null &&
      amountInfo.amount > 0
  );

  if (!isBill) {
    return {
      isBill: false,
      category: "other",
      vendor: null,
      merchant: null,
      amount: null,
      currency: null,
      formattedAmount: null,
      invoiceNumber: null,
      dueDateMs: null,
      billingDateMs: null,
      billingDate: null,
      orderId: null,
      isSubscription: false,
      billingCycle: null,
      confidence,
      extractedAt: now,
    };
  }

  const merchant = matchedMerchant?.merchant ?? extractFallbackMerchant(input);
  const billingCycle = detectBillingCycle(combined);

  const isCreditCardStatement =
    matchedMerchant?.defaultCategory === "statement" ||
    (hasStatement && /信用卡|账单日|本期应还|credit\s+card\s+statement/i.test(combined));

  const isSubscription = Boolean(
    !isCreditCardStatement &&
      (hasSubKeyword ||
        billingCycle === "monthly" ||
        billingCycle === "yearly" ||
        billingCycle === "quarterly" ||
        billingCycle === "weekly" ||
        matchedMerchant?.subscriptionHint)
  );

  let category: BillCategory = "other";
  if (isCreditCardStatement) {
    category = "statement";
  } else if (isSubscription) {
    category = "subscription";
  } else if (hasUtilityKeyword) {
    category = "utility";
  } else if (/发票|invoice/i.test(combined)) {
    category = "invoice";
  } else if (/收据|付款成功|扣款|receipt|payment\s+(?:paid|confirmation|received|succeeded)/i.test(combined)) {
    category = "receipt";
  } else if (/订单|order/i.test(combined)) {
    category = "order";
  } else if (matchedMerchant?.defaultCategory) {
    category = matchedMerchant.defaultCategory;
  }

  const dueDateMs = extractLabeledDateMs(
    combined,
    "最后还款日|到期还款日|还款日|Payment\\s+Due(?:\\s+Date)?|Due\\s+Date"
  );
  const explicitBillingDateMs = extractLabeledDateMs(
    combined,
    "账单日|账单日期|开票日期|扣款日期|交易日期|支付日期|消费日期|Date\\s+paid|Invoice\\s+date|Billing\\s+date|Statement\\s+date|Date\\s+of\\s+issue|Date"
  );
  const fallbackDateMs =
    typeof input.dateMs === "number" && Number.isFinite(input.dateMs) && input.dateMs > 0
      ? Date.UTC(
          new Date(input.dateMs).getUTCFullYear(),
          new Date(input.dateMs).getUTCMonth(),
          new Date(input.dateMs).getUTCDate()
        )
      : null;

  const billingDateMs = explicitBillingDateMs ?? fallbackDateMs;
  const billingDate = formatUtcDateIso(billingDateMs);
  const finalCurrency = amountInfo.currency ?? matchedMerchant?.defaultCurrency ?? "CNY";
  const formattedAmount = formatBillAmount(amountInfo.amount, finalCurrency);

  return {
    isBill: true,
    category,
    vendor: merchant,
    merchant,
    amount: amountInfo.amount,
    currency: finalCurrency,
    formattedAmount,
    invoiceNumber,
    dueDateMs,
    billingDateMs,
    billingDate,
    orderId,
    isSubscription,
    billingCycle: isSubscription ? (billingCycle === "one_time" ? "monthly" : billingCycle) : "one_time",
    confidence,
    extractedAt: now,
  };
}

/**
 * Hydrates any stored BillMetadata (including v2-types base shape) into ParsedBillMetadata.
 */
export function hydrateBillMetadata(raw: unknown): ParsedBillMetadata | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.isBill !== "boolean") return null;

  const vendor = typeof obj.vendor === "string" ? obj.vendor : null;
  const merchant = typeof obj.merchant === "string" ? obj.merchant : vendor;
  const billingDateMs = typeof obj.billingDateMs === "number" ? obj.billingDateMs : null;
  const billingDate =
    typeof obj.billingDate === "string" ? obj.billingDate : formatUtcDateIso(billingDateMs);
  const category = (typeof obj.category === "string" ? obj.category : "other") as BillCategory;
  const amount = typeof obj.amount === "number" && Number.isFinite(obj.amount) ? obj.amount : null;
  const currency = typeof obj.currency === "string" ? obj.currency : null;

  return {
    isBill: obj.isBill,
    category,
    vendor,
    merchant,
    amount,
    currency,
    formattedAmount:
      typeof obj.formattedAmount === "string"
        ? obj.formattedAmount
        : formatBillAmount(amount, currency),
    invoiceNumber: typeof obj.invoiceNumber === "string" ? obj.invoiceNumber : null,
    dueDateMs: typeof obj.dueDateMs === "number" ? obj.dueDateMs : null,
    billingDateMs,
    billingDate,
    orderId: typeof obj.orderId === "string" ? obj.orderId : null,
    isSubscription:
      typeof obj.isSubscription === "boolean" ? obj.isSubscription : category === "subscription",
    billingCycle:
      typeof obj.billingCycle === "string" ? (obj.billingCycle as BillingCycle) : null,
    confidence: typeof obj.confidence === "number" ? obj.confidence : 0,
    extractedAt: typeof obj.extractedAt === "number" ? obj.extractedAt : Date.now(),
  };
}

export function buildBillExportPayload(
  message: { id: string; subject: string; fromAddress: string },
  bill: ParsedBillMetadata
): BillExportPayload {
  return {
    source: "maildock",
    messageId: message.id,
    subject: message.subject,
    from: message.fromAddress,
    merchant: bill.merchant ?? bill.vendor,
    vendor: bill.vendor,
    amount: bill.amount,
    currency: bill.currency,
    formattedAmount: bill.formattedAmount,
    billingDate: bill.billingDate,
    billingDateMs: bill.billingDateMs,
    dueDateMs: bill.dueDateMs,
    category: bill.category,
    isSubscription: bill.isSubscription,
    billingCycle: bill.billingCycle,
    invoiceNumber: bill.invoiceNumber,
    orderId: bill.orderId,
    confidence: bill.confidence,
    exportedAt: new Date().toISOString(),
  };
}

function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "";
  let str = String(value);
  // Prevent CSV formula injection even when preceded by spaces, tabs, or newlines
  if (/^\s*[=+\-@]|^[\t\r\n]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildBillExportCsv(
  message: { id: string; subject: string; fromAddress: string },
  bill: ParsedBillMetadata
): string {
  const headers = [
    "merchant",
    "amount",
    "currency",
    "billingDate",
    "category",
    "isSubscription",
    "billingCycle",
    "invoiceNumber",
    "orderId",
    "confidence",
    "from",
    "subject",
    "messageId",
  ];

  const row = [
    bill.merchant ?? bill.vendor ?? "",
    bill.amount ?? "",
    bill.currency ?? "",
    bill.billingDate ?? "",
    bill.category,
    bill.isSubscription,
    bill.billingCycle ?? "",
    bill.invoiceNumber ?? "",
    bill.orderId ?? "",
    bill.confidence,
    message.fromAddress,
    message.subject,
    message.id,
  ];

  return `\uFEFF${headers.join(",")}\r\n${row.map(escapeCsvCell).join(",")}\r\n`;
}
