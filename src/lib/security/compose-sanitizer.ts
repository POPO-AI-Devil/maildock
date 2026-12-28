import sanitizeHtml from "sanitize-html";
import {
  INLINE_RASTER_MIMES,
  RASTER_MIME_EXTENSION_MAP,
  isValidRasterImageMagicBytes,
  normalizeAttachmentMime,
  sanitizeFilename,
} from "./attachment-core";

export const MAX_INLINE_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MiB per inline cid image
export const MAX_INLINE_IMAGE_COUNT = 10;

export const COMPOSE_ALLOWED_TAGS: readonly string[] = [
  "p",
  "br",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "blockquote",
  "pre",
  "code",
  "ul",
  "ol",
  "li",
  "h1",
  "h2",
  "h3",
  "hr",
  "a",
  "img",
  "span",
  "div",
];

const NON_TEXT_DISCARD_TAGS = [
  "script",
  "style",
  "textarea",
  "option",
  "noscript",
  "iframe",
  "object",
  "embed",
  "svg",
  "math",
  "form",
  "input",
  "button",
  "select",
];

const SAFE_CID_VALUE_RE = /^[a-zA-Z0-9][a-zA-Z0-9._@+-]{0,127}$/;
const SAFE_DIMENSION_RE = /^\d{1,4}$/;
export const INLINE_CID_FILENAME_PREFIX_RE =
  /^__maildock_cid__([a-zA-Z0-9][a-zA-Z0-9_-]{0,95})__(.+)$/;

export interface SanitizeComposeHtmlOptions {
  /**
   * Optional allowlist of CIDs attached to this message.
   * When provided, any `cid:` image not present in the set is stripped.
   */
  allowedCids?: ReadonlySet<string>;
}

export interface InlineCidImageInput {
  cid: string;
  filename: string;
  mimeType: string;
  content: Buffer;
}

export interface ValidatedInlineCidImage {
  cid: string;
  safeFilename: string;
  normalizedMime: string;
  size: number;
  content: Buffer;
}

/**
 * Validates a Content-ID identifier (without the `cid:` prefix or angle brackets).
 */
export function normalizeAndValidateCid(rawCid: string | undefined | null): string | null {
  if (!rawCid) return null;
  const cleaned = rawCid.trim().replace(/^cid:/i, "").replace(/^<|>$/g, "").trim();
  if (!cleaned || cleaned.includes("..")) return null;
  if (!SAFE_CID_VALUE_RE.test(cleaned)) return null;
  return cleaned;
}

/**
 * Strictly validates an outbound link URL for `a[href]`.
 * Only allows `https:`, `http:`, and `mailto:` schemes (rejects `javascript:`, `data:`, etc.).
 */
