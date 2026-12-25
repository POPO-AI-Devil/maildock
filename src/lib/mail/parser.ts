import path from "node:path";
import { simpleParser, type AddressObject, type Attachment, type ParsedMail } from "mailparser";
import {
  INLINE_RASTER_MIMES,
  RASTER_MIME_EXTENSION_MAP,
  normalizeAttachmentMime,
  sanitizeFilename,
  validateAttachmentPolicy,
} from "@/lib/security/attachments";
import type { IcsEventSummary } from "@/lib/v2-types";
import { extractIcsFromRawMime, parseIcsCalendar } from "./ics-parser";
import { computeDeterministicThreadId } from "./threading";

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
  threadId: string;
  subject: string;
  fromName: string;
  fromAddress: string;
  to: EmailAddressEntry[];
  cc: EmailAddressEntry[];
  dateMs: number;
  textBody: string;
  rawHtmlBody: string | null;
  snippet: string;
  ics: IcsEventSummary | null;
  attachments: ParsedAttachmentInfo[];
}

function normalizeDecoderCharset(rawCharset: string): string {
  const lower = rawCharset.trim().toLowerCase();
  if (lower === "gbk" || lower === "gb2312" || lower === "x-gbk" || lower === "cp936") {
    return "gb18030";
  }
  if (lower === "utf8") return "utf-8";
  return lower;
}

