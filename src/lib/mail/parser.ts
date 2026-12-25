import { simpleParser, type AddressObject, type ParsedMail } from "mailparser";
import { validateAttachmentPolicy, sanitizeFilename } from "@/lib/security/attachments";

export interface EmailAddressEntry {
  name: string;
  address: string;
}

export interface ParsedAttachmentInfo {
  filename: string;
  mimeType: string;
  size: number;
  contentId: string | null;
  isInline: boolean;
  isBlocked: boolean;
  blockReason: string | null;
  content: Buffer | null;
}

export interface ParsedEmailMessage {
  messageId: string | null;
  inReplyTo: string | null;
  referencesHeader: string | null;
  subject: string;
  fromName: string;
  fromAddress: string;
  to: EmailAddressEntry[];
  cc: EmailAddressEntry[];
  dateMs: number;
  textBody: string;
  rawHtmlBody: string | null;
  snippet: string;
  attachments: ParsedAttachmentInfo[];
}

function extractAddresses(obj: AddressObject | AddressObject[] | undefined): EmailAddressEntry[] {
  if (!obj) return [];
  const arr = Array.isArray(obj) ? obj : [obj];
  const result: EmailAddressEntry[] = [];
  for (const item of arr) {
    for (const val of item.value || []) {
      const address = (val.address || "").trim();
      const name = normalizeLegacyChineseText((val.name || "").trim());
      if (address || name) {
        result.push({ name, address });
      }
    }
  }
  return result;
}

/**
 * Fallback repair when older Chinese mail clients send raw GBK/GB18030 bytes
 * mislabeled as ISO-8859-1 / Latin-1 without RFC 2047 encoding.
 */
export function normalizeLegacyChineseText(input: string): string {
  if (!input) return "";
  // Fast path: if pure ASCII or already contains CJK characters, return as-is
  if (!/[\u0080-\u00ff]/.test(input) || /[\u4e00-\u9fff]/.test(input)) {
    return input;
  }

  // Check if all non-ASCII chars are in U+0080..U+00FF (typical Latin-1 misdecode of GBK)
  const chars = Array.from(input);
  const allSingleByte = chars.every((ch) => ch.charCodeAt(0) <= 0xff);
  if (!allSingleByte) return input;

  try {
    const rawBytes = Uint8Array.from(chars.map((c) => c.charCodeAt(0)));
    // First check if valid UTF-8
    const utf8Decoded = new TextDecoder("utf-8", { fatal: true }).decode(rawBytes);
    if (/[\u4e00-\u9fff]/.test(utf8Decoded)) {
      return utf8Decoded;
    }
  } catch {
    // Not UTF-8, try GB18030
  }

  try {
    const rawBytes = Uint8Array.from(chars.map((c) => c.charCodeAt(0)));
    const gbDecoded = new TextDecoder("gb18030", { fatal: true }).decode(rawBytes);
    if (/[\u4e00-\u9fff]/.test(gbDecoded)) {
      return gbDecoded;
    }
  } catch {
    // Not valid GB18030
  }

  return input;
}

function stripHtmlTagsForSnippet(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}

export function buildSnippet(textBody: string, htmlBody: string | null): string {
  const source = textBody.trim() || (htmlBody ? stripHtmlTagsForSnippet(htmlBody) : "");
  const normalized = source.replace(/\s+/g, " ").trim();
  if (normalized.length <= 220) return normalized;
  return `${normalized.slice(0, 217)}...`;
}

function normalizeReferences(refs: string | string[] | undefined): string | null {
  if (!refs) return null;
  if (Array.isArray(refs)) {
    const joined = refs.map((r) => r.trim()).filter(Boolean).join(" ");
    return joined || null;
  }
  const trimmed = refs.trim();
  return trimmed || null;
}

export async function parseRawEmail(rawSource: Buffer): Promise<ParsedEmailMessage> {
  const parsed: ParsedMail = await simpleParser(rawSource);

  const fromList = extractAddresses(parsed.from);
  const firstFrom = fromList[0];
  const to = extractAddresses(parsed.to);
  const cc = extractAddresses(parsed.cc);

  const rawSubject = parsed.subject ? normalizeLegacyChineseText(parsed.subject) : "(无主题)";
  const subject = rawSubject.trim() || "(无主题)";

  const rawText = parsed.text ? normalizeLegacyChineseText(parsed.text) : "";
  const rawHtml = typeof parsed.html === "string" ? normalizeLegacyChineseText(parsed.html) : null;
  const textBody = rawText || (rawHtml ? stripHtmlTagsForSnippet(rawHtml) : "");

  const parsedAttachments: ParsedAttachmentInfo[] = [];
  for (const att of parsed.attachments || []) {
    const rawFilename = normalizeLegacyChineseText(att.filename || "attachment.bin");
    const safeFilename = sanitizeFilename(rawFilename);
    const mimeType = (att.contentType || "application/octet-stream").toLowerCase();
    const contentBuf = Buffer.isBuffer(att.content) ? att.content : Buffer.from(att.content || "");
    const size = att.size || contentBuf.length;
    const contentId = att.cid ? att.cid.replace(/^<|>$/g, "").trim() : null;
    const isInline = att.contentDisposition === "inline" || Boolean(contentId);

    const policy = validateAttachmentPolicy({
      filename: safeFilename,
      mimeType,
      size,
      content: contentBuf,
    });

    parsedAttachments.push({
      filename: policy.safeFilename,
      mimeType: policy.normalizedMime,
      size,
      contentId,
      isInline,
      isBlocked: !policy.allowed,
      blockReason: policy.allowed ? null : policy.reason || "受安全策略限制，已阻止下载此附件。",
      content: policy.allowed ? contentBuf : null,
    });
  }

  return {
    messageId: parsed.messageId?.trim() || null,
    inReplyTo: parsed.inReplyTo?.trim() || null,
    referencesHeader: normalizeReferences(parsed.references),
    subject,
    fromName: firstFrom?.name || "",
    fromAddress: firstFrom?.address || "",
    to,
    cc,
    dateMs: parsed.date ? parsed.date.getTime() : Date.now(),
    textBody,
    rawHtmlBody: rawHtml,
    snippet: buildSnippet(textBody, rawHtml),
    attachments: parsedAttachments,
  };
}