export function sanitizeComposeHref(rawHref: string | undefined | null): string | null {
  if (!rawHref) return null;
  // Strip ASCII control characters and whitespace around URL
  const cleaned = rawHref.replace(/[\u0000-\u001f\u007f]+/g, "").trim();
  if (!cleaned) return null;

  if (/^mailto:/i.test(cleaned)) {
    const addrPart = cleaned.slice("mailto:".length).split("?")[0]?.trim() ?? "";
    if (!addrPart || /[\r\n\0<>]/.test(cleaned) || !addrPart.includes("@")) {
      return null;
    }
    return cleaned;
  }

  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Strictly sanitizes composed outbound HTML and HTML signatures.
 * - Allows only safe typography tags
 * - Strips `<script>`, `<iframe>`, `<object>`, `<embed>`, `<style>`, `<form>`, `<svg>`, and all `on*` handlers
 * - Restricts `a[href]` to `https:`, `http:`, `mailto:`
 * - Restricts `img[src]` strictly to valid `cid:` references (blocks remote trackers and `data:` URIs)
 */
export function sanitizeComposeHtml(
  rawHtml: string,
  options: SanitizeComposeHtmlOptions = {}
): string {
  if (!rawHtml || typeof rawHtml !== "string") return "";

  const allowedCidsLower = options.allowedCids
    ? new Set(Array.from(options.allowedCids).map((c) => c.toLowerCase()))
    : null;

  const isAllowedImgSrc = (rawSrc: string | undefined): string | null => {
    if (!rawSrc) return null;
    const trimmed = rawSrc.replace(/[\u0000-\u001f\u007f]+/g, "").trim();
    if (!/^cid:/i.test(trimmed)) return null;
    const cid = normalizeAndValidateCid(trimmed);
    if (!cid) return null;
    if (allowedCidsLower && !allowedCidsLower.has(cid.toLowerCase())) {
      return null;
    }
    return `cid:${cid}`;
  };

  return sanitizeHtml(rawHtml, {
    allowedTags: [...COMPOSE_ALLOWED_TAGS],
    allowedAttributes: {
      a: ["href", "title", "target", "rel"],
      img: ["src", "alt", "title", "width", "height"],
    },
    allowedSchemes: ["http", "https", "mailto"],
    allowedSchemesByTag: {
      a: ["http", "https", "mailto"],
      img: ["cid"],
    },
    allowProtocolRelative: false,
    disallowedTagsMode: "discard",
    nonTextTags: NON_TEXT_DISCARD_TAGS,
    transformTags: {
      a: (_tagName, attribs) => {
        const safeHref = sanitizeComposeHref(attribs.href);
        const nextAttribs: Record<string, string> = {};
        if (safeHref) {
          nextAttribs.href = safeHref;
          nextAttribs.target = "_blank";
          nextAttribs.rel = "noopener noreferrer nofollow";
        }
        if (attribs.title) {
          nextAttribs.title = attribs.title.slice(0, 200);
        }
        return {
          tagName: "a",
          attribs: nextAttribs,
        };
      },
      img: (_tagName, attribs) => {
        const safeSrc = isAllowedImgSrc(attribs.src);
        if (!safeSrc) {
          return {
            tagName: "img",
            attribs: {},
          };
        }
        const nextAttribs: Record<string, string> = {
          src: safeSrc,
        };
        if (attribs.alt) nextAttribs.alt = attribs.alt.slice(0, 200);
        if (attribs.title) nextAttribs.title = attribs.title.slice(0, 200);
        if (attribs.width && SAFE_DIMENSION_RE.test(attribs.width)) {
          nextAttribs.width = attribs.width;
        }
        if (attribs.height && SAFE_DIMENSION_RE.test(attribs.height)) {
          nextAttribs.height = attribs.height;
        }
        return {
          tagName: "img",
          attribs: nextAttribs,
        };
      },
    },
    exclusiveFilter: (frame) => {
      if (frame.tag === "img") {
        return !isAllowedImgSrc(frame.attribs.src);
      }
      return false;
    },
  }).trim();
}

/**
 * Extracts deduplicated `cid` identifiers referenced by `<img src="cid:...">` in HTML.
 */
export function extractReferencedCids(html: string): string[] {
  if (!html) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  const imgSrcRe = /<img\b[^>]*\bsrc\s*=\s*(?:"cid:([^"]+)"|'cid:([^']+)')/gi;
  let match: RegExpExecArray | null;
  while ((match = imgSrcRe.exec(html)) !== null) {
    const candidate = normalizeAndValidateCid(match[1] ?? match[2] ?? "");
    if (candidate && !seen.has(candidate.toLowerCase())) {
      seen.add(candidate.toLowerCase());
      out.push(candidate);
    }
  }
  return out;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number(dec);
      if (!Number.isFinite(code) || code < 32 || code > 0x10ffff) return "";
      try {
        return String.fromCodePoint(code);
      } catch {
        return "";
      }
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      const code = parseInt(hex, 16);
      if (!Number.isFinite(code) || code < 32 || code > 0x10ffff) return "";
      try {
        return String.fromCodePoint(code);
      } catch {
        return "";
      }
    });
}

/**
 * Converts HTML into a clean plain-text fallback for MIME `multipart/alternative` emails.
 */
