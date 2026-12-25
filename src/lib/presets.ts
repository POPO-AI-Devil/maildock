export type MailProviderId =
  | "163"
  | "gmail"
  | "qq"
  | "icloud"
  | "outlook"
  | "tencent_exmail"
  | "alibaba_exmail"
  | "custom";

export type SecurityMode = "tls" | "starttls" | "plain";

export type AccountBadgeColorKey =
  | "emerald"
  | "coral"
  | "sky"
  | "amber"
  | "violet"
  | "cyan"
  | "slate";

export interface AccountBadgeTheme {
  key: AccountBadgeColorKey;
  label: string;
  lightText: string;
  lightBg: string;
  lightDot: string;
  darkText: string;
  darkBg: string;
  darkDot: string;
}

export const ACCOUNT_BADGE_THEMES: Record<AccountBadgeColorKey, AccountBadgeTheme> = {
  emerald: {
    key: "emerald",
    label: "翡翠绿",
    lightText: "#059669",
    lightBg: "#ECFDF5",
    lightDot: "#059669",
    darkText: "#34D399",
    darkBg: "#113026",
    darkDot: "#34D399",
  },
  coral: {
    key: "coral",
    label: "珊瑚红",
    lightText: "#E11D48",
    lightBg: "#FFF1F2",
    lightDot: "#E11D48",
    darkText: "#FB7185",
    darkBg: "#3B1520",
    darkDot: "#FB7185",
  },
  sky: {
    key: "sky",
    label: "晴空蓝",
    lightText: "#2563EB",
    lightBg: "#EFF6FF",
    lightDot: "#2563EB",
    darkText: "#60A5FA",
    darkBg: "#172847",
    darkDot: "#60A5FA",
  },
  amber: {
    key: "amber",
    label: "琥珀金",
    lightText: "#B45309",
    lightBg: "#FFFBEB",
    lightDot: "#D97706",
    darkText: "#FBBF24",
    darkBg: "#362710",
    darkDot: "#FBBF24",
  },
  violet: {
    key: "violet",
    label: "紫罗兰",
    lightText: "#7C3AED",
    lightBg: "#F5F3FF",
    lightDot: "#7C3AED",
    darkText: "#A78BFA",
    darkBg: "#281D42",
    darkDot: "#A78BFA",
  },
  cyan: {
    key: "cyan",
    label: "青碧蓝",
    lightText: "#0E7490",
    lightBg: "#ECFEFF",
    lightDot: "#0891B2",
    darkText: "#22D3EE",
    darkBg: "#102E38",
    darkDot: "#22D3EE",
  },
  slate: {
    key: "slate",
    label: "石墨灰",
    lightText: "#475569",
    lightBg: "#F1F5F9",
    lightDot: "#64748B",
    darkText: "#94A3B8",
    darkBg: "#242933",
    darkDot: "#94A3B8",
  },
};

export const ACCOUNT_BADGE_PALETTE = Object.values(ACCOUNT_BADGE_THEMES);

export interface MailProviderPreset {
  id: MailProviderId;
  label: string;
  shortLabel: string;
  description: string;
  imapHost: string;
  imapPort: number;
  imapSecurity: SecurityMode;
  smtpHost: string;
  smtpPort: number;
  smtpSecurity: SecurityMode;
  authGuide: string;
  authSteps: [string, string, string];
  defaultColorKey: AccountBadgeColorKey;
  badgeColor: string;
}

