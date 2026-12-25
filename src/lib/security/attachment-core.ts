export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MiB per file
export const MAX_TOTAL_ATTACHMENTS_BYTES = 25 * 1024 * 1024; // 25 MiB per message
export const MAX_ATTACHMENT_COUNT = 10;

export const DANGEROUS_EXTENSIONS = new Set([
  ".exe",
  ".bat",
  ".cmd",
  ".com",
  ".msi",
  ".scr",
  ".pif",
  ".vbs",
  ".vbe",
  ".js",
  ".jse",
  ".mjs",
  ".cjs",
  ".wsf",
  ".wsh",
  ".ps1",
  ".psm1",
  ".psd1",
  ".sh",
  ".bash",
  ".zsh",
  ".csh",
  ".app",
  ".dmg",
  ".pkg",
  ".deb",
  ".rpm",
  ".jar",
  ".war",
  ".ear",
  ".class",
  ".dll",
  ".so",
  ".dylib",
  ".sys",
  ".drv",
  ".hta",
  ".html",
  ".htm",
  ".xhtml",
  ".svg",
  ".svgz",
  ".xml",
  ".xsl",
  ".xslt",
  ".lnk",
  ".reg",
  ".iso",
  ".img",
  ".cpl",
  ".inf",
  ".msc",
  ".gadget",
  ".action",
  ".command",
  ".workflow",
]);

export const DANGEROUS_MIME_TYPES = new Set([
  "text/html",
  "application/xhtml+xml",
  "image/svg+xml",
  "application/javascript",
  "text/javascript",
  "application/x-javascript",
  "application/x-msdownload",
  "application/x-msdos-program",
  "application/x-sh",
  "application/x-shellscript",
  "application/x-executable",
  "application/x-dosexec",
  "application/java-archive",
  "application/hta",
  "text/xml",
  "application/xml",
]);

export const ALLOWED_EXTENSION_MIMES: Record<string, Set<string>> = {
  ".pdf": new Set(["application/pdf", "application/octet-stream"]),
  ".txt": new Set(["text/plain", "application/octet-stream"]),
  ".ics": new Set(["text/calendar", "application/ics", "text/plain", "application/octet-stream"]),
  ".md": new Set(["text/markdown", "text/plain", "application/octet-stream"]),
  ".csv": new Set([
    "text/csv",
    "text/plain",
    "application/vnd.ms-excel",
    "application/octet-stream",
  ]),
  ".tsv": new Set(["text/tab-separated-values", "text/plain", "application/octet-stream"]),
  ".json": new Set(["application/json", "text/plain", "application/octet-stream"]),
  ".rtf": new Set(["application/rtf", "text/rtf", "application/octet-stream"]),
  ".doc": new Set(["application/msword", "application/octet-stream"]),
  ".docx": new Set([
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/octet-stream",
  ]),
  ".xls": new Set(["application/vnd.ms-excel", "application/octet-stream"]),
  ".xlsx": new Set([
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/octet-stream",
  ]),
  ".ppt": new Set(["application/vnd.ms-powerpoint", "application/octet-stream"]),
  ".pptx": new Set([
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "application/octet-stream",
  ]),
  ".odt": new Set(["application/vnd.oasis.opendocument.text", "application/octet-stream"]),
  ".ods": new Set(["application/vnd.oasis.opendocument.spreadsheet", "application/octet-stream"]),
  ".odp": new Set(["application/vnd.oasis.opendocument.presentation", "application/octet-stream"]),
  ".png": new Set(["image/png", "application/octet-stream"]),
  ".jpg": new Set(["image/jpeg", "image/pjpeg", "application/octet-stream"]),
  ".jpeg": new Set(["image/jpeg", "image/pjpeg", "application/octet-stream"]),
  ".gif": new Set(["image/gif", "application/octet-stream"]),
  ".webp": new Set(["image/webp", "application/octet-stream"]),
  ".bmp": new Set(["image/bmp", "image/x-ms-bmp", "application/octet-stream"]),
  ".zip": new Set(["application/zip", "application/x-zip-compressed", "application/octet-stream"]),
  ".gz": new Set(["application/gzip", "application/x-gzip", "application/octet-stream"]),
  ".tar": new Set(["application/x-tar", "application/octet-stream"]),
};

export const INLINE_RASTER_MIMES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

export const RASTER_MIME_EXTENSION_MAP: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/gif": ".gif",
  "image/webp": ".webp",
};

export function normalizeAttachmentMime(rawMime: string | undefined | null): string {
  const base = (rawMime || "application/octet-stream").split(";")[0]!.trim().toLowerCase();
  if (base === "image/jpg" || base === "image/pjpeg") {
    return "image/jpeg";
  }
  return base;
}

