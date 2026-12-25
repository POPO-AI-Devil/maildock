export const MAX_CUSTOM_FOLDER_NAME_LENGTH = 64;

const RESERVED_FOLDER_NAMES = new Set([
  "inbox",
  "sent",
  "drafts",
  "trash",
  "junk",
  "spam",
  "starred",
  "archive",
  "snoozed",
  "all",
]);

const FORBIDDEN_FOLDER_CHARS_RE = /[\u0000-\u001f\u007f\/\\<>:"'|?*`]/;

export function validateCustomFolderName(raw: string): string {
  if (typeof raw !== "string") {
    throw new Error("文件夹名称格式无效。");
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("文件夹名称不能为空。");
  }
  if (trimmed.length > MAX_CUSTOM_FOLDER_NAME_LENGTH) {
    throw new Error(`文件夹名称长度不能超过 ${MAX_CUSTOM_FOLDER_NAME_LENGTH} 个字符。`);
  }
  if (FORBIDDEN_FOLDER_CHARS_RE.test(trimmed)) {
    throw new Error("文件夹名称包含非法路径或控制字符。");
  }
  if (trimmed.includes("..") || trimmed.startsWith(".") || trimmed.endsWith(".")) {
    throw new Error("文件夹名称不能包含路径穿越符或以点号开头/结尾。");
  }
  if (RESERVED_FOLDER_NAMES.has(trimmed.toLowerCase())) {
    throw new Error(`“${trimmed}” 为系统保留文件夹名称，请使用其他名称。`);
  }
  return trimmed;
}