export function htmlToPlainTextFallback(rawHtml: string): string {
  if (!rawHtml || typeof rawHtml !== "string") return "";

  // First sanitize to strip script/style/iframe/svg/event handlers completely
  const safe = sanitizeComposeHtml(rawHtml);
  if (!safe) return "";

  const withBreaks = safe
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<hr\s*\/?>/gi, "\n---\n")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<\/(p|div|h1|h2|h3|blockquote|pre|ul|ol|li)>/gi, "\n")
    .replace(/<img\b[^>]*\balt\s*=\s*"([^"]*)"[^>]*>/gi, (_m, alt: string) =>
      alt.trim() ? `[${alt.trim()}]` : ""
    )
    .replace(/<[^>]+>/g, "");

  return decodeHtmlEntities(withBreaks)
    .replace(/\r\n|\r/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Safely appends a sanitized account HTML signature onto a sanitized compose HTML body,
 * avoiding duplicate signature insertion.
 */
export function appendSanitizedSignatureHtml(
  rawBodyHtml: string,
  rawSignatureHtml: string | null | undefined,
  options: SanitizeComposeHtmlOptions = {}
): string {
  const safeBody = sanitizeComposeHtml(rawBodyHtml, options);
  const safeSig = rawSignatureHtml ? sanitizeComposeHtml(rawSignatureHtml) : "";
  if (!safeSig) return safeBody;
  if (!safeBody) return safeSig;

  // Avoid duplicate append when the body already includes the exact sanitized signature
  if (safeBody.includes(safeSig)) {
    return safeBody;
  }

  return `${safeBody}<hr /><div>${safeSig}</div>`;
}

/**
 * Validates an inline `cid:` raster image (PNG, JPEG, WebP, GIF) by CID format, MIME allowlist,
 * magic-byte header verification, and size limit.
 */
export function validateInlineCidImage(input: InlineCidImageInput): ValidatedInlineCidImage {
  const cid = normalizeAndValidateCid(input.cid);
  if (!cid) {
    throw new Error("内联图片 CID 格式无效。");
  }

  const normalizedMime = normalizeAttachmentMime(input.mimeType);
  if (!INLINE_RASTER_MIMES.has(normalizedMime)) {
    throw new Error(
      `内联图片仅支持 PNG、JPEG、WebP 或 GIF 格式（收到：${normalizedMime}）。`
    );
  }

  if (!Buffer.isBuffer(input.content) || input.content.length <= 0) {
    throw new Error("内联图片内容为空。");
  }

  if (input.content.length > MAX_INLINE_IMAGE_BYTES) {
    throw new Error(
      `内联图片 ${input.filename || cid} 超过单张 ${Math.round(
        MAX_INLINE_IMAGE_BYTES / (1024 * 1024)
      )}MB 限制。`
    );
  }

  if (!isValidRasterImageMagicBytes(normalizedMime, input.content)) {
    throw new Error("内联图片文件头魔数校验未通过（可能为伪装格式或损坏图片）。");
  }

  const ext = RASTER_MIME_EXTENSION_MAP[normalizedMime] ?? ".png";
  let safeFilename = sanitizeFilename(input.filename || `${cid}${ext}`);
  if (!safeFilename.toLowerCase().endsWith(ext) && !(ext === ".jpg" && safeFilename.toLowerCase().endsWith(".jpeg"))) {
    safeFilename = `${safeFilename}${ext}`;
  }

  return {
    cid,
    safeFilename,
    normalizedMime,
    size: input.content.length,
    content: input.content,
  };
}

/**
 * Validates a batch of inline `cid:` images (count, unique CIDs, magic bytes, individual & total size).
 */
export function validateInlineCidImagesBatch(
  items: InlineCidImageInput[],
  maxTotalBytes: number
): ValidatedInlineCidImage[] {
  if (items.length > MAX_INLINE_IMAGE_COUNT) {
    throw new Error(`单封邮件最多允许插入 ${MAX_INLINE_IMAGE_COUNT} 张行内图片。`);
  }

  const seenCids = new Set<string>();
  const validated: ValidatedInlineCidImage[] = [];
  let totalBytes = 0;

  for (const item of items) {
    const res = validateInlineCidImage(item);
    const key = res.cid.toLowerCase();
    if (seenCids.has(key)) {
      throw new Error(`存在重复的内联图片 CID：${res.cid}`);
    }
    seenCids.add(key);
    totalBytes += res.size;
    if (totalBytes > maxTotalBytes) {
      throw new Error("行内图片与附件总大小超出限制。");
    }
    validated.push(res);
  }

  return validated;
}

/**
 * Encodes an inline image filename for multipart upload fallback via `/api/messages/send`.
 */
export function encodeInlineCidUploadFilename(cid: string, filename: string): string {
  const safeCid = normalizeAndValidateCid(cid);
  const safeName = sanitizeFilename(filename);
  if (!safeCid) return safeName;
  return `__maildock_cid__${safeCid}__${safeName}`;
}