export function isValidRasterImageMagicBytes(mimeType: string, content: Uint8Array): boolean {
  const normalized = normalizeAttachmentMime(mimeType);
  const ext = RASTER_MIME_EXTENSION_MAP[normalized];
  if (!ext) return false;
  return checkMagicBytes(ext, content);
}

export const PREVIEWABLE_ATTACHMENT_MIMES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

function posixBasename(rawPath: string): string {
  const normalized = rawPath.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

function posixExtname(filename: string): string {
  const dot = filename.lastIndexOf(".");
  if (dot <= 0) return "";
  return filename.slice(dot);
}

function readAsciiSlice(content: Uint8Array, start: number, end: number): string {
  let out = "";
  const limit = Math.min(end, content.length);
  for (let i = start; i < limit; i++) {
    out += String.fromCharCode(content[i]!);
  }
  return out;
}

export function sanitizeFilename(rawName: string | undefined | null): string {
  const base = posixBasename(rawName || "attachment")
    .replace(/[\u0000-\u001f\u007f"<>|:*?]/g, "_")
    .replace(/^\.+/, "")
    .trim();

  if (!base) return "attachment.bin";
  if (base.length <= 160) return base;
  const ext = posixExtname(base).slice(0, 16);
  const stem = base.slice(0, 160 - ext.length);
  return `${stem}${ext}`;
}

function hasDangerousIntermediateExtension(filename: string): boolean {
  const parts = filename.toLowerCase().split(".");
  if (parts.length < 2) return false;
  for (let i = 1; i < parts.length; i++) {
    const ext = `.${parts[i]}`;
    if (DANGEROUS_EXTENSIONS.has(ext)) return true;
  }
  return false;
}

export function checkMagicBytes(ext: string, content: Uint8Array): boolean {
  if (content.length < 4) return false;
  if (ext === ".png") {
    return (
      content.length >= 8 &&
      content[0] === 0x89 &&
      content[1] === 0x50 &&
      content[2] === 0x4e &&
      content[3] === 0x47
    );
  }
  if (ext === ".jpg" || ext === ".jpeg") {
    return content[0] === 0xff && content[1] === 0xd8 && content[2] === 0xff;
  }
  if (ext === ".gif") {
    const header = readAsciiSlice(content, 0, 6);
    return header === "GIF87a" || header === "GIF89a";
  }
  if (ext === ".webp") {
    return (
      content.length >= 12 &&
      readAsciiSlice(content, 0, 4) === "RIFF" &&
      readAsciiSlice(content, 8, 12) === "WEBP"
    );
  }
  if (ext === ".pdf") {
    return readAsciiSlice(content, 0, 5) === "%PDF-";
  }
  // Block Windows PE executables disguised with safe extensions (MZ header)
  if (content[0] === 0x4d && content[1] === 0x5a) {
    return false;
  }
  // Block ELF executables
  if (content[0] === 0x7f && content[1] === 0x45 && content[2] === 0x4c && content[3] === 0x46) {
    return false;
  }
  return true;
}

export function checkMagicBytesForMime(mimeType: string, content: Uint8Array): boolean {
  const normalized = mimeType.split(";")[0]!.trim().toLowerCase();
  if (normalized === "application/pdf") return checkMagicBytes(".pdf", content);
  if (normalized === "image/png") return checkMagicBytes(".png", content);
  if (normalized === "image/jpeg") return checkMagicBytes(".jpg", content);
  if (normalized === "image/webp") return checkMagicBytes(".webp", content);
  if (normalized === "image/gif") return checkMagicBytes(".gif", content);
  return false;
}

export interface AttachmentValidationInput {
  filename: string;
  mimeType: string;
  size: number;
  content?: Uint8Array;
}

export interface AttachmentValidationResult {
  allowed: boolean;
  safeFilename: string;
  normalizedMime: string;
  reason?: string;
}

export function validateAttachmentPolicy(
  input: AttachmentValidationInput
): AttachmentValidationResult {
  const safeFilename = sanitizeFilename(input.filename);
  const normalizedMime = normalizeAttachmentMime(input.mimeType);
  const ext = posixExtname(safeFilename).toLowerCase();

  if (input.size <= 0) {
    return {
      allowed: false,
      safeFilename,
      normalizedMime,
      reason: "附件大小无效或为空文件。",
    };
  }

  if (input.size > MAX_ATTACHMENT_BYTES) {
    return {
      allowed: false,
      safeFilename,
      normalizedMime,
      reason: `附件超过单文件 ${Math.round(MAX_ATTACHMENT_BYTES / (1024 * 1024))}MB 限制。`,
    };
  }

  if (DANGEROUS_MIME_TYPES.has(normalizedMime)) {
    return {
      allowed: false,
      safeFilename,
      normalizedMime,
      reason: `禁止高风险 MIME 类型（${normalizedMime}）。`,
    };
  }

  if (!ext || DANGEROUS_EXTENSIONS.has(ext) || hasDangerousIntermediateExtension(safeFilename)) {
    return {
      allowed: false,
      safeFilename,
      normalizedMime,
      reason: `禁止高风险或未知扩展名（${ext || "无扩展名"}）。`,
    };
  }

  const allowedMimes = ALLOWED_EXTENSION_MIMES[ext];
  if (!allowedMimes) {
    return {
      allowed: false,
      safeFilename,
      normalizedMime,
      reason: `不支持的附件类型（${ext}），仅允许文档、安全图片与常见归档格式。`,
    };
  }

  if (!allowedMimes.has(normalizedMime)) {
    return {
      allowed: false,
      safeFilename,
      normalizedMime,
      reason: `附件扩展名 ${ext} 与声明类型 ${normalizedMime} 不匹配。`,
    };
  }

  if (input.content && !checkMagicBytes(ext, input.content)) {
    return {
      allowed: false,
      safeFilename,
      normalizedMime,
      reason: "附件文件头特征校验未通过（可能为伪装格式或可执行程序）。",
    };
  }

  return {
    allowed: true,
    safeFilename,
    normalizedMime,
  };
}

export function validateBatchAttachments(items: AttachmentValidationInput[]): {
  ok: boolean;
  error?: string;
  items: AttachmentValidationResult[];
} {
  if (items.length > MAX_ATTACHMENT_COUNT) {
    return { ok: false, error: `单封邮件最多允许 ${MAX_ATTACHMENT_COUNT} 个附件。`, items: [] };
  }
  let totalBytes = 0;
  const results: AttachmentValidationResult[] = [];
  for (const item of items) {
    totalBytes += item.size;
    const res = validateAttachmentPolicy(item);
    if (!res.allowed) {
      return { ok: false, error: `${res.safeFilename}: ${res.reason}`, items: [] };
    }
    results.push(res);
  }
  if (totalBytes > MAX_TOTAL_ATTACHMENTS_BYTES) {
    return {
      ok: false,
      error: `所有附件总大小超过 ${Math.round(MAX_TOTAL_ATTACHMENTS_BYTES / (1024 * 1024))}MB 限制。`,
      items: [],
    };
  }
  return { ok: true, items: results };
}

export type AttachmentPreviewKind = "pdf" | "image";

export function getCanonicalPreviewMime(mimeType: string, filename?: string): string | null {
  const baseMime = (mimeType || "").split(";")[0]!.trim().toLowerCase();
  const normalized =
    baseMime === "image/jpg" || baseMime === "image/pjpeg" ? "image/jpeg" : baseMime;

  if (DANGEROUS_MIME_TYPES.has(normalized)) {
    return null;
  }

  let ext = "";
  if (filename !== undefined) {
    const safeName = sanitizeFilename(filename);
    ext = posixExtname(safeName).toLowerCase();
    if (DANGEROUS_EXTENSIONS.has(ext) || hasDangerousIntermediateExtension(safeName)) {
      return null;
    }
  }

  let candidateMime = normalized;
  if (normalized === "application/octet-stream" && ext) {
    if (ext === ".pdf") candidateMime = "application/pdf";
    else if (ext === ".png") candidateMime = "image/png";
    else if (ext === ".jpg" || ext === ".jpeg") candidateMime = "image/jpeg";
    else if (ext === ".webp") candidateMime = "image/webp";
    else if (ext === ".gif") candidateMime = "image/gif";
  }

  if (!PREVIEWABLE_ATTACHMENT_MIMES.has(candidateMime)) {
    return null;
  }
  return candidateMime;
}

export function getPreviewKind(
  mimeType: string,
  filename?: string
): AttachmentPreviewKind | null {
  const canonical = getCanonicalPreviewMime(mimeType, filename);
  if (!canonical) return null;
  return canonical === "application/pdf" ? "pdf" : "image";
}

export function isPreviewableAttachmentMime(mimeType: string, filename?: string): boolean {
  return getCanonicalPreviewMime(mimeType, filename) !== null;
}

export function resolveSafePreviewMime(
  rawMime: string,
  filename: string,
  content: Uint8Array
): string | null {
  const candidateMime = getCanonicalPreviewMime(rawMime, filename);
  if (!candidateMime) {
    return null;
  }

  if (!checkMagicBytesForMime(candidateMime, content)) {
    return null;
  }

  return candidateMime;
}
