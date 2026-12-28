import { getPresetById, type MailProviderId, type MailProviderPreset, type SecurityMode } from "@/lib/presets";

export type FolderRole =
  | "inbox"
  | "sent"
  | "drafts"
  | "trash"
  | "junk"
  | "starred"
  | "all"
  | "archive"
  | "custom";

export interface FolderMappingResult {
  remotePath: string;
  rawPath: string;
  decodedPath: string;
  role: FolderRole;
  specialUse: string | null;
}

/**
 * Decodes IMAP modified UTF-7 (RFC 3501 Section 5.1.3) mailbox names such as
 * "&XfJT0ZAB-" -> "已发送", "&g0l6P3ux-" -> "草稿箱", "&-" -> "&".
 */
export function decodeImapModifiedUtf7(input: string): string {
  if (!input || !input.includes("&")) return input;

  let out = "";
  let i = 0;
  while (i < input.length) {
    const ch = input[i]!;
    if (ch !== "&") {
      out += ch;
      i += 1;
      continue;
    }

    const end = input.indexOf("-", i + 1);
    if (end === -1) {
      out += input.slice(i);
      break;
    }

    if (end === i + 1) {
      out += "&";
      i = end + 1;
      continue;
    }

    const encodedPart = input.slice(i + 1, end).replace(/,/g, "/");
    try {
      // Pad base64 to multiple of 4
      const padLen = (4 - (encodedPart.length % 4)) % 4;
      const b64 = encodedPart + "=".repeat(padLen);
      const rawBuf = Buffer.from(b64, "base64");
      // UTF-16BE to UTF-16LE for Buffer.toString('utf16le')
      if (rawBuf.length % 2 !== 0) {
        out += input.slice(i, end + 1);
      } else {
        const leBuf = Buffer.allocUnsafe(rawBuf.length);
        for (let j = 0; j < rawBuf.length; j += 2) {
          leBuf[j] = rawBuf[j + 1]!;
          leBuf[j + 1] = rawBuf[j]!;
        }
        out += leBuf.toString("utf16le");
      }
    } catch {
      out += input.slice(i, end + 1);
    }
    i = end + 1;
  }

  return out;
}

export function buildImapClientInfo(provider: string): Record<string, string> {
  // RFC 2971 client identification required by NetEase 163/126 to prevent "Unsafe Login" errors
  void provider;
  return {
    name: "Maildock",
    version: "2.0.0",
    vendor: "Maildock",
    "support-email": "support@maildock.local",
  };
}

export function isNeteaseAccount(provider: string, imapHost: string, email: string): boolean {
  if (provider === "163") return true;
  const host = imapHost.toLowerCase();
  const addr = email.toLowerCase();
  return (
    host.includes("163.com") ||
    host.includes("126.com") ||
    host.includes("yeah.net") ||
    addr.endsWith("@163.com") ||
    addr.endsWith("@126.com") ||
    addr.endsWith("@yeah.net")
  );
}

export function isGmailAccount(provider: string, imapHost: string, email: string): boolean {
  if (provider === "gmail") return true;
  const host = imapHost.toLowerCase();
  const addr = email.toLowerCase();
  return host.includes("gmail.com") || host.includes("googlemail.com") || addr.endsWith("@gmail.com");
}

export function normalizeMessageId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let value = raw.trim();
  if (!value) return null;
  while (value.startsWith("<") && value.endsWith(">") && value.length >= 2) {
    value = value.slice(1, -1).trim();
  }
  value = value.replace(/^<+|>+$/g, "").trim().toLowerCase();
  return value || null;
}

export function isQqAccount(provider: string, imapHost: string, email: string): boolean {
  if (provider === "qq") return true;
  const host = imapHost.toLowerCase();
  const addr = email.toLowerCase();
  return host.includes("qq.com") || addr.endsWith("@qq.com") || addr.endsWith("@foxmail.com");
}

export function isOutlookAccount(provider: string, imapHost: string, email: string): boolean {
  if (provider === "outlook") return true;
  const host = imapHost.toLowerCase();
  const addr = email.toLowerCase();
  return (
    host.includes("office365.com") ||
    host.includes("outlook.com") ||
    host.includes("hotmail.com") ||
    addr.endsWith("@outlook.com") ||
    addr.endsWith("@hotmail.com") ||
    addr.endsWith("@live.com")
  );
}

/**
 * Returns true if the mail provider automatically archives SMTP-submitted mail into the
 * remote Sent folder (Gmail, NetEase 163/126, QQ, Outlook), so Maildock does not need to
 * issue an additional IMAP APPEND (and instead reconciles on next sync by Message-ID).
 */
export function providerAutoSavesSent(account: {
  provider: string;
  imapHost: string;
  smtpHost?: string;
  email: string;
}): boolean {
  if (account.provider === "custom") return false;
  const hostHint = `${account.imapHost} ${account.smtpHost ?? ""}`;
  return (
    isGmailAccount(account.provider, hostHint, account.email) ||
    isNeteaseAccount(account.provider, hostHint, account.email) ||
    isQqAccount(account.provider, hostHint, account.email) ||
    isOutlookAccount(account.provider, hostHint, account.email)
  );
}

