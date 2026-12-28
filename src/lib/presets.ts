export type MailProviderId =
  | "163"
  | "gmail"
  | "qq"
  | "icloud"
  | "outlook"
  | "tencent_exmail"
  | "alibaba_exmail"
  | "fastmail"
  | "proton_bridge"
  | "yahoo"
  | "zoho"
  | "migadu"
  | "gmx"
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
    lightText: "#046C4E",
    lightBg: "#E8F8F0",
    lightDot: "#046C4E",
    darkText: "#34D399",
    darkBg: "#113026",
    darkDot: "#34D399",
  },
  coral: {
    key: "coral",
    label: "珊瑚红",
    lightText: "#BE123C",
    lightBg: "#FFF0F3",
    lightDot: "#BE123C",
    darkText: "#FB7185",
    darkBg: "#3B1520",
    darkDot: "#FB7185",
  },
  sky: {
    key: "sky",
    label: "晴空蓝",
    lightText: "#0062CE",
    lightBg: "#EDF4FF",
    lightDot: "#0062CE",
    darkText: "#60A5FA",
    darkBg: "#172A4A",
    darkDot: "#60A5FA",
  },
  amber: {
    key: "amber",
    label: "琥珀金",
    lightText: "#92400E",
    lightBg: "#FEF7E0",
    lightDot: "#B45309",
    darkText: "#FBBF24",
    darkBg: "#362710",
    darkDot: "#FBBF24",
  },
  violet: {
    key: "violet",
    label: "紫罗兰",
    lightText: "#6D28D9",
    lightBg: "#F4F0FF",
    lightDot: "#6D28D9",
    darkText: "#A78BFA",
    darkBg: "#281D42",
    darkDot: "#A78BFA",
  },
  cyan: {
    key: "cyan",
    label: "青碧蓝",
    lightText: "#0E657D",
    lightBg: "#E9F8FB",
    lightDot: "#0E657D",
    darkText: "#22D3EE",
    darkBg: "#102E38",
    darkDot: "#22D3EE",
  },
  slate: {
    key: "slate",
    label: "石墨灰",
    lightText: "#455264",
    lightBg: "#EFF3F8",
    lightDot: "#455264",
    darkText: "#AEB9CA",
    darkBg: "#242933",
    darkDot: "#AEB9CA",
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
  fastmail: {
    id: "fastmail",
    label: "Fastmail",
    shortLabel: "Fastmail",
    description: "Fastmail 隐私邮箱 / Fastmail Privacy Email (IMAP/SMTP App Password)",
    imapHost: "imap.fastmail.com",
    imapPort: 993,
    imapSecurity: "tls",
    smtpHost: "smtp.fastmail.com",
    smtpPort: 465,
    smtpSecurity: "tls",
    authGuide:
      "请在 Fastmail「Settings → Privacy & Security → Integrations」生成 IMAP/SMTP 应用专用密码（App Password）。 / Create an IMAP/SMTP App Password in Fastmail Settings → Privacy & Security → Integrations.",
    authSteps: [
      "登录 Fastmail 网页端，进入「Settings → Privacy & Security → Integrations」/ Sign in to Fastmail and open Settings → Privacy & Security → Integrations.",
      "点击「New App Password」，选择自定义名称并勾选「Mail (IMAP/POP/SMTP)」权限 / Click New App Password and grant Mail (IMAP/POP/SMTP) access.",
      "输入完整 Fastmail 邮箱地址与生成的应用专用密码（非主登录密码） / Enter your full Fastmail address and the generated App Password.",
    ],
    defaultColorKey: "sky",
    badgeColor: ACCOUNT_BADGE_THEMES.sky.lightText,
  },
  proton_bridge: {
    id: "proton_bridge",
    label: "Proton Mail Bridge",
    shortLabel: "Proton",
    description:
      "Proton Mail 本地桥接服务（需配置 MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS=127.0.0.1） / Local Proton Mail Bridge (requires MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS=127.0.0.1)",
    imapHost: "127.0.0.1",
    imapPort: 1143,
    imapSecurity: "starttls",
    smtpHost: "127.0.0.1",
    smtpPort: 1025,
    smtpSecurity: "starttls",
    authGuide:
      "请先在本地运行 Proton Mail Bridge，并在启动 Maildock 前设置环境变量 MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS=127.0.0.1 以放行本地回环桥接端口。 / Run Proton Mail Bridge locally and set MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS=127.0.0.1 before adding this account.",
    authSteps: [
      "安装并启动桌面端 Proton Mail Bridge，在账号详情中查看本地 IMAP (127.0.0.1:1143) 与 SMTP (127.0.0.1:1025) 凭据 / Start Proton Mail Bridge and open Mailbox Details for local credentials.",
      "在 Maildock 环境变量中配置 MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS=127.0.0.1（必要时配合 MAILDOCK_EXTRA_CA_CERT 导入 Bridge 证书） / Set MAILDOCK_ALLOWED_PRIVATE_MAIL_HOSTS=127.0.0.1 (and optionally MAILDOCK_EXTRA_CA_CERT for Bridge TLS cert).",
      "填写 Proton 邮箱地址及 Bridge 生成的专用密码（非 Proton 网页登录密码） / Enter your Proton address and the Bridge-generated password.",
    ],
    defaultColorKey: "violet",
    badgeColor: ACCOUNT_BADGE_THEMES.violet.lightText,
  },
  yahoo: {
    id: "yahoo",
    label: "Yahoo Mail",
    shortLabel: "Yahoo",
    description: "Yahoo 个人邮箱 / Yahoo Mail (App Password)",
    imapHost: "imap.mail.yahoo.com",
    imapPort: 993,
    imapSecurity: "tls",
    smtpHost: "smtp.mail.yahoo.com",
    smtpPort: 465,
    smtpSecurity: "tls",
    authGuide:
      "请在 Yahoo 账户安全设置中生成第三方「应用密码（App Password）」，不要直接填写 Yahoo 主登录密码。 / Generate a third-party App Password in Yahoo Account Security instead of your main password.",
    authSteps: [
      "登录 Yahoo 账户安全页面（login.yahoo.com/account/security），确保账户保护已启用 / Open Yahoo Account Security settings.",
      "点击「Generate and manage app passwords」，创建名为 Maildock 的应用密码 / Click Generate and manage app passwords and create one for Maildock.",
      "输入完整 @yahoo.com 邮箱地址与生成的应用密码（忽略空格） / Enter your full Yahoo email and the generated App Password.",
    ],
    defaultColorKey: "violet",
    badgeColor: ACCOUNT_BADGE_THEMES.violet.lightText,
  },
  zoho: {
    id: "zoho",
    label: "Zoho Mail",
    shortLabel: "Zoho",
    description: "Zoho 个人与企业邮箱 / Zoho Mail (IMAP/SMTP)",
    imapHost: "imappro.zoho.com",
    imapPort: 993,
    imapSecurity: "tls",
    smtpHost: "smtppro.zoho.com",
    smtpPort: 465,
    smtpSecurity: "tls",
    authGuide:
      "请在 Zoho Mail「设置 → 邮件账户 → IMAP 访问」开启 IMAP；若已启用双因素验证，请使用应用专用密码（欧/印/中区账号可在高级设置调整主机）。 / Enable IMAP Access in Zoho Mail Settings and use an App-Specific Password if 2FA is enabled.",
    authSteps: [
      "登录 Zoho Mail 网页版，进入「设置 → 邮件账户 → IMAP 访问」并勾选启用 IMAP / Enable IMAP Access in Zoho Mail Settings → Mail Accounts.",
      "如账号已开启 MFA/2FA，前往 Zoho Accounts「安全 → 应用密码」生成专用密码 / If 2FA is enabled, create an App-Specific Password in Zoho Accounts → Security.",
      "填入完整邮箱地址与密码（非美区数据中心可在高级设置中修改为 imappro.zoho.eu 等主机） / Enter your full email and password (adjust host for EU/IN/CN regions if needed).",
    ],
    defaultColorKey: "emerald",
    badgeColor: ACCOUNT_BADGE_THEMES.emerald.lightText,
  },
  migadu: {
    id: "migadu",
    label: "Migadu",
    shortLabel: "Migadu",
    description: "Migadu 自定义域名隐私邮箱 / Migadu Custom-Domain Email",
    imapHost: "imap.migadu.com",
    imapPort: 993,
    imapSecurity: "tls",
    smtpHost: "smtp.migadu.com",
    smtpPort: 465,
    smtpSecurity: "tls",
    authGuide:
      "请在 Migadu 管理后台确认该邮箱已启用 IMAP 与 SMTP 访问，并使用完整邮箱地址及邮箱密码或应用密码登录。 / Ensure IMAP and SMTP access are enabled for the mailbox in the Migadu Admin Console.",
    authSteps: [
      "登录 Migadu Admin Console，进入目标域名的 Mailboxes 设置页 / Open your domain Mailboxes page in Migadu Admin Console.",
      "确认该邮箱已勾选允许「IMAP Access」与「SMTP Access」 / Confirm both IMAP Access and SMTP Access are enabled for this mailbox.",
      "输入完整自定义域名邮箱地址与对应密码（或应用密码）完成连接 / Enter your full mailbox address and password (or app password).",
    ],
    defaultColorKey: "cyan",
    badgeColor: ACCOUNT_BADGE_THEMES.cyan.lightText,
  },
  gmx: {
    id: "gmx",
    label: "GMX",
    shortLabel: "GMX",
    description: "GMX 国际邮箱 / GMX Mail (IMAP TLS + SMTP STARTTLS)",
    imapHost: "imap.gmx.com",
    imapPort: 993,
    imapSecurity: "tls",
    smtpHost: "mail.gmx.com",
    smtpPort: 587,
    smtpSecurity: "starttls",
    authGuide:
      "请在 GMX 网页版「Settings → Email → POP3 & IMAP」勾选允许外部客户端访问；开启两步验证后请使用应用专用密码。 / Enable external POP3 & IMAP access in GMX Settings → Email → POP3 & IMAP.",
    authSteps: [
      "登录 GMX 网页邮箱，进入「Settings → Email → POP3 & IMAP」 / Sign in to GMX webmail and open Settings → Email → POP3 & IMAP.",
      "勾选「Send and receive emails via external program」并保存更改 / Check Send and receive emails via external program and save.",
      "输入完整 @gmx.com / @gmx.net 邮箱地址与密码（开启 2FA 时填应用专用密码） / Enter your full GMX address and password (or app-specific password if 2FA is active).",
    ],
    defaultColorKey: "sky",
    badgeColor: ACCOUNT_BADGE_THEMES.sky.lightText,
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