function decodePercentEncodedBytes(encoded: string): Buffer {
  const bytes: number[] = [];
  for (let i = 0; i < encoded.length; i++) {
    const ch = encoded[i]!;
    if (ch === "%" && i + 2 < encoded.length && /^[0-9A-Fa-f]{2}$/.test(encoded.slice(i + 1, i + 3))) {
      bytes.push(parseInt(encoded.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(encoded.charCodeAt(i) & 0xff);
    }
  }
  return Buffer.from(bytes);
}

function decodeRfc2047Word(charset: string, encoding: string, payload: string): string | null {
  try {
    let bytes: Buffer;
    if (encoding.toUpperCase() === "B") {
      bytes = Buffer.from(payload, "base64");
    } else if (encoding.toUpperCase() === "Q") {
      const normalized = payload.replace(/_/g, " ");
      const out: number[] = [];
      for (let i = 0; i < normalized.length; i++) {
        const ch = normalized[i]!;
        if (
          ch === "=" &&
          i + 2 < normalized.length &&
          /^[0-9A-Fa-f]{2}$/.test(normalized.slice(i + 1, i + 3))
        ) {
          out.push(parseInt(normalized.slice(i + 1, i + 3), 16));
          i += 2;
        } else {
          out.push(normalized.charCodeAt(i) & 0xff);
        }
      }
      bytes = Buffer.from(out);
    } else {
      return null;
    }
    return new TextDecoder(normalizeDecoderCharset(charset)).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Decodes RFC 2047 encoded words, RFC 2231 `charset'lang'%XX...` values (including GBK/GB18030),
 * and falls back to repairing Latin-1 misdecoded GBK/GB18030/UTF-8 bytes.
 */
export function decodeMimeFilenameText(raw: string): string {
  if (!raw) return "";
  let value = raw.trim();

  // Strip surrounding quotes if left by malformed headers
  if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
    value = value.slice(1, -1).trim();
  }

  // Decode RFC 2231 extended parameter value: charset'lang'%XX...
  const rfc2231Match = /^([A-Za-z0-9_-]+)'[^']*'(.+)$/.exec(value);
  if (rfc2231Match) {
    try {
      const charset = normalizeDecoderCharset(rfc2231Match[1]!);
      const bytes = decodePercentEncodedBytes(rfc2231Match[2]!);
      const decoded = new TextDecoder(charset).decode(bytes);
      if (decoded.trim()) {
        return decoded.trim();
      }
    } catch {
      // Continue to other decoders
    }
  }

  // Decode any residual RFC 2047 encoded-words (=?charset?B|Q?...?=)
  if (/=\?[^?]+\?[BbQq]\?[^?]*\?=/.test(value)) {
    value = value.replace(/\?=\s+=\?/g, "?==?");
    value = value.replace(
      /=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g,
      (full, cs: string, enc: string, payload: string) =>
        decodeRfc2047Word(cs, enc, payload) ?? full
    );
  }

  // Decode bare percent-encoded UTF-8 or GB18030 sequences
  if (/%[0-9A-Fa-f]{2}/.test(value)) {
    const bytes = decodePercentEncodedBytes(value);
    try {
      const utf8 = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (utf8.trim()) return utf8.trim();
    } catch {
      try {
        const gb = new TextDecoder("gb18030", { fatal: true }).decode(bytes);
        if (/[\u4e00-\u9fff]/.test(gb)) return gb.trim();
      } catch {
        // Leave as-is
      }
    }
  }

  return normalizeLegacyChineseText(value);
}

function extractRfc2231FilenameFromHeaders(att: Attachment): string | null {
  const headerObj = att.headers;
  if (!headerObj || typeof headerObj.get !== "function") return null;

  const sources: string[] = [];
  for (const hdrName of ["content-disposition", "content-type"]) {
    const rawHdr = headerObj.get(hdrName);
    if (typeof rawHdr === "string") {
      sources.push(rawHdr);
    } else if (rawHdr && typeof rawHdr === "object") {
      if ("value" in rawHdr && typeof (rawHdr as { value?: unknown }).value === "string") {
        sources.push((rawHdr as { value: string }).value);
      }
      if ("params" in rawHdr && (rawHdr as { params?: Record<string, string> }).params) {
        const params = (rawHdr as { params: Record<string, string> }).params;
        for (const key of ["filename", "name"]) {
          if (params[key]) sources.push(`${key}=${params[key]}`);
        }
      }
    }
  }

  for (const headerLine of sources) {
    // Handle multi-segment RFC 2231: filename*0*=gb18030'zh-cn'%B1%A8; filename*1*=%CF%FA.pdf
    const segMatches = Array.from(
      headerLine.matchAll(/(?:filename|name)\*(\d+)(\*)?\s*=\s*(?:"([^"]*)"|([^;\r\n]+))/gi)
    );
    if (segMatches.length > 0) {
      segMatches.sort((a, b) => Number(a[1]) - Number(b[1]));
      let charset: string | null = null;
      let combined = "";
      for (let i = 0; i < segMatches.length; i++) {
        const segVal = (segMatches[i]![3] ?? segMatches[i]![4] ?? "").trim();
        if (i === 0 && segMatches[i]![2] === "*") {
          const extMatch = /^([A-Za-z0-9_-]+)'[^']*'(.*)$/.exec(segVal);
          if (extMatch) {
            charset = extMatch[1]!;
            combined += extMatch[2]!;
            continue;
          }
        }
        combined += segVal;
      }
      if (charset && combined) {
        try {
          const decoded = new TextDecoder(normalizeDecoderCharset(charset)).decode(
            decodePercentEncodedBytes(combined)
          );
          if (decoded.trim()) return decoded.trim();
        } catch {
          // Ignore invalid segment decode
        }
      }
    }

    // Handle single RFC 2231 parameter: filename*=gb18030''%B1%A8%CF%FA.pdf
    const singleMatch = /(?:filename|name)\*\s*=\s*(?:"([^"]*)"|([^;\r\n]+))/i.exec(headerLine);
    if (singleMatch) {
      const candidate = (singleMatch[1] ?? singleMatch[2] ?? "").trim();
      const decoded = decodeMimeFilenameText(candidate);
      if (decoded && decoded !== candidate) {
        return decoded;
      }
    }
  }

  return null;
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
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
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

function resolveInlineContentId(att: Attachment): string | null {
  if (att.cid) {
    const cleaned = att.cid.replace(/^<|>$/g, "").trim();
    if (cleaned) return cleaned;
  }
  const hdrCid = att.headers?.get?.("content-id");
  if (typeof hdrCid === "string") {
    const cleaned = hdrCid.replace(/^<|>$/g, "").trim();
    if (cleaned) return cleaned;
  }
  return null;
}

export async function parseRawEmail(rawSource: Buffer): Promise<ParsedEmailMessage> {
  const parsed: ParsedMail = await simpleParser(rawSource, { skipImageLinks: true });

  const fromList = extractAddresses(parsed.from);
  const firstFrom = fromList[0];
  const to = extractAddresses(parsed.to);
  const cc = extractAddresses(parsed.cc);

  const rawSubject = parsed.subject ? decodeMimeFilenameText(parsed.subject) : "(无主题)";
  const subject = rawSubject.trim() || "(无主题)";

  const rawText = parsed.text ? normalizeLegacyChineseText(parsed.text) : "";
  const rawHtml = typeof parsed.html === "string" ? normalizeLegacyChineseText(parsed.html) : null;
  const textBody = rawText || (rawHtml ? stripHtmlTagsForSnippet(rawHtml) : "");

  const parsedAttachments: ParsedAttachmentInfo[] = [];
  let parsedIcs: IcsEventSummary | null = null;

  for (const att of parsed.attachments || []) {
    const rfc2231HeaderName = extractRfc2231FilenameFromHeaders(att);
    const rawCandidateName = rfc2231HeaderName || att.filename || "";
    const decodedFilename = rawCandidateName ? decodeMimeFilenameText(rawCandidateName) : "";
    const mimeType = normalizeAttachmentMime(att.contentType);
    const contentBuf = Buffer.isBuffer(att.content) ? att.content : Buffer.from(att.content || "");
    const size = contentBuf.length;
    const contentId = resolveInlineContentId(att);
    const isInline =
      att.contentDisposition === "inline" || Boolean(att.related) || Boolean(contentId);

    // M1: Synthesize safe raster extension for filename-less inline images before magic-byte check
    let effectiveFilename = decodedFilename ? sanitizeFilename(decodedFilename) : "";
    if (!effectiveFilename || (isInline && !path.posix.extname(effectiveFilename))) {
      if (isInline && INLINE_RASTER_MIMES.has(mimeType)) {
        const ext = RASTER_MIME_EXTENSION_MAP[mimeType]!;
        const cidStem = contentId ? contentId.split("@")[0]?.replace(/[.]+/g, "_") : "";
        const stem = effectiveFilename || (cidStem ? sanitizeFilename(cidStem) : "inline-image");
        effectiveFilename = stem.toLowerCase().endsWith(ext) ? stem : `${stem}${ext}`;
      } else if (!effectiveFilename) {
        effectiveFilename = "attachment.bin";
      }
    }
    const safeFilename = sanitizeFilename(effectiveFilename);

    if (
      !parsedIcs &&
      (mimeType === "text/calendar" ||
        mimeType === "application/ics" ||
        safeFilename.toLowerCase().endsWith(".ics"))
    ) {
      const icsText = contentBuf.toString("utf8");
      parsedIcs = parseIcsCalendar(icsText);
    }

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

  // Fallback: detect inline text/calendar in parsed body or raw MIME part
  if (!parsedIcs) {
    if (textBody && /BEGIN:VCALENDAR/i.test(textBody)) {
      parsedIcs = parseIcsCalendar(textBody);
    }
    if (!parsedIcs) {
      const rawIcs = extractIcsFromRawMime(rawSource);
      if (rawIcs) {
        parsedIcs = parseIcsCalendar(rawIcs);
      }
    }
  }

  const messageId = parsed.messageId?.trim() || null;
  const inReplyTo = parsed.inReplyTo?.trim() || null;
  const referencesHeader = normalizeReferences(parsed.references);

  const threadId = computeDeterministicThreadId({
    messageId,
    inReplyTo,
    referencesHeader,
    subject,
  });

  return {
    messageId,
    inReplyTo,
    referencesHeader,
    threadId,
    subject,
    fromName: firstFrom?.name || "",
    fromAddress: firstFrom?.address || "",
    to,
    cc,
    dateMs: parsed.date ? parsed.date.getTime() : Date.now(),
    textBody,
    rawHtmlBody: rawHtml,
    snippet: buildSnippet(textBody, rawHtml),
    ics: parsedIcs,
    attachments: parsedAttachments,
  };
}
