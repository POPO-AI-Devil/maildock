import fs from "node:fs";
import path from "node:path";
import type { DbContext } from "@/db";
import { accounts, attachments, contacts, messages } from "@/db/schema";
import { upsertMessageFts } from "@/db/search";
import { parseBillEmail } from "@/lib/mail/bill-parser";
import { parseIcsCalendar } from "@/lib/mail/ics-parser";
import { getStoragePaths } from "@/lib/security/config-isolation";

export const DEMO_ACCOUNTS_COUNT = 3;
export const DEMO_MESSAGES_COUNT = 16;

const DEMO_PLACEHOLDER_SECRET = "demo-readonly:v1:placeholder-no-credentials";

// Minimal valid 1-page PDF 1.4 document for sandboxed PDF preview demonstration
const DEMO_PDF_BYTES = Buffer.from(
  [
    "%PDF-1.4",
    "1 0 obj",
    "<< /Type /Catalog /Pages 2 0 R >>",
    "endobj",
    "2 0 obj",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "endobj",
    "3 0 obj",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    "endobj",
    "4 0 obj",
    "<< /Length 74 >>",
    "stream",
    "BT /F1 18 Tf 72 720 Td (Maildock Demo Sandbox - Architecture Brief PDF) Tj ET",
    "endstream",
    "endobj",
    "5 0 obj",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "endobj",
    "xref",
    "0 6",
    "0000000000 65535 f ",
    "0000000009 00000 n ",
    "0000000058 00000 n ",
    "0000000115 00000 n ",
    "0000000241 00000 n ",
    "0000000365 00000 n ",
    "trailer",
    "<< /Size 6 /Root 1 0 R >>",
    "startxref",
    "435",
    "%%EOF",
    "",
  ].join("\n"),
  "utf8"
);

// Valid 8x8 solid Apple-blue PNG image for sandboxed image preview demonstration
const DEMO_PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAADklEQVR4nGNgGLTAQAgAAQwAAf63xDAAAAAASUVORK5CYII=",
  "base64"
);

