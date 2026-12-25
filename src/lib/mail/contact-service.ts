import crypto from "node:crypto";
import { desc, eq, sql } from "drizzle-orm";
import { getDbContext } from "@/db";
import { contacts, messages } from "@/db/schema";
import type { ContactRecord } from "@/lib/v2-types";

export type ContactAddressInput =
  | string
  | {
      email?: string | null;
      address?: string | null;
      name?: string | null;
      displayName?: string | null;
    };

const EMAIL_VALID_RE = /^[^\s@<>()[\]\\,;:\r\n]+@[^\s@<>()[\]\\,;:\r\n]+\.[^\s@<>()[\]\\,;:\r\n]+$/;
const EMAIL_LOOSE_RE = /^[^\s@<>()[\]\\,;:\r\n]+@[^\s@<>()[\]\\,;:\r\n]+$/;
const CONTROL_CHARS_RE = /[\r\n\0]/g;

function cleanDisplayName(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw.replace(CONTROL_CHARS_RE, " ").replace(/["<>]/g, "").trim().slice(0, 120);
}

function parseContactInput(
  item: ContactAddressInput,
  allowLocalDomain: boolean
): { email: string; displayName: string } | null {
  let rawEmail = "";
  let rawName = "";

  if (typeof item === "string") {
    const trimmed = item.trim();
    if (!trimmed || CONTROL_CHARS_RE.test(trimmed)) return null;
    const angleMatch = trimmed.match(/^(.*?)<([^<>]+)>$/);
    if (angleMatch) {
      rawName = angleMatch[1] ?? "";
      rawEmail = angleMatch[2] ?? "";
    } else {
      rawEmail = trimmed;
    }
  } else if (item && typeof item === "object") {
    rawEmail = item.email ?? item.address ?? "";
    rawName = item.displayName ?? item.name ?? "";
  }

  const email = rawEmail.trim().toLowerCase();
  if (!email || email.length > 254 || CONTROL_CHARS_RE.test(email)) return null;
  const matcher = allowLocalDomain ? EMAIL_LOOSE_RE : EMAIL_VALID_RE;
  if (!matcher.test(email)) return null;

  return {
    email,
    displayName: cleanDisplayName(rawName),
  };
}

function escapeSqlLike(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function toContactRecord(row: typeof contacts.$inferSelect): ContactRecord {
  return {
    id: row.id,
    email: row.email,
    displayName: row.displayName,
    accountId: row.accountId,
    hitCount: row.hitCount,
    lastUsedAt: row.lastUsedAt,
    createdAt: row.createdAt,
  };
}

export function upsertContactsFromAddresses(
  entries: ContactAddressInput[],
  options: {
    accountId?: string | null;
    incrementHit?: number;
    usedAt?: number;
    allowLocalDomain?: boolean;
  } = {}
): number {
  const allowLocalDomain = Boolean(
    options.allowLocalDomain || process.env.MAILDOCK_ALLOW_LOCAL_MOCK_MAIL === "1"
  );
  const inc = Math.max(1, Math.floor(options.incrementHit ?? 1));
  const usedAt = options.usedAt ?? Date.now();
  const accountId = options.accountId ?? null;

  const aggregated = new Map<string, { displayName: string; hits: number }>();
  for (const item of entries) {
    const parsed = parseContactInput(item, allowLocalDomain);
    if (!parsed) continue;
    const prev = aggregated.get(parsed.email);
    if (prev) {
      prev.hits += inc;
      if (!prev.displayName && parsed.displayName) {
        prev.displayName = parsed.displayName;
      }
    } else {
      aggregated.set(parsed.email, {
        displayName: parsed.displayName,
        hits: inc,
      });
    }
  }

  if (aggregated.size === 0) return 0;

  const ctx = getDbContext();
  const now = Date.now();
  const stmt = ctx.sqlite.prepare(`
    INSERT INTO contacts (id, email, display_name, account_id, hit_count, last_used_at, created_at)
    VALUES (@id, @email, @displayName, @accountId, @hitCount, @lastUsedAt, @createdAt)
    ON CONFLICT(email) DO UPDATE SET
      hit_count = contacts.hit_count + excluded.hit_count,
      last_used_at = MAX(contacts.last_used_at, excluded.last_used_at),
      display_name = CASE
        WHEN excluded.display_name != '' THEN excluded.display_name
        ELSE contacts.display_name
      END,
      account_id = COALESCE(contacts.account_id, excluded.account_id)
  `);

  ctx.sqlite.transaction(() => {
    for (const [email, info] of aggregated) {
      stmt.run({
        id: crypto.randomUUID(),
        email,
        displayName: info.displayName,
        accountId,
        hitCount: info.hits,
        lastUsedAt: usedAt,
        createdAt: now,
      });
    }
  })();

  return aggregated.size;
}

function safeParseAddressArray(rawJson: string): Array<{ name?: string; address?: string }> {
  try {
    const parsed = JSON.parse(rawJson);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function backfillContactsFromMessages(): number {
  const ctx = getDbContext();
  const allowLocalDomain = process.env.MAILDOCK_ALLOW_LOCAL_MOCK_MAIL === "1";

  const rows = ctx.db
    .select({
      accountId: messages.accountId,
      fromName: messages.fromName,
      fromAddress: messages.fromAddress,
      toJson: messages.toJson,
      ccJson: messages.ccJson,
      dateMs: messages.dateMs,
    })
    .from(messages)
    .orderBy(desc(messages.dateMs))
    .limit(2000)
    .all();

  if (rows.length === 0) return 0;

  const aggregated = new Map<
    string,
    { displayName: string; hitCount: number; lastUsedAt: number; accountId: string | null }
  >();

  const recordHit = (
    input: ContactAddressInput,
    accountId: string | null,
    dateMs: number
  ) => {
    const parsed = parseContactInput(input, allowLocalDomain);
    if (!parsed) return;
    const prev = aggregated.get(parsed.email);
    if (prev) {
      prev.hitCount += 1;
      if (dateMs > prev.lastUsedAt) {
        prev.lastUsedAt = dateMs;
        if (parsed.displayName) prev.displayName = parsed.displayName;
      } else if (!prev.displayName && parsed.displayName) {
        prev.displayName = parsed.displayName;
      }
    } else {
      aggregated.set(parsed.email, {
        displayName: parsed.displayName,
        hitCount: 1,
        lastUsedAt: dateMs,
        accountId,
      });
    }
  };

  for (const row of rows) {
    if (row.fromAddress) {
      recordHit({ address: row.fromAddress, name: row.fromName }, row.accountId, row.dateMs);
    }
    for (const entry of safeParseAddressArray(row.toJson)) {
      recordHit(entry, row.accountId, row.dateMs);
    }
    for (const entry of safeParseAddressArray(row.ccJson)) {
      recordHit(entry, row.accountId, row.dateMs);
    }
  }

  if (aggregated.size === 0) return 0;

  const now = Date.now();
  const stmt = ctx.sqlite.prepare(`
    INSERT INTO contacts (id, email, display_name, account_id, hit_count, last_used_at, created_at)
    VALUES (@id, @email, @displayName, @accountId, @hitCount, @lastUsedAt, @createdAt)
    ON CONFLICT(email) DO UPDATE SET
      hit_count = contacts.hit_count + excluded.hit_count,
      last_used_at = MAX(contacts.last_used_at, excluded.last_used_at),
      display_name = CASE
        WHEN excluded.display_name != '' THEN excluded.display_name
        ELSE contacts.display_name
      END
  `);

  ctx.sqlite.transaction(() => {
    for (const [email, info] of aggregated) {
      stmt.run({
        id: crypto.randomUUID(),
        email,
        displayName: info.displayName,
        accountId: info.accountId,
        hitCount: info.hitCount,
        lastUsedAt: info.lastUsedAt,
        createdAt: now,
      });
    }
  })();

  return aggregated.size;
}

export function searchContacts(
  params: {
    query?: string;
    accountId?: string;
    limit?: number;
  } = {}
): ContactRecord[] {
  const ctx = getDbContext();
  const existingCount = ctx.db
    .select({ cnt: sql<number>`COUNT(*)` })
    .from(contacts)
    .get();

  if (Number(existingCount?.cnt ?? 0) === 0) {
    backfillContactsFromMessages();
  }

  const limit = Math.min(Math.max(params.limit ?? 20, 1), 50);
  const rawQuery = (params.query ?? "").trim();
  if (rawQuery.length > 200) {
    throw new Error("联系人搜索关键词不能超过 200 字符。");
  }

  const whereParts: string[] = [];
  const bindParams: Record<string, string | number> = { limit };

  if (params.accountId) {
    whereParts.push("account_id = @accountId");
    bindParams.accountId = params.accountId;
  }

  if (rawQuery) {
    const escaped = escapeSqlLike(rawQuery.toLowerCase());
    whereParts.push("(LOWER(email) LIKE @likePattern ESCAPE '\\' OR LOWER(display_name) LIKE @likePattern ESCAPE '\\')");
    bindParams.likePattern = `%${escaped}%`;
  }

  const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(" AND ")}` : "";
  const rows = ctx.sqlite
    .prepare(
      `SELECT id, email, display_name AS displayName, account_id AS accountId,
              hit_count AS hitCount, last_used_at AS lastUsedAt, created_at AS createdAt
       FROM contacts
       ${whereSql}
       ORDER BY hit_count DESC, last_used_at DESC, email ASC
       LIMIT @limit`
    )
    .all(bindParams) as ContactRecord[];

  return rows;
}

export function listAllContacts(): ContactRecord[] {
  const ctx = getDbContext();
  const rows = ctx.db
    .select()
    .from(contacts)
    .orderBy(desc(contacts.hitCount), desc(contacts.lastUsedAt))
    .all();
  return rows.map(toContactRecord);
}

export function deleteContactById(id: string): boolean {
  const ctx = getDbContext();
  const res = ctx.db.delete(contacts).where(eq(contacts.id, id)).run();
  return res.changes > 0;
}