export const MAIL_PROVIDER_PRESETS: Record<MailProviderId, MailProviderPreset> = {
  "163": {
    id: "163",
    label: "网易 163 / 126",
    shortLabel: "163",
    description: "网易个人邮箱（已内置 IMAP ID 防 Unsafe Login）",
    imapHost: "imap.163.com",
    imapPort: 993,
    imapSecurity: "tls",
    smtpHost: "smtp.163.com",
    smtpPort: 465,
    smtpSecurity: "tls",
    authGuide: "请在网易邮箱「设置 → POP3/SMTP/IMAP」开启 IMAP/SMTP 服务并生成客户端授权密码。",
    authSteps: [
      "登录网页版 163/126 邮箱，进入右上角「设置 → POP3/SMTP/IMAP」。",
      "勾选开启「IMAP/SMTP 服务」，按提示完成手机短信验证。",
      "点击「新增授权密码」，复制生成的 16 位授权码填入本页面（勿填登录密码）。",
    ],
    defaultColorKey: "emerald",
    badgeColor: ACCOUNT_BADGE_THEMES.emerald.lightText,
  },
  gmail: {
    id: "gmail",
    label: "Gmail",
    shortLabel: "Gmail",
    description: "Google 邮箱（支持标签文件夹与归档语义）",
    imapHost: "imap.gmail.com",
    imapPort: 993,
    imapSecurity: "tls",
    smtpHost: "smtp.gmail.com",
    smtpPort: 465,
    smtpSecurity: "tls",
    authGuide: "请先开启 Google 账户两步验证，并在安全性设置中创建 16 位「应用专用密码」。",
    authSteps: [
      "前往 Google 账号管理 →「安全性」，确认已开启「两步验证」。",
      "搜索并打开「应用专用密码」，为 Maildock 生成一组 16 位专用密码。",
      "在下方填入 Gmail 邮箱与 16 位应用专用密码（可忽略空格）。",
    ],
    defaultColorKey: "coral",
    badgeColor: ACCOUNT_BADGE_THEMES.coral.lightText,
  },
  qq: {
    id: "qq",
    label: "QQ 邮箱",
    shortLabel: "QQ",
    description: "腾讯 QQ / Foxmail 个人邮箱",
    imapHost: "imap.qq.com",
    imapPort: 993,
    imapSecurity: "tls",
    smtpHost: "smtp.qq.com",
    smtpPort: 465,
    smtpSecurity: "tls",
    authGuide: "请在 QQ 邮箱「设置 → 账号 → POP3/IMAP/SMTP」开启服务并填写 16 位授权码。",
    authSteps: [
      "登录 QQ 邮箱网页版，进入「设置 → 账号 → POP3/IMAP/SMTP/Exchange」。",
      "开启「IMAP/SMTP 服务」，使用绑定微信或密保手机验证。",
      "点击「生成授权码」，将 16 位授权码复制到下方授权码输入框。",
    ],
    defaultColorKey: "sky",
    badgeColor: ACCOUNT_BADGE_THEMES.sky.lightText,
  },
  icloud: {
    id: "icloud",
    label: "iCloud 邮箱",
    shortLabel: "iCloud",
    description: "Apple iCloud Mail",
    imapHost: "imap.mail.me.com",
    imapPort: 993,
    imapSecurity: "tls",
    smtpHost: "smtp.mail.me.com",
    smtpPort: 587,
    smtpSecurity: "starttls",
    authGuide: "请在 Apple ID 账户页面生成「App 专用密码」作为授权码（非 Apple ID 主密码）。",
    authSteps: [
      "使用浏览器登录 account.apple.com，确认账号已启用双重认证。",
      "进入「登录与安全 → App 专用密码」，点击生成新密码并命名 Maildock。",
      "填写完整 @icloud.com / @me.com 邮箱地址及生成的 App 专用密码。",
    ],
    defaultColorKey: "cyan",
    badgeColor: ACCOUNT_BADGE_THEMES.cyan.lightText,
  },
  outlook: {
    id: "outlook",
    label: "Outlook",
    shortLabel: "Outlook",
    description: "Outlook / Hotmail / Live（需服务端开启 IMAP）",
    imapHost: "outlook.office365.com",
    imapPort: 993,
    imapSecurity: "tls",
    smtpHost: "smtp.office365.com",
    smtpPort: 587,
    smtpSecurity: "starttls",
    authGuide: "请在 Outlook 网页版「设置 → 邮件 → 同步电子邮件」启用 POP/IMAP 并使用应用密码。",
    authSteps: [
      "在 Outlook.com 设置中确认已启用「允许设备和应用使用 IMAP」。",
      "若账户已启用双重验证，请在 Microsoft 账户安全页面创建「应用密码」。",
      "输入完整邮箱地址及应用密码，点击测试连接并保存。",
    ],
    defaultColorKey: "violet",
    badgeColor: ACCOUNT_BADGE_THEMES.violet.lightText,
  },
  tencent_exmail: {
    id: "tencent_exmail",
    label: "腾讯企业邮",
    shortLabel: "腾讯企邮",
    description: "企业微信 / 腾讯企业邮箱",
    imapHost: "imap.exmail.qq.com",
    imapPort: 993,
    imapSecurity: "tls",
    smtpHost: "smtp.exmail.qq.com",
    smtpPort: 465,
    smtpSecurity: "tls",
    authGuide: "请在腾讯企业邮箱「设置 → 微信绑定/安全设置」生成客户端专用密码。",
    authSteps: [
      "登录腾讯企业邮网页端，打开「设置 → 客户端设置」。",
      "开启「IMAP/SMTP 服务」并按管理员要求开启安全登录。",
      "生成并复制「客户端专用密码」，填入下方授权码栏位。",
    ],
    defaultColorKey: "amber",
    badgeColor: ACCOUNT_BADGE_THEMES.amber.lightText,
  },
  alibaba_exmail: {
    id: "alibaba_exmail",
    label: "阿里企业邮",
    shortLabel: "阿里企邮",
    description: "阿里云企业邮箱",
    imapHost: "imap.qiye.aliyun.com",
    imapPort: 993,
    imapSecurity: "tls",
    smtpHost: "smtp.qiye.aliyun.com",
    smtpPort: 465,
    smtpSecurity: "tls",
    authGuide: "请在阿里企业邮箱「账号与安全 → 三方客户端安全密码」生成专用密码。",
    authSteps: [
      "登录阿里企业邮箱网页版，进入「设置 → 账号与安全」。",
      "开启「三方客户端安全密码」功能并生成客户端独立密码。",
      "填写完整企业邮箱地址与安全密码（若自定义域名服务器可按需微调主机）。",
    ],
    defaultColorKey: "amber",
    badgeColor: ACCOUNT_BADGE_THEMES.amber.lightText,
  },
  custom: {
    id: "custom",
    label: "自定义邮箱",
    shortLabel: "自定义",
    description: "自建邮局或第三方标准 IMAP/SMTP 服务",
    imapHost: "",
    imapPort: 993,
    imapSecurity: "tls",
    smtpHost: "",
    smtpPort: 465,
    smtpSecurity: "tls",
    authGuide: "请填写邮箱服务商提供的 IMAP/SMTP 服务器地址、端口、TLS 方式与密码。",
    authSteps: [
      "向邮箱管理员或服务商确认 IMAP（通常 993 TLS）与 SMTP（465 TLS 或 587 STARTTLS）主机。",
      "确认填写公网可解析邮件域名，禁止填写内网/回环地址（SSRF 防护）。",
      "填入账号与授权码后点击「测试连接并保存」验证收发通道。",
    ],
    defaultColorKey: "slate",
    badgeColor: ACCOUNT_BADGE_THEMES.slate.lightText,
  },
};

export const MAIL_PROVIDER_LIST = Object.values(MAIL_PROVIDER_PRESETS);

export function getPresetById(id: string): MailProviderPreset {
  if (id in MAIL_PROVIDER_PRESETS) {
    return MAIL_PROVIDER_PRESETS[id as MailProviderId];
  }
  return MAIL_PROVIDER_PRESETS.custom;
}

export function resolveBadgeTheme(colorKey: string | null | undefined, provider: string): AccountBadgeTheme {
  if (colorKey && colorKey in ACCOUNT_BADGE_THEMES) {
    return ACCOUNT_BADGE_THEMES[colorKey as AccountBadgeColorKey];
  }
  const preset = getPresetById(provider);
  return ACCOUNT_BADGE_THEMES[preset.defaultColorKey];
}