const SPECIAL_USE_TO_ROLE: Record<string, FolderRole> = {
  "\\sent": "sent",
  "\\drafts": "drafts",
  "\\trash": "trash",
  "\\junk": "junk",
  "\\flagged": "starred",
  "\\all": "all",
  "\\archive": "archive",
};

const EXACT_FOLDER_MAPPINGS: Record<string, Array<[string, FolderRole]>> = {
  gmail: [
    ["[gmail]/sent mail", "sent"],
    ["[google mail]/sent mail", "sent"],
    ["[gmail]/已发邮件", "sent"],
    ["[gmail]/trash", "trash"],
    ["[gmail]/bin", "trash"],
    ["[google mail]/trash", "trash"],
    ["[gmail]/已删除邮件", "trash"],
    ["[gmail]/drafts", "drafts"],
    ["[google mail]/drafts", "drafts"],
    ["[gmail]/草稿", "drafts"],
    ["[gmail]/spam", "junk"],
    ["[gmail]/junk", "junk"],
    ["[google mail]/spam", "junk"],
    ["[gmail]/垃圾邮件", "junk"],
    ["[gmail]/starred", "starred"],
    ["[google mail]/starred", "starred"],
    ["[gmail]/已加星标", "starred"],
    ["[gmail]/all mail", "all"],
    ["[google mail]/all mail", "all"],
    ["[gmail]/所有邮件", "all"],
  ],
  qq: [
    ["sent messages", "sent"],
    ["已发送", "sent"],
    ["deleted messages", "trash"],
    ["已删除", "trash"],
    ["drafts", "drafts"],
    ["草稿箱", "drafts"],
    ["junk", "junk"],
    ["spam", "junk"],
    ["bulk mail", "junk"],
    ["垃圾邮件", "junk"],
    ["垃圾箱", "junk"],
    ["trash", "trash"],
    ["回收站", "trash"],
    ["archive", "archive"],
    ["归档", "archive"],
  ],
  "163": [
    ["已发送", "sent"],
    ["sent", "sent"],
    ["sent messages", "sent"],
    ["sent items", "sent"],
    ["已删除", "trash"],
    ["trash", "trash"],
    ["deleted messages", "trash"],
    ["deleted items", "trash"],
    ["草稿箱", "drafts"],
    ["drafts", "drafts"],
    ["垃圾邮件", "junk"],
    ["垃圾箱", "junk"],
    ["病毒邮件", "junk"],
    ["junk", "junk"],
    ["spam", "junk"],
    ["bulk mail", "junk"],
    ["回收站", "trash"],
    ["归档", "archive"],
    ["archive", "archive"],
  ],
  icloud: [
    ["sent messages", "sent"],
    ["sent", "sent"],
    ["已发送", "sent"],
    ["deleted messages", "trash"],
    ["trash", "trash"],
    ["已删除", "trash"],
    ["drafts", "drafts"],
    ["草稿箱", "drafts"],
    ["junk", "junk"],
    ["spam", "junk"],
    ["bulk mail", "junk"],
    ["垃圾邮件", "junk"],
    ["垃圾箱", "junk"],
    ["trash", "trash"],
    ["回收站", "trash"],
    ["archive", "archive"],
    ["归档", "archive"],
  ],
  outlook: [
    ["sent", "sent"],
    ["sent items", "sent"],
    ["deleted", "trash"],
    ["deleted items", "trash"],
    ["trash", "trash"],
    ["已删除", "trash"],
    ["已删除邮件", "trash"],
    ["drafts", "drafts"],
    ["junk", "junk"],
    ["junk email", "junk"],
    ["junk e-mail", "junk"],
    ["spam", "junk"],
    ["bulk mail", "junk"],
    ["垃圾邮件", "junk"],
    ["archive", "archive"],
  ],
  tencent_exmail: [
    ["sent messages", "sent"],
    ["已发送", "sent"],
    ["deleted messages", "trash"],
    ["已删除", "trash"],
    ["drafts", "drafts"],
    ["草稿箱", "drafts"],
    ["junk", "junk"],
    ["spam", "junk"],
    ["bulk mail", "junk"],
    ["垃圾邮件", "junk"],
    ["垃圾箱", "junk"],
    ["trash", "trash"],
    ["回收站", "trash"],
  ],
  alibaba_exmail: [
    ["sent", "sent"],
    ["sent items", "sent"],
    ["已发送", "sent"],
    ["trash", "trash"],
    ["已删除", "trash"],
    ["drafts", "drafts"],
    ["草稿箱", "drafts"],
    ["spam", "junk"],
    ["垃圾邮件", "junk"],
  ],
  custom: [],
  generic: [
    ["sent", "sent"],
    ["sent mail", "sent"],
    ["sent items", "sent"],
    ["sent messages", "sent"],
    ["已发送", "sent"],
    ["已发邮件", "sent"],
    ["drafts", "drafts"],
    ["草稿", "drafts"],
    ["草稿箱", "drafts"],
    ["trash", "trash"],
    ["bin", "trash"],
    ["deleted", "trash"],
    ["deleted items", "trash"],
    ["deleted messages", "trash"],
    ["deleted mail", "trash"],
    ["[gmail]/trash", "trash"],
    ["[gmail]/bin", "trash"],
    ["[google mail]/trash", "trash"],
    ["[gmail]/已删除邮件", "trash"],
    ["已删除", "trash"],
    ["已删除邮件", "trash"],
    ["回收站", "trash"],
    ["废纸篓", "trash"],
    ["junk", "junk"],
    ["junk mail", "junk"],
    ["junk email", "junk"],
    ["junk e-mail", "junk"],
    ["spam", "junk"],
    ["bulk", "junk"],
    ["bulk mail", "junk"],
    ["[gmail]/spam", "junk"],
    ["[google mail]/spam", "junk"],
    ["[gmail]/垃圾邮件", "junk"],
    ["垃圾邮件", "junk"],
    ["垃圾箱", "junk"],
    ["archive", "archive"],
    ["归档", "archive"],
    ["all mail", "all"],
    ["所有邮件", "all"],
    ["starred", "starred"],
    ["已加星标", "starred"],
  ],
};

