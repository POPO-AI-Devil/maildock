import { NextRequest, NextResponse } from "next/server";
import { listMessages, type MessageGroupBy } from "@/lib/mail/message-service";
import { guardReadRequest } from "@/lib/security/http-guard";

const STRICT_ISO_DATE_RE =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i;

const ALLOWED_QUERY_FOLDERS = new Set([
  "inbox",
  "sent",
  "drafts",
  "archive",
  "trash",
  "junk",
  "starred",
  "snoozed",
  "all",
]);

function parseStrictNonNegInt(raw: string | null, defaultValue: number): number | null {
  if (raw === null || raw === "") return defaultValue;
  if (!/^\d+$/.test(raw)) return null;
  const num = Number(raw);
  return Number.isSafeInteger(num) ? num : null;
}

function parseDateParamMs(raw: string | null, isEndOfDay: boolean): number | undefined | null {
  if (raw === null || raw === "") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  if (/^\d+$/.test(trimmed)) {
    const num = Number(trimmed);
    return Number.isSafeInteger(num) && num >= 0 ? num : null;
  }

  const m = STRICT_ISO_DATE_RE.exec(trimmed);
  if (!m) return null;

  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const checkDate = new Date(Date.UTC(year, month - 1, day));
  if (
    checkDate.getUTCFullYear() !== year ||
    checkDate.getUTCMonth() !== month - 1 ||
    checkDate.getUTCDate() !== day
  ) {
    return null;
  }

  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) return null;
  if (isEndOfDay && /^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return parsed + 86_400_000 - 1;
  }
  return parsed;
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const denied = guardReadRequest(req);
  if (denied) return denied;

  const url = new URL(req.url);
  const query = url.searchParams.get("q") ?? undefined;
  if (query !== undefined && query.length > 500) {
    return NextResponse.json({ error: "搜索关键词长度不能超过 500 字符" }, { status: 400 });
  }

  const limit = parseStrictNonNegInt(url.searchParams.get("limit"), 50);
  const offset = parseStrictNonNegInt(url.searchParams.get("offset"), 0);
  if (limit === null || limit < 1 || limit > 100 || offset === null || offset < 0) {
    return NextResponse.json({ error: "分页参数 limit 或 offset 无效" }, { status: 400 });
  }

  const rawGroupBy = url.searchParams.get("groupBy");
  let groupBy: MessageGroupBy = "message";
  if (rawGroupBy !== null && rawGroupBy !== "") {
    if (rawGroupBy !== "message" && rawGroupBy !== "thread") {
      return NextResponse.json({ error: "groupBy 仅支持 thread 或 message" }, { status: 400 });
    }
    groupBy = rawGroupBy;
  }

  const accountId = url.searchParams.get("accountId")?.trim() || undefined;
  if (accountId && accountId.length > 128) {
    return NextResponse.json({ error: "账号标识参数长度超出限制" }, { status: 400 });
  }

  const rawFolder = url.searchParams.get("folder")?.trim() || undefined;
  if (rawFolder && rawFolder.length > 64) {
    return NextResponse.json({ error: "文件夹参数长度超出限制" }, { status: 400 });
  }
  const folder = rawFolder ? rawFolder.toLowerCase() : undefined;
  if (folder && !ALLOWED_QUERY_FOLDERS.has(folder)) {
    return NextResponse.json({ error: "不支持的文件夹参数" }, { status: 400 });
  }

  const from = url.searchParams.get("from")?.trim() || undefined;
  if (from && from.length > 254) {
    return NextResponse.json({ error: "发件人筛选条件过长" }, { status: 400 });
  }

  const dateFrom = parseDateParamMs(url.searchParams.get("dateFrom"), false);
  const dateTo = parseDateParamMs(url.searchParams.get("dateTo"), true);
  if (dateFrom === null || dateTo === null) {
    return NextResponse.json({ error: "日期筛选参数 dateFrom 或 dateTo 格式无效" }, { status: 400 });
  }

  const customFolder = url.searchParams.get("customFolder")?.trim() || undefined;
  if (customFolder && customFolder.length > 120) {
    return NextResponse.json({ error: "自定义文件夹参数长度超出限制" }, { status: 400 });
  }

  const unreadOnly = url.searchParams.get("unread") === "1";
  const starredOnly = url.searchParams.get("starred") === "1";
  const hasAttachments = url.searchParams.get("attachments") === "1";

  try {
    const data = listMessages({
      query,
      accountId,
      folder,
      unreadOnly,
      starredOnly,
      hasAttachments,
      from,
      dateFrom,
      dateTo,
      customFolder,
      groupBy,
      limit,
      offset,
    });

    return NextResponse.json(data);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "查询邮件失败";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
