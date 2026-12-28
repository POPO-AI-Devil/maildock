import { sql } from "drizzle-orm";
import type { DbContext } from "./index";

const CJK_CHAR_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
const SEGMENT_RE = /([\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+|[a-zA-Z0-9._+-]+)/g;

export interface TokenizedField {
  tokens: string;
  cjkChars: string;
}

/**
 * Produces CJK bigram + ASCII word tokens and individual CJK unigrams so SQLite FTS5
 * accurately matches 2+ char Chinese phrases as well as 1-char Chinese queries and English words.
 */
export function tokenizeTextForFts(input: string | null | undefined): TokenizedField {
  if (!input) return { tokens: "", cjkChars: "" };
  const normalized = input.normalize("NFKC").toLowerCase();
  const tokens: string[] = [];
  const cjkChars: string[] = [];

  for (const match of normalized.matchAll(SEGMENT_RE)) {
    const seg = match[0];
    if (!seg) continue;

    if (CJK_CHAR_RE.test(seg)) {
      const chars = Array.from(seg);
      for (const ch of chars) {
        cjkChars.push(ch);
      }
      if (chars.length === 1) {
        tokens.push(chars[0]!);
      } else {
        for (let i = 0; i < chars.length - 1; i++) {
          tokens.push(`${chars[i]}${chars[i + 1]}`);
        }
      }
    } else {
      // Split email/domain/hyphenated chunks into searchable words
      const subwords = seg.split(/[^a-z0-9]+/).filter(Boolean);
      for (const w of subwords) {
        tokens.push(w);
      }
    }
  }

  return {
    tokens: tokens.join(" "),
    cjkChars: cjkChars.join(" "),
  };
}

function escapeFtsTerm(term: string): string {
  return `"${term.replace(/"/g, '""')}"`;
}

export function buildFtsMatchQuery(rawQuery: string): string | null {
  const trimmed = rawQuery.trim().slice(0, 500).normalize("NFKC").toLowerCase();
  if (!trimmed) return null;

  const whitespaceGroups = trimmed.split(/\s+/).filter(Boolean);
  const clauses: string[] = [];
  const textCols = "{subject_tokens sender_tokens recipients_tokens body_tokens attachment_tokens}";

  for (const group of whitespaceGroups) {
    for (const match of group.matchAll(SEGMENT_RE)) {
      const seg = match[0];
      if (!seg) continue;

      if (CJK_CHAR_RE.test(seg)) {
        const chars = Array.from(seg);
        if (chars.length === 1) {
          clauses.push(`cjk_chars : ${escapeFtsTerm(chars[0]!)}`);
        } else {
          const bigrams: string[] = [];
          for (let i = 0; i < chars.length - 1; i++) {
            bigrams.push(`${chars[i]}${chars[i + 1]}`);
          }
          // Phrase match on adjacent bigrams guarantees exact substring match for Chinese words
          clauses.push(`${textCols} : ${escapeFtsTerm(bigrams.join(" "))}`);
        }
      } else {
        const subwords = seg.split(/[^a-z0-9]+/).filter(Boolean);
        for (const w of subwords) {
          if (w.length >= 2) {
            // Prefix match helps partial English/email queries like "invoic" -> "invoice"
            clauses.push(`${textCols} : ${escapeFtsTerm(w)}*`);
          } else {
            clauses.push(`${textCols} : ${escapeFtsTerm(w)}`);
          }
        }
      }
    }
  }

  if (clauses.length === 0) return null;
  return clauses.join(" AND ");
}

export interface IndexMessageInput {
  messageId: string;
  accountId: string;
  folderRole: string;
  subject: string;
  sender: string;
  recipients: string;
  bodyText: string;
  attachmentNames: string;
}

export function upsertMessageFts(ctx: DbContext, input: IndexMessageInput): void {
  const subj = tokenizeTextForFts(input.subject);
  const sender = tokenizeTextForFts(input.sender);
  const recip = tokenizeTextForFts(input.recipients);
  const body = tokenizeTextForFts(input.bodyText);
  const att = tokenizeTextForFts(input.attachmentNames);

  const allCjkChars = [subj.cjkChars, sender.cjkChars, recip.cjkChars, body.cjkChars, att.cjkChars]
    .filter(Boolean)
    .join(" ");

  ctx.sqlite.prepare("DELETE FROM messages_fts WHERE message_id = ?").run(input.messageId);
  ctx.sqlite
    .prepare(
      `INSERT INTO messages_fts (
        message_id, account_id, folder_role,
        subject_tokens, sender_tokens, recipients_tokens, body_tokens, attachment_tokens, cjk_chars
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.messageId,
      input.accountId,
      input.folderRole,
      subj.tokens,
      sender.tokens,
      recip.tokens,
      body.tokens,
      att.tokens,
      allCjkChars
    );
}

export function updateMessageFtsFolderRole(ctx: DbContext, messageId: string, folderRole: string): void {
  ctx.sqlite
    .prepare("UPDATE messages_fts SET folder_role = ? WHERE message_id = ?")
    .run(folderRole, messageId);
}

export function deleteMessageFts(ctx: DbContext, messageId: string): void {
  ctx.sqlite.prepare("DELETE FROM messages_fts WHERE message_id = ?").run(messageId);
}

export function deleteAccountFts(ctx: DbContext, accountId: string): void {
  ctx.sqlite.prepare("DELETE FROM messages_fts WHERE account_id = ?").run(accountId);
}

export interface SearchMessagesOptions {
  query: string;
  accountId?: string;
  folderRole?: string;
  unreadOnly?: boolean;
  starredOnly?: boolean;
  hasAttachments?: boolean;
  from?: string;
  dateFrom?: number;
  dateTo?: number;
  customFolder?: string;
  remoteFolder?: string;
  limit?: number;
  offset?: number;
}

export interface SearchMessageHit {
  id: string;
  rank: number;
}

export function searchMessageIdsFts(
  ctx: DbContext,
  options: SearchMessagesOptions
): { total: number; hits: SearchMessageHit[] } {
  const ftsQuery = buildFtsMatchQuery(options.query);
  if (!ftsQuery) {
    return { total: 0, hits: [] };
  }

  const limit = Math.min(Math.max(options.limit ?? 50, 1), 500);
  const offset = Math.max(options.offset ?? 0, 0);

  const whereClauses = ["messages_fts MATCH @ftsQuery"];
  const params: Record<string, string | number> = {
    ftsQuery,
    limit,
    offset,
  };

  if (options.accountId) {
    whereClauses.push("m.account_id = @accountId");
    params.accountId = options.accountId;
  }

  if (options.folderRole && options.folderRole !== "all") {
    whereClauses.push("m.folder_role = @folderRole");
    params.folderRole = options.folderRole;
  } else if (!options.folderRole) {
    // By default cross-account search excludes trash and junk unless user asks for all/trash/junk
    whereClauses.push("m.folder_role NOT IN ('trash', 'junk')");
  }

  if (options.unreadOnly) {
    whereClauses.push("m.is_read = 0");
  }
  if (options.starredOnly) {
    whereClauses.push("m.is_starred = 1");
  }
  if (options.hasAttachments) {
    whereClauses.push("m.has_attachments = 1");
  }
  if (options.from && options.from.trim()) {
    const escapedFrom = options.from.trim().toLowerCase().replace(/[\\%_]/g, "\\$&");
    whereClauses.push(
      "(LOWER(m.from_address) LIKE @fromLike ESCAPE '\\' OR LOWER(m.from_name) LIKE @fromLike ESCAPE '\\')"
    );
    params.fromLike = `%${escapedFrom}%`;
  }
  if (typeof options.dateFrom === "number" && Number.isFinite(options.dateFrom)) {
    whereClauses.push("m.date_ms >= @dateFrom");
    params.dateFrom = options.dateFrom;
  }
  if (typeof options.dateTo === "number" && Number.isFinite(options.dateTo)) {
    whereClauses.push("m.date_ms <= @dateTo");
    params.dateTo = options.dateTo;
  }
  if (options.remoteFolder && options.remoteFolder.trim()) {
    whereClauses.push("m.folder_role = 'custom' AND m.remote_folder = @remoteFolder");
    params.remoteFolder = options.remoteFolder.trim();
  } else if (options.customFolder && options.customFolder.trim()) {
    whereClauses.push("m.custom_folder = @customFolder");
    params.customFolder = options.customFolder.trim();
  }

  const whereSql = whereClauses.join(" AND ");

  // Use Drizzle sql template metadata reference alongside FTS5 bm25 ranking
  void sql;
  const countRow = ctx.sqlite
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM messages_fts
       JOIN messages m ON m.id = messages_fts.message_id
       WHERE ${whereSql}`
    )
    .get(params) as { cnt: number } | undefined;

  const rows = ctx.sqlite
    .prepare(
      `SELECT m.id AS id, bm25(messages_fts, 0.0, 0.0, 0.0, 10.0, 6.0, 4.0, 1.0, 3.0, 0.5) AS rank
       FROM messages_fts
       JOIN messages m ON m.id = messages_fts.message_id
       WHERE ${whereSql}
       ORDER BY rank ASC, m.date_ms DESC
       LIMIT @limit OFFSET @offset`
    )
    .all(params) as Array<{ id: string; rank: number }>;

  return {
    total: countRow?.cnt ?? 0,
    hits: rows,
  };
}