export function mapRemoteFolderToRole(input: {
  provider: string;
  remotePath: string;
  rawPath?: string;
  specialUse?: string | null;
}): FolderMappingResult {
  const rawPath = input.rawPath ?? input.remotePath;
  const decodedPath = decodeImapModifiedUtf7(input.remotePath).trim();
  const normalized = decodedPath.toLowerCase();
  const specialUse = input.specialUse?.trim() || null;

  if (normalized === "inbox") {
    return { remotePath: input.remotePath, rawPath, decodedPath: "INBOX", role: "inbox", specialUse };
  }

  if (specialUse) {
    const mapped = SPECIAL_USE_TO_ROLE[specialUse.toLowerCase()];
    if (mapped) {
      return { remotePath: input.remotePath, rawPath, decodedPath, role: mapped, specialUse };
    }
  }

  const providerKey = (
    input.provider in EXACT_FOLDER_MAPPINGS ? input.provider : "custom"
  ) as MailProviderId;

  const providerList = EXACT_FOLDER_MAPPINGS[providerKey] ?? [];
  const genericList = EXACT_FOLDER_MAPPINGS.generic ?? [];
  for (const [candidate, role] of providerList) {
    if (normalized === candidate) {
      return { remotePath: input.remotePath, rawPath, decodedPath, role, specialUse };
    }
  }

  for (const [candidate, role] of genericList) {
    if (normalized === candidate) {
      return { remotePath: input.remotePath, rawPath, decodedPath, role, specialUse };
    }
  }

  // Fallback leaf name check for nested folders like "INBOX.已发送" or "INBOX/Sent Messages"
  const leaf = normalized.split(/[./]/).pop() ?? normalized;
  for (const [candidate, role] of [...providerList, ...genericList]) {
    if (leaf === candidate) {
      return { remotePath: input.remotePath, rawPath, decodedPath, role, specialUse };
    }
  }

  return { remotePath: input.remotePath, rawPath, decodedPath, role: "custom", specialUse };
}

export function resolveAccountConfigFromPreset(input: {
  provider: MailProviderId;
  email: string;
  displayName?: string;
  username?: string;
  imapHost?: string;
  imapPort?: number;
  imapSecurity?: SecurityMode;
  smtpHost?: string;
  smtpPort?: number;
  smtpSecurity?: SecurityMode;
}): {
  provider: MailProviderId;
  preset: MailProviderPreset;
  email: string;
  displayName: string;
  username: string;
  imapHost: string;
  imapPort: number;
  imapSecurity: SecurityMode;
  smtpHost: string;
  smtpPort: number;
  smtpSecurity: SecurityMode;
} {
  const preset = getPresetById(input.provider);
  const email = input.email.trim();
  const isCustom = input.provider === "custom";

  // Allow custom overrides on custom provider or explicit override (e.g., 126.com on 163 preset or mock test)
  const imapHost = (isCustom ? input.imapHost : input.imapHost || preset.imapHost)?.trim() || "";
  const imapPort = (isCustom ? input.imapPort : input.imapPort ?? preset.imapPort) ?? preset.imapPort;
  const imapSecurity = (isCustom ? input.imapSecurity : input.imapSecurity ?? preset.imapSecurity) ?? preset.imapSecurity;
  const smtpHost = (isCustom ? input.smtpHost : input.smtpHost || preset.smtpHost)?.trim() || "";
  const smtpPort = (isCustom ? input.smtpPort : input.smtpPort ?? preset.smtpPort) ?? preset.smtpPort;
  const smtpSecurity = (isCustom ? input.smtpSecurity : input.smtpSecurity ?? preset.smtpSecurity) ?? preset.smtpSecurity;

  return {
    provider: preset.id,
    preset,
    email,
    displayName: input.displayName?.trim() || email.split("@")[0] || email,
    username: input.username?.trim() || email,
    imapHost,
    imapPort,
    imapSecurity,
    smtpHost,
    smtpPort,
    smtpSecurity,
  };
}
