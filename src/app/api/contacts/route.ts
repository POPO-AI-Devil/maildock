import { NextRequest, NextResponse } from "next/server";
import { searchContacts } from "@/lib/mail/contact-service";
import { guardReadRequest } from "@/lib/security/http-guard";

function parseStrictPositiveInt(
  raw: string | null,
  defaultValue: number,
  min: number,
  max: number
): number | null {
  if (raw === null || raw === "") return defaultValue;
  if (!/^\d+$/.test(raw)) return null;
  const num = Number(raw);
  if (!Number.isSafeInteger(num) || num < min || num > max) return null;
  return num;
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const denied = guardReadRequest(req);
  if (denied) return denied;

  const url = new URL(req.url);
  const q = url.searchParams.get("q") ?? "";
  if (q.length > 200) {
    return NextResponse.json(
      { error: "联系人搜索关键词长度不能超过 200 字符" },
      { status: 400 }
    );
  }

  const limit = parseStrictPositiveInt(url.searchParams.get("limit"), 20, 1, 50);
  if (limit === null) {
    return NextResponse.json({ error: "分页参数 limit 无效（需为 1~50）" }, { status: 400 });
  }

  const accountId = url.searchParams.get("accountId") ?? undefined;
  if (accountId && accountId.length > 128) {
    return NextResponse.json({ error: "账号参数无效" }, { status: 400 });
  }

  try {
    const items = searchContacts({
      query: q,
      accountId: accountId || undefined,
      limit,
    });
    return NextResponse.json({ contacts: items });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "查询联系人失败";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