const DEMO_ICS_CONTENT = [
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "PRODID:-//Maildock Demo//Calendar Invite//EN",
  "METHOD:REQUEST",
  "BEGIN:VEVENT",
  "UID:demo-event-q1-arch-2026@example.com",
  "DTSTAMP:20261228T020000Z",
  "DTSTART:20270105T060000Z",
  "DTEND:20270105T070000Z",
  "SUMMARY:Q1 Architecture Review & Security Sync",
  "LOCATION:Room 4B / https://meet.example.com/q1-arch",
  "DESCRIPTION:Review Maildock v2.2 Liquid Glass islands, Undo Send, SSE notifications, and zero-trust sandbox isolation.",
  "ORGANIZER;CN=Alex Rivera:mailto:alex.rivera@example.com",
  "ATTENDEE;CN=Demo User;PARTSTAT=ACCEPTED:mailto:demo.user@gmail.com",
  "ATTENDEE;CN=Security Team;PARTSTAT=NEEDS-ACTION:mailto:sec@example.com",
  "STATUS:CONFIRMED",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");

interface DemoAttachmentSpec {
  id: string;
  filename: string;
  mimeType: string;
  content: Buffer;
  storageKey: string;
}

interface DemoMessageSpec {
  id: string;
  accountId: string;
  folderRole: string;
  remoteFolder: string;
  imapUid: null;
  messageId: string;
  inReplyTo?: string | null;
  referencesHeader?: string | null;
  threadId?: string | null;
  subject: string;
  fromName: string;
  fromAddress: string;
  to: Array<{ name: string; address: string }>;
  cc?: Array<{ name: string; address: string }>;
  snippet: string;
  textBody: string;
  rawHtmlBody?: string | null;
  isRead: boolean;
  isStarred: boolean;
  isArchived: boolean;
  listUnsubscribeUrl?: string | null;
  parseBill?: boolean;
  icsRaw?: string | null;
  attachments?: DemoAttachmentSpec[];
  offsetMinutesAgo: number;
}

export interface SeedDemoResult {
  seeded: boolean;
  accountsInserted: number;
  messagesInserted: number;
}

function writeDemoAttachmentFile(attachmentsDir: string, storageKey: string, bytes: Buffer): void {
  try {
    fs.mkdirSync(attachmentsDir, { recursive: true, mode: 0o700 });
    const safeKey = path.basename(storageKey);
    const fullPath = path.join(attachmentsDir, safeKey);
    if (!fs.existsSync(fullPath)) {
      fs.writeFileSync(fullPath, bytes, { mode: 0o600 });
    }
  } catch {
    // Non-fatal in read-only filesystems; metadata rows still render
  }
}

/**
 * Idempotently seeds 3 demo accounts and 16 bilingual messages (+ FTS5 index + demo attachments)
 * when running under MAILDOCK_DEMO=1 and the database has zero accounts.
 */
export function seedDemoDatabase(ctx: DbContext): SeedDemoResult {
  const existing = ctx.sqlite
    .prepare("SELECT COUNT(*) AS cnt FROM accounts")
    .get() as { cnt: number } | undefined;

  if ((existing?.cnt ?? 0) > 0) {
    return { seeded: false, accountsInserted: 0, messagesInserted: 0 };
  }

  const now = Date.now();
  const minute = 60_000;
  const { attachmentsDir } = getStoragePaths();

  const demoAccounts = [
    {
      id: "demo-acc-163",
      email: "demo@163.com",
      displayName: "网易工作箱 (Demo)",
      provider: "163",
      imapHost: "imap.163.com",
      imapPort: 993,
      imapSecurity: "tls",
      smtpHost: "smtp.163.com",
      smtpPort: 465,
      smtpSecurity: "tls",
      username: "demo@163.com",
      encryptedSecret: DEMO_PLACEHOLDER_SECRET,
      badgeColor: "emerald",
      enabled: true,
      syncStatus: "idle",
      lastSyncedAt: now - 5 * minute,
      lastError: null,
      syncWindowDays: 90,
      signatureHtml: "",
      signatureText: "Demo User | Maildock Sandbox\ndemo@163.com",
      authType: "password",
      oauthProvider: null,
      encryptedOauthTokens: null,
      createdAt: now - 30 * 86_400_000,
      updatedAt: now - 5 * minute,
    },
    {
      id: "demo-acc-gmail",
      email: "demo.user@gmail.com",
      displayName: "Gmail Dev (Demo)",
      provider: "gmail",
      imapHost: "imap.gmail.com",
      imapPort: 993,
      imapSecurity: "tls",
      smtpHost: "smtp.gmail.com",
      smtpPort: 465,
      smtpSecurity: "tls",
      username: "demo.user@gmail.com",
      encryptedSecret: DEMO_PLACEHOLDER_SECRET,
      badgeColor: "coral",
      enabled: true,
      syncStatus: "idle",
      lastSyncedAt: now - 4 * minute,
      lastError: null,
      syncWindowDays: 90,
      signatureHtml: "",
      signatureText: "Alex Demo | Engineering\ndemo.user@gmail.com",
      authType: "password",
      oauthProvider: null,
      encryptedOauthTokens: null,
      createdAt: now - 25 * 86_400_000,
      updatedAt: now - 4 * minute,
    },
    {
      id: "demo-acc-qq",
      email: "88886666@qq.com",
      displayName: "QQ 个人箱 (Demo)",
      provider: "qq",
      imapHost: "imap.qq.com",
      imapPort: 993,
      imapSecurity: "tls",
      smtpHost: "smtp.qq.com",
      smtpPort: 465,
      smtpSecurity: "tls",
      username: "88886666@qq.com",
      encryptedSecret: DEMO_PLACEHOLDER_SECRET,
      badgeColor: "sky",
      enabled: true,
      syncStatus: "idle",
      lastSyncedAt: now - 3 * minute,
      lastError: null,
      syncWindowDays: 90,
      signatureHtml: "",
      signatureText: "88886666@qq.com (Sandbox)",
      authType: "password",
      oauthProvider: null,
      encryptedOauthTokens: null,
      createdAt: now - 20 * 86_400_000,
      updatedAt: now - 3 * minute,
    },
  ];

  const demoMessages: DemoMessageSpec[] = [
    // 1. Welcome bilingual tour (Inbox, unread, starred)
    {
      id: "demo-msg-01",
      accountId: "demo-acc-163",
      folderRole: "inbox",
      remoteFolder: "INBOX",
      imapUid: null,
      messageId: "<demo-welcome@maildock.local>",
      threadId: "demo-thread-welcome",
      subject: "欢迎体验 Maildock v2.2 演示沙箱 · Multi-Account Workbench Tour",
      fromName: "Maildock 团队",
      fromAddress: "hello@maildock.example.com",
      to: [{ name: "Demo User", address: "demo@163.com" }],
      snippet:
        "欢迎来到只读演示沙箱！你可以畅玩柔光液态玻璃岛屿、结构化全文检索、账单识别、日程卡片、追踪像素拦截与 7 套 Apple 主题。",
      textBody: [
        "你好，欢迎体验 Maildock v2.2 演示沙箱模式！",
        "",
        "当前实例已自动灌入 3 个防撞色演示账号与 16 封中英混合示例邮件，你可以直接体验：",
        "1. 统一收件箱与防撞色账号徽章（163 翡翠绿 / Gmail 珊瑚红 / QQ 晴空蓝）；",
        "2. 顶部跨账号 FTS5 结构化全文搜索（试试搜索「招商银行」「OpenAI」「Architecture」或 `has:attachment`）；",
        "3. 会话串聚合（查看「Maildock v2.2 发布评审」3 封往来对话）；",
        "4. 账单智能识别（招行信用卡与 OpenAI 订阅收据）与 .ics 日历邀请卡片；",
        "5. 默认拦截外部图片追踪像素、安全沙箱 PDF/图片预览、以及 7 套 Apple WCAG 4.5:1 主题与四档玻璃材质。",
        "",
        "说明：沙箱模式禁止向外部邮件服务器发起真实连接，你可以安心点击浏览与交互。",
      ].join("\n"),
      rawHtmlBody: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; line-height: 1.65;">
          <h2 style="margin: 0 0 12px;">欢迎体验 Maildock v2.2 演示沙箱</h2>
          <p>当前为 <strong>只读模拟数据环境</strong>，包含 3 个演示账号与 16 封中英双语邮件：</p>
          <ul>
            <li><strong>中英结构化搜索</strong>：尝试在顶部搜索框输入 <code>招商银行</code>、<code>OpenAI</code> 或 <code>has:attachment</code></li>
            <li><strong>安全隔离</strong>：所有 HTML 正文在严格无脚本 CSP 沙箱中渲染，默认拦截追踪像素</li>
            <li><strong>效率体验</strong>：按 <kbd>j</kbd>/<kbd>k</kbd> 切换邮件，按 <kbd>,</kbd> 打开系统设置切换 7 套 Apple 主题与四档玻璃材质</li>
          </ul>
        </div>
      `,
      isRead: false,
      isStarred: true,
      isArchived: false,
      offsetMinutesAgo: 12,
    },

    // 2-4. 3-message conversation thread (Inbox)
    {
      id: "demo-msg-02",
      accountId: "demo-acc-163",
      folderRole: "inbox",
      remoteFolder: "INBOX",
      imapUid: null,
      messageId: "<demo-thread-1@example.com>",
      threadId: "demo-thread-v21-release",
      subject: "Maildock v2.2 发布评审与体验验收清单",
      fromName: "陈思远",
      fromAddress: "siyuan.chen@example.com",
      to: [{ name: "Demo User", address: "demo@163.com" }],
      cc: [
        { name: "林知夏", address: "zhixia.lin@example.com" },
        { name: "周明远", address: "mingyuan.zhou@example.com" },
      ],
      snippet: "大家好，请确认 v2.2 柔光岛屿、TipTap 撤回发信、SSE 通知中心与结构化搜索的验收项。",
      textBody:
        "大家好，\n\n本周我们计划发布 Maildock v2.2，核心聚焦 4 大模块升级：\n- 柔光液态玻璃岛屿 + 四档玻璃材质 + 7 套 Apple 主题\n- TipTap 富文本/Markdown 双模写信与 30/60/120s 撤回发信\n- 零 PII SSE 实时刷新、轻量 IMAP IDLE 唤醒与多渠道加密通知中心\n- 结构化搜索筹码、虚拟滚动 + 拖拽归类与 6 个海外邮局预设\n\n请设计与研发同学确认细节。",
      isRead: true,
      isStarred: false,
      isArchived: false,
      offsetMinutesAgo: 240,
    },
    {
      id: "demo-msg-03",
      accountId: "demo-acc-163",
      folderRole: "inbox",
      remoteFolder: "INBOX",
      imapUid: null,
      messageId: "<demo-thread-2@example.com>",
      inReplyTo: "<demo-thread-1@example.com>",
      referencesHeader: "<demo-thread-1@example.com>",
      threadId: "demo-thread-v21-release",
      subject: "Re: Maildock v2.2 发布评审与体验验收清单",
      fromName: "林知夏",
      fromAddress: "zhixia.lin@example.com",
      to: [{ name: "陈思远", address: "siyuan.chen@example.com" }],
      cc: [{ name: "Demo User", address: "demo@163.com" }],
      snippet: "视觉与 HIG 规范已走查完毕：7 套 Apple 主题在四档玻璃材质下全线 >= 4.5:1，移动端热区均 >= 44px。",
      textBody:
        "思远好，\n\n我已按 DESIGN.md 完成全部走查：\n1. Plan 1 柔光液态玻璃岛屿与高清晰阅读卡层次分明，四档材质（液态柔光/冰晶超透/柔雾微透/极简纯色）切换无闪烁；\n2. 7 套 Apple 浅深主题在实底与合成玻璃表面均通过 WCAG >= 4.5:1 对比度自动化校验；\n3. 移动端悬浮胶囊底栏与操作热区均满足 44x44px 触控标准。",
      isRead: true,
      isStarred: false,
      isArchived: false,
      offsetMinutesAgo: 150,
    },
    {
      id: "demo-msg-04",
      accountId: "demo-acc-163",
      folderRole: "inbox",
      remoteFolder: "INBOX",
      imapUid: null,
      messageId: "<demo-thread-3@example.com>",
      inReplyTo: "<demo-thread-2@example.com>",
      referencesHeader: "<demo-thread-1@example.com> <demo-thread-2@example.com>",
      threadId: "demo-thread-v21-release",
      subject: "Re: Maildock v2.2 发布评审与体验验收清单",
      fromName: "周明远",
      fromAddress: "mingyuan.zhou@example.com",
      to: [{ name: "Demo User", address: "demo@163.com" }],
      cc: [
        { name: "陈思远", address: "siyuan.chen@example.com" },
        { name: "林知夏", address: "zhixia.lin@example.com" },
      ],
      snippet: "单元测试与类型检查全部通过，IntersectionObserver 翻页与沙箱写保护已就绪，可以提测！",
      textBody:
        "各位好，\n\n前后端联调与单元测试均已就绪：\n- 真分页按 offset + limit 增量追加并按 id 去重；\n- MAILDOCK_DEMO=1 严格拦截发信、同步、测连与 OAuth 外链请求并返回 403；\n- 所有中英双语 i18n 键 100% 对齐。\n\n随时可以合并发布！",
      isRead: false,
      isStarred: true,
      isArchived: false,
      offsetMinutesAgo: 35,
    },

    // 5. Bill #1: CMB Credit Card Statement (Inbox, unread)
    {
      id: "demo-msg-05",
      accountId: "demo-acc-163",
      folderRole: "inbox",
      remoteFolder: "INBOX",
      imapUid: null,
      messageId: "<demo-cmb-bill-202612@cmbchina.com>",
      threadId: "demo-thread-cmb-bill",
      subject: "招商银行信用卡 2026年12月电子账单",
      fromName: "招商银行信用卡中心",
      fromAddress: "ccsvc@cmbchina.com",
      to: [{ name: "Demo User", address: "demo@163.com" }],
      snippet: "尊敬的持卡人，您 2026 年 12 月招商银行信用卡电子账单已生成，本期应还金额 ￥4,860.50。",
      textBody: [
        "尊敬的招商银行信用卡持卡人：",
        "",
        "您好！您的 2026 年 12 月信用卡电子账单已出炉：",
        "账单周期：2026-11-16 至 2026-12-15",
        "账单日：2026-12-15",
        "最后还款日：2027-01-03",
        "本期应还金额：￥4,860.50",
        "最低还款额：￥486.05",
        "",
        "（本邮件为 Maildock 演示沙箱模拟账单数据，用于展示账单识别与导出卡片。）",
      ].join("\n"),
      isRead: false,
      isStarred: false,
      isArchived: false,
      parseBill: true,
      offsetMinutesAgo: 75,
    },

    // 6. Bill #2: OpenAI Monthly Subscription Receipt (Gmail Inbox, unread, starred)
    {
      id: "demo-msg-06",
      accountId: "demo-acc-gmail",
      folderRole: "inbox",
      remoteFolder: "INBOX",
      imapUid: null,
      messageId: "<demo-openai-receipt-202612@openai.com>",
      threadId: "demo-thread-openai-bill",
      subject: "Your receipt from OpenAI, LLC #2948-1024",
      fromName: "OpenAI Billing",
      fromAddress: "billing@openai.com",
      to: [{ name: "Demo User", address: "demo.user@gmail.com" }],
      snippet: "Receipt from OpenAI, LLC for ChatGPT Plus Subscription — Amount paid: $20.00 USD (Monthly).",
      textBody: [
        "Receipt from OpenAI, LLC",
        "Invoice number: INV-2026-1220",
        "Receipt number: 2948-1024",
        "Date paid: 2026-12-20",
        "",
        "Description: ChatGPT Plus Subscription (Monthly)",
        "Amount paid: $20.00 USD",
        "Payment method: Visa ending in 4242",
        "",
        "Thank you for subscribing to OpenAI.",
      ].join("\n"),
      isRead: false,
      isStarred: true,
      isArchived: false,
      parseBill: true,
      offsetMinutesAgo: 110,
    },

    // 7. ICS Calendar Invite (Gmail Inbox, unread)
    {
      id: "demo-msg-07",
      accountId: "demo-acc-gmail",
      folderRole: "inbox",
      remoteFolder: "INBOX",
      imapUid: null,
      messageId: "<demo-ics-invite-2027@example.com>",
      threadId: "demo-thread-ics-invite",
      subject: "Invitation: Q1 Architecture Review & Security Sync",
      fromName: "Alex Rivera",
      fromAddress: "alex.rivera@example.com",
      to: [{ name: "Demo User", address: "demo.user@gmail.com" }],
      snippet: "You have been invited to Q1 Architecture Review & Security Sync on Jan 5, 2027 (Room 4B).",
      textBody: [
        "Hi team,",
        "",
        "Sharing the calendar invitation for our Q1 Architecture Review & Security Sync.",
        "Agenda:",
        "- SQLite WAL + FTS5 scaling notes",
        "- OAuth2 PKCE onboarding UX for Gmail & Outlook",
        "- Sandboxed reader CSP & SSRF hardening review",
        "",
        "Please find the attached .ics invite.",
      ].join("\n"),
      isRead: false,
      isStarred: false,
      isArchived: false,
      icsRaw: DEMO_ICS_CONTENT,
      attachments: [
        {
          id: "demo-att-ics-01",
          filename: "q1-architecture-review.ics",
          mimeType: "text/calendar",
          content: Buffer.from(DEMO_ICS_CONTENT, "utf8"),
          storageKey: "demo-q1-architecture-review.ics",
        },
      ],
      offsetMinutesAgo: 190,
    },

    // 8. Remote Tracking Pixel & External Images + Unsubscribe Banner (Gmail Inbox, read)
    {
      id: "demo-msg-08",
      accountId: "demo-acc-gmail",
      folderRole: "inbox",
      remoteFolder: "INBOX",
      imapUid: null,
      messageId: "<demo-tracker-newsletter@example.com>",
      threadId: "demo-thread-tracker",
      subject: "Security Weekly: Blocking Email Tracking Pixels & SSRF Probes",
      fromName: "Security Weekly",
      fromAddress: "digest@security-weekly.example.com",
      to: [{ name: "Demo User", address: "demo.user@gmail.com" }],
      snippet: "This issue embeds remote banners & a 1x1 open-tracking pixel to demonstrate default image blocking.",
      textBody:
        "Security Weekly #142\n\nThis demo newsletter includes external images and a 1x1 tracking pixel so you can see Maildock intercept remote resources by default and offer one-click per-message image loading.",
      rawHtmlBody: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; line-height: 1.6;">
          <h3 style="margin-top: 0;">Security Weekly #142 · Zero-Trust Email Reading</h3>
          <p>Below is a simulated remote newsletter banner and a hidden 1x1 tracking pixel. Maildock blocks both by default until you explicitly click <strong>Load Images</strong>.</p>
          <p><img src="https://cdn.example.com/banners/security-weekly-142.png" alt="Security Weekly Hero Banner" width="480" height="140" /></p>
          <p>Key takeaways from this week:</p>
          <ol>
            <li>Isolate untrusted HTML inside a <code>sandbox</code> iframe with zero JavaScript execution.</li>
            <li>Strip remote <code>&lt;img&gt;</code> and CSS <code>url()</code> fetches by default to prevent IP leakage.</li>
            <li>Validate <code>List-Unsubscribe</code> targets strictly to HTTPS or mailto schemes.</li>
          </ol>
          <img src="https://track.example.com/pixel.gif?uid=demo-sandbox-1x1" alt="" width="1" height="1" />
        </div>
      `,
      isRead: true,
      isStarred: false,
      isArchived: false,
      listUnsubscribeUrl: "https://security-weekly.example.com/unsubscribe?token=demo",
      offsetMinutesAgo: 320,
    },

    // 9. PDF + PNG Sandbox Preview Demo (QQ Inbox, unread)
    {
      id: "demo-msg-09",
      accountId: "demo-acc-qq",
      folderRole: "inbox",
      remoteFolder: "INBOX",
      imapUid: null,
      messageId: "<demo-preview-attachments@example.com>",
      threadId: "demo-thread-attachments",
      subject: "2026 季度设计规范与架构图附件（含 PDF 与 PNG 安全预览）",
      fromName: "设计系统团队",
      fromAddress: "design-ops@example.com",
      to: [{ name: "QQ User", address: "88886666@qq.com" }],
      snippet: "附件包含最新 PDF 架构说明文档与 PNG 视觉色卡预览图，点击「安全预览」可在沙箱内直接查看。",
      textBody: [
        "你好，",
        "",
        "本邮件附带 2 个可在线沙箱预览的演示附件：",
        "1. maildock-demo-architecture.pdf — 架构摘要文档（PDF 沙箱预览）",
        "2. maildock-demo-preview.png — 品牌色卡示意图（支持缩放与适应窗口）",
        "",
        "点击附件卡片上的「安全预览」即可无落盘风险地在线查看。",
      ].join("\n"),
      isRead: false,
      isStarred: false,
      isArchived: false,
      attachments: [
        {
          id: "demo-att-pdf-01",
          filename: "maildock-demo-architecture.pdf",
          mimeType: "application/pdf",
          content: DEMO_PDF_BYTES,
          storageKey: "demo-maildock-architecture.pdf",
        },
        {
          id: "demo-att-png-01",
          filename: "maildock-demo-preview.png",
          mimeType: "image/png",
          content: DEMO_PNG_BYTES,
          storageKey: "demo-maildock-preview.png",
        },
      ],
      offsetMinutesAgo: 420,
    },

    // 10. Regular English Security Digest (QQ Inbox, read)
    {
      id: "demo-msg-10",
      accountId: "demo-acc-qq",
      folderRole: "inbox",
      remoteFolder: "INBOX",
      imapUid: null,
      messageId: "<demo-github-advisory@github.com>",
      threadId: "demo-thread-github-advisory",
      subject: "GitHub Dependabot Monthly Security Digest — All Checks Green",
      fromName: "GitHub Notifications",
      fromAddress: "notifications@github.com",
      to: [{ name: "QQ User", address: "88886666@qq.com" }],
      snippet: "Zero critical vulnerabilities detected across POPO-AI-Devil/maildock during December 2026.",
      textBody:
        "GitHub Security Summary\n\nRepository: POPO-AI-Devil/maildock\nStatus: All dependency security advisories resolved (0 critical, 0 high).\nNext scheduled audit: January 1, 2027.",
      isRead: true,
      isStarred: false,
      isArchived: false,
      offsetMinutesAgo: 640,
    },

    // 11. Sent #1 (163 Sent)
    {
      id: "demo-msg-11",
      accountId: "demo-acc-163",
      folderRole: "sent",
      remoteFolder: "Sent Messages",
      imapUid: null,
      messageId: "<demo-sent-1@163.com>",
      threadId: "demo-thread-sent-1",
      subject: "Re: 合作方案与接口联调时间确认",
      fromName: "网易工作箱 (Demo)",
      fromAddress: "demo@163.com",
      to: [{ name: "王语嫣", address: "partner@example.com" }],
      snippet: "收到，接口文档已确认无误，我们周三下午 14:00 准时进入沙箱环境联调。",
      textBody:
        "王经理您好，\n\n接口文档与字段定义均已确认无误。我们约定周三下午 14:00 在测试环境完成联调，届时同步更新部署文档。\n\n祝好，\nDemo User",
      isRead: true,
      isStarred: false,
      isArchived: false,
      offsetMinutesAgo: 900,
    },

    // 12. Sent #2 (Gmail Sent)
    {
      id: "demo-msg-12",
      accountId: "demo-acc-gmail",
      folderRole: "sent",
      remoteFolder: "[Gmail]/Sent Mail",
      imapUid: null,
      messageId: "<demo-sent-2@gmail.com>",
      threadId: "demo-thread-sent-2",
      subject: "Follow-up: Self-Hosted Maildock Docker Deployment Notes",
      fromName: "Gmail Dev (Demo)",
      fromAddress: "demo.user@gmail.com",
      to: [{ name: "DevOps Team", address: "devops@example.com" }],
      snippet: "Sharing our Caddy TLS reverse-proxy checklist and 20GB LRU storage quota recommendations.",
      textBody:
        "Hi DevOps,\n\nHere are the deployment notes for running Maildock in online mode behind Caddy with MAILDOCK_STORAGE_QUOTA_GB=20 and isolated master key storage.\n\nBest,\nAlex Demo",
      isRead: true,
      isStarred: false,
      isArchived: false,
      offsetMinutesAgo: 1200,
    },

    // 13. Drafts (163 Drafts)
    {
      id: "demo-msg-13",
      accountId: "demo-acc-163",
      folderRole: "drafts",
      remoteFolder: "Drafts",
      imapUid: null,
      messageId: "<demo-draft-1@maildock.local>",
      threadId: "demo-thread-draft-1",
      subject: "Q1 团队 OKR 草案（待补充关键指标）",
      fromName: "网易工作箱 (Demo)",
      fromAddress: "demo@163.com",
      to: [{ name: "产品与研发组", address: "team@example.com" }],
      snippet: "草稿：1. 提升跨账号检索响应速度至 30ms 内；2. 完成 OAuth2 一键连接体验升级...",
      textBody:
        "各位同学，\n\n以下是 Q1 季度 OKR 初步草案（待补充具体数据）：\nO1：打造极致轻盈的多邮箱安全工作台\n- KR1：万封级邮件列表滚动流畅，零截断\n- KR2：支持一键 OAuth2 与在线沙箱零门槛体验\n",
      isRead: true,
      isStarred: false,
      isArchived: false,
      offsetMinutesAgo: 1500,
    },

    // 14. Archive (Gmail Archive, starred)
    {
      id: "demo-msg-14",
      accountId: "demo-acc-gmail",
      folderRole: "archive",
      remoteFolder: "[Gmail]/All Mail",
      imapUid: null,
      messageId: "<demo-archive-1@example.com>",
      threadId: "demo-thread-archive-1",
      subject: "Cloudflare Zero Trust Annual Audit Report 2026",
      fromName: "Compliance Desk",
      fromAddress: "compliance@example.com",
      to: [{ name: "Demo User", address: "demo.user@gmail.com" }],
      snippet: "Annual compliance summary archived for reference — all TLS and CSP controls verified.",
      textBody:
        "Compliance Summary 2026\n\nAll inbound and outbound mail transport links verified on TLS 1.3 / STARTTLS. Archived for annual audit records.",
      isRead: true,
      isStarred: true,
      isArchived: true,
      offsetMinutesAgo: 2880,
    },

    // 15. Junk (QQ Junk, unread — demonstrates new Junk sidebar entry!)
    {
      id: "demo-msg-15",
      accountId: "demo-acc-qq",
      folderRole: "junk",
      remoteFolder: "Junk",
      imapUid: null,
      messageId: "<demo-junk-1@promo.example.invalid>",
      threadId: "demo-thread-junk-1",
      subject: "[疑似垃圾] 恭喜您获得限时高额返现大礼包，立即点击领取",
      fromName: "未知营销中心",
      fromAddress: "promo-bot@promo.example.invalid",
      to: [{ name: "QQ User", address: "88886666@qq.com" }],
      snippet: "此邮件已被归类至垃圾邮件文件夹，用于演示 Maildock 侧栏 Junk 入口与安全隔离浏览。",
      textBody:
        "（模拟垃圾邮件样本）\n\n恭喜中奖！限时返现活动即将截止。\n注：此消息仅用于演示 Maildock 侧栏「垃圾邮件（Junk）」文件夹与外链安全隔离。",
      isRead: false,
      isStarred: false,
      isArchived: false,
      offsetMinutesAgo: 3600,
    },

    // 16. Trash (163 Trash, read)
    {
      id: "demo-msg-16",
      accountId: "demo-acc-163",
      folderRole: "trash",
      remoteFolder: "Deleted Messages",
      imapUid: null,
      messageId: "<demo-trash-1@example.com>",
      threadId: "demo-thread-trash-1",
      subject: "旧版系统维护通知（已移入回收站）",
      fromName: "运维通知",
      fromAddress: "ops-noreply@example.com",
      to: [{ name: "Demo User", address: "demo@163.com" }],
      snippet: "上月例行维护已完成，本通知已移入回收站。",
      textBody: "2026年11月例行数据库维护已完成，所有服务运行正常。本邮件已移至回收站。",
      isRead: true,
      isStarred: false,
      isArchived: false,
      offsetMinutesAgo: 4320,
    },
  ];

  // Write attachment bytes on disk before DB transaction
  for (const spec of demoMessages) {
    for (const att of spec.attachments ?? []) {
      writeDemoAttachmentFile(attachmentsDir, att.storageKey, att.content);
    }
  }

  ctx.sqlite.transaction(() => {
    for (const acc of demoAccounts) {
      ctx.db.insert(accounts).values(acc).run();
    }

    for (const spec of demoMessages) {
      const dateMs = now - spec.offsetMinutesAgo * minute;
      const toJson = JSON.stringify(spec.to);
      const ccJson = JSON.stringify(spec.cc ?? []);
      const hasAttachments = Boolean(spec.attachments && spec.attachments.length > 0);

      let billMetaJson: string | null = null;
      if (spec.parseBill) {
        const parsedBill = parseBillEmail({
          subject: spec.subject,
          fromName: spec.fromName,
          fromAddress: spec.fromAddress,
          textBody: spec.textBody,
          rawHtmlBody: spec.rawHtmlBody ?? null,
          dateMs,
        });
        billMetaJson = JSON.stringify(parsedBill);
      }

      let icsJson: string | null = null;
      if (spec.icsRaw) {
        const parsedIcs = parseIcsCalendar(spec.icsRaw);
        if (parsedIcs) {
          icsJson = JSON.stringify(parsedIcs);
        }
      }

      ctx.db
        .insert(messages)
        .values({
          id: spec.id,
          accountId: spec.accountId,
          folderRole: spec.folderRole,
          remoteFolder: spec.remoteFolder,
          imapUid: spec.imapUid,
          messageId: spec.messageId,
          inReplyTo: spec.inReplyTo ?? null,
          referencesHeader: spec.referencesHeader ?? null,
          subject: spec.subject,
          fromName: spec.fromName,
          fromAddress: spec.fromAddress,
          toJson,
          ccJson,
          snippet: spec.snippet,
          textBody: spec.textBody,
          rawHtmlBody: spec.rawHtmlBody ?? null,
          isRead: spec.isRead,
          isStarred: spec.isStarred,
          isArchived: spec.isArchived,
          hasAttachments,
          threadId: spec.threadId ?? null,
          snoozedUntil: null,
          listUnsubscribeUrl: spec.listUnsubscribeUrl ?? null,
          icsJson,
          customFolder: null,
          billMetaJson,
          dateMs,
          createdAt: dateMs,
          updatedAt: dateMs,
        })
        .run();

      const attachmentNames: string[] = [];
      for (const att of spec.attachments ?? []) {
        attachmentNames.push(att.filename);
        ctx.db
          .insert(attachments)
          .values({
            id: att.id,
            messageId: spec.id,
            accountId: spec.accountId,
            filename: att.filename,
            mimeType: att.mimeType,
            size: att.content.byteLength,
            contentId: null,
            isInline: false,
            isBlocked: false,
            blockReason: null,
            storageKey: att.storageKey,
            lastAccessedAt: dateMs,
            createdAt: dateMs,
          })
          .run();
      }

      const recipientTokens = [...spec.to, ...(spec.cc ?? [])]
        .map((r) => `${r.name} ${r.address}`)
        .join(" ");

      upsertMessageFts(ctx, {
        messageId: spec.id,
        accountId: spec.accountId,
        folderRole: spec.folderRole,
        subject: spec.subject,
        sender: `${spec.fromName} ${spec.fromAddress}`,
        recipients: recipientTokens,
        bodyText: spec.textBody,
        attachmentNames: attachmentNames.join(" "),
      });
    }

    // Seed sample contacts for compose autocomplete in demo mode
    const demoContacts = [
      {
        id: "demo-contact-1",
        email: "siyuan.chen@example.com",
        displayName: "陈思远",
        accountId: "demo-acc-163",
        hitCount: 5,
      },
      {
        id: "demo-contact-2",
        email: "alex.rivera@example.com",
        displayName: "Alex Rivera",
        accountId: "demo-acc-gmail",
        hitCount: 3,
      },
      {
        id: "demo-contact-3",
        email: "design-ops@example.com",
        displayName: "设计系统团队",
        accountId: "demo-acc-qq",
        hitCount: 2,
      },
    ];
    for (const c of demoContacts) {
      ctx.db
        .insert(contacts)
        .values({
          ...c,
          lastUsedAt: now - 30 * minute,
          createdAt: now - 86_400_000,
        })
        .onConflictDoNothing()
        .run();
    }
  })();

  return {
    seeded: true,
    accountsInserted: demoAccounts.length,
    messagesInserted: demoMessages.length,
  };
}
