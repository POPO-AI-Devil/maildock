import crypto from "node:crypto";
import { eq, inArray, or } from "drizzle-orm";
import type { DbContext } from "@/db";
import { messages } from "@/db/schema";

const THREAD_PREFIX_RE = /^(?:(?:re|fwd|fw|aw|sv|回复|转发|答复)(?:\s*\[\d+\]|\s*\(\d+\))?\s*[:：]\s*)+/i;
const ANGLE_MSGID_RE = /<([^<>\s]+@[^<>\s]+)>/g;

export function normalizeMessageId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const bracketed = /<([^<>\s]+)>/.exec(trimmed);
  const core = (bracketed?.[1] ?? trimmed.replace(/^<+|>+$/g, "")).trim().toLowerCase();
  return core || null;
}

export function extractMessageIdTokens(header: string | null | undefined): string[] {
  if (!header) return [];
  const trimmed = header.trim();
  if (!trimmed) return [];

  const tokens: string[] = [];
  const seen = new Set<string>();

  for (const match of trimmed.matchAll(ANGLE_MSGID_RE)) {
    const norm = match[1]?.trim().toLowerCase();
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      tokens.push(norm);
    }
  }

  if (tokens.length > 0) return tokens;

  for (const part of trimmed.split(/\s+/)) {
    const norm = normalizeMessageId(part);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      tokens.push(norm);
    }
  }
  return tokens;
}

export function hasThreadPrefix(subject: string | null | undefined): boolean {
  if (!subject) return false;
  return THREAD_PREFIX_RE.test(subject.trim());
}

export function normalizeThreadSubject(subject: string | null | undefined): string {
  if (!subject) return "";
  let current = subject.trim();
  while (THREAD_PREFIX_RE.test(current)) {
    current = current.replace(THREAD_PREFIX_RE, "").trim();
  }
  return current.replace(/\s+/g, " ").trim();
}

export function isMeaningfulThreadSubject(normSubj: string): boolean {
  if (!normSubj) return false;
  const lower = normSubj.toLowerCase();
  return (
    lower !== "(无主题)" &&
    lower !== "(草稿无主题)" &&
    lower !== "(no subject)" &&
    lower !== "无主题"
  );
}

export function buildThreadIdFromSeed(seed: string): string {
  const hash = crypto.createHash("sha256").update(seed, "utf8").digest("hex").slice(0, 24);
  return `thr_${hash}`;
}

export interface ThreadComputationInput {
  id?: string;
  threadId?: string | null;
  messageId?: string | null;
  inReplyTo?: string | null;
  referencesHeader?: string | null;
  subject?: string | null;
}

/**
 * Computes a deterministic, URL-safe thread ID using RFC 5322 priority:
 * References root Message-ID -> In-Reply-To -> Normalized Subject -> Message-ID -> row ID.
 */
export function computeDeterministicThreadId(input: ThreadComputationInput): string {
  if (input.threadId && input.threadId.trim()) {
    return input.threadId.trim();
  }

  const refs = extractMessageIdTokens(input.referencesHeader);
  if (refs.length > 0) {
    return buildThreadIdFromSeed(`ref:${refs[0]}`);
  }

  const irt = extractMessageIdTokens(input.inReplyTo);
  if (irt.length > 0) {
    return buildThreadIdFromSeed(`ref:${irt[0]}`);
  }

  const normSubj = normalizeThreadSubject(input.subject);
  if (isMeaningfulThreadSubject(normSubj)) {
    return buildThreadIdFromSeed(`subj:${normSubj.toLowerCase()}`);
  }

  const selfId = normalizeMessageId(input.messageId);
  if (selfId) {
    return buildThreadIdFromSeed(`ref:${selfId}`);
  }

  return buildThreadIdFromSeed(`id:${input.id || crypto.randomUUID()}`);
}

function buildMessageIdLookupVariants(normId: string): string[] {
  return [`<${normId}>`, normId];
}

function escapeSqlLikePattern(val: string): string {
  return val.replace(/[\\%_]/g, "\\$&");
}

/**
 * Resolves the canonical thread_id when persisting a message to SQLite, linking
 * to existing thread ancestors/siblings/children in the database and backfilling
 * legacy rows that previously lacked thread_id.
 */
export function resolveThreadIdForInsert(
  ctx: DbContext,
  input: {
    accountId: string;
    messageId?: string | null;
    inReplyTo?: string | null;
    referencesHeader?: string | null;
    subject: string;
    fallbackId?: string;
  }
): string {
  const refTokens = extractMessageIdTokens(input.referencesHeader);
  const irtTokens = extractMessageIdTokens(input.inReplyTo);
  const selfNormId = normalizeMessageId(input.messageId);

  const ancestorIds: string[] = [];
  for (const id of [...refTokens, ...irtTokens]) {
    if (!ancestorIds.includes(id)) ancestorIds.push(id);
  }

  // 1. Check if any ancestor referenced by References / In-Reply-To already exists in DB
  if (ancestorIds.length > 0) {
    const variants = ancestorIds.flatMap(buildMessageIdLookupVariants);
    const existingAncestors = ctx.db
      .select({
        id: messages.id,
        threadId: messages.threadId,
        messageId: messages.messageId,
        inReplyTo: messages.inReplyTo,
        referencesHeader: messages.referencesHeader,
        subject: messages.subject,
      })
      .from(messages)
      .where(inArray(messages.messageId, variants))
      .all();

    if (existingAncestors.length > 0) {
      // Prefer the earliest ancestor in References/In-Reply-To order
      const byNormMsgId = new Map<string, (typeof existingAncestors)[number]>();
      for (const row of existingAncestors) {
        const norm = normalizeMessageId(row.messageId);
        if (norm) byNormMsgId.set(norm, row);
      }

      for (const ancId of ancestorIds) {
        const match = byNormMsgId.get(ancId);
        if (match) {
          const resolved = computeDeterministicThreadId(match);
          if (!match.threadId) {
            ctx.db
              .update(messages)
              .set({ threadId: resolved })
              .where(eq(messages.id, match.id))
              .run();
          }
          return resolved;
        }
      }
    }

    // Also check if another sibling message in DB shares the same root Reference / In-Reply-To
    const rootVariant = ancestorIds[0]!;
    const escapedRoot = escapeSqlLikePattern(rootVariant);
    const siblings = ctx.sqlite
      .prepare(
        `SELECT id, thread_id AS threadId, message_id AS messageId, in_reply_to AS inReplyTo,
                references_header AS referencesHeader, subject
         FROM messages
         WHERE LOWER(in_reply_to) LIKE ? ESCAPE '\\' OR LOWER(references_header) LIKE ? ESCAPE '\\'
         LIMIT 5`
      )
      .all(`%${escapedRoot}%`, `%${escapedRoot}%`) as Array<{
      id: string;
      threadId: string | null;
      messageId: string | null;
      inReplyTo: string | null;
      referencesHeader: string | null;
      subject: string;
    }>;

    for (const sib of siblings) {
      const sibRefs = extractMessageIdTokens(sib.referencesHeader);
      const sibIrts = extractMessageIdTokens(sib.inReplyTo);
      if (sibRefs.includes(rootVariant) || sibIrts.includes(rootVariant)) {
        const resolved = computeDeterministicThreadId(sib);
        if (!sib.threadId) {
          ctx.db.update(messages).set({ threadId: resolved }).where(eq(messages.id, sib.id)).run();
        }
        return resolved;
      }
    }
  }

  // 2. Out-of-order sync: check if an existing message in DB already references this messageId
  if (selfNormId) {
    const selfVariants = buildMessageIdLookupVariants(selfNormId);
    const escapedSelf = escapeSqlLikePattern(selfNormId);
    const childRows = ctx.sqlite
      .prepare(
        `SELECT id, thread_id AS threadId, message_id AS messageId, in_reply_to AS inReplyTo,
                references_header AS referencesHeader, subject
         FROM messages
         WHERE LOWER(in_reply_to) IN (?, ?) OR LOWER(references_header) LIKE ? ESCAPE '\\'
         LIMIT 10`
      )
      .all(selfVariants[0]!, selfVariants[1]!, `%${escapedSelf}%`) as Array<{
      id: string;
      threadId: string | null;
      messageId: string | null;
      inReplyTo: string | null;
      referencesHeader: string | null;
      subject: string;
    }>;

    for (const child of childRows) {
      const childRefs = extractMessageIdTokens(child.referencesHeader);
      const childIrts = extractMessageIdTokens(child.inReplyTo);
      if (childRefs.includes(selfNormId) || childIrts.includes(selfNormId)) {
        const resolved = computeDeterministicThreadId(child);
        if (!child.threadId) {
          ctx.db
            .update(messages)
            .set({ threadId: resolved })
            .where(eq(messages.id, child.id))
            .run();
        }
        return resolved;
      }
    }
  }

  // 3. Fallback: Normalized Subject matching (Re:/Fwd:/回复:/转发:) when no header match resolved
  const normSubj = normalizeThreadSubject(input.subject);
  const incomingHasPrefix = hasThreadPrefix(input.subject);
  if (isMeaningfulThreadSubject(normSubj) && ancestorIds.length === 0) {
    // Search candidate messages whose subject ends with or contains the normalized subject
    const safeLike = normSubj.replace(/[\\%_]/g, "\\$&");
    const candidates = ctx.sqlite
      .prepare(
        `SELECT id, thread_id AS threadId, message_id AS messageId, in_reply_to AS inReplyTo,
                references_header AS referencesHeader, subject
         FROM messages
         WHERE subject LIKE ? ESCAPE '\\'
         ORDER BY date_ms DESC
         LIMIT 40`
      )
      .all(`%${safeLike}%`) as Array<{
      id: string;
      threadId: string | null;
      messageId: string | null;
      inReplyTo: string | null;
      referencesHeader: string | null;
      subject: string;
    }>;

    const targetLower = normSubj.toLowerCase();
    for (const cand of candidates) {
      if (normalizeThreadSubject(cand.subject).toLowerCase() !== targetLower) continue;
      if (!incomingHasPrefix && !hasThreadPrefix(cand.subject) && selfNormId && cand.messageId) {
        continue;
      }
      const resolved = computeDeterministicThreadId(cand);
      if (!cand.threadId) {
        ctx.db.update(messages).set({ threadId: resolved }).where(eq(messages.id, cand.id)).run();
      }
      return resolved;
    }
  }

  // Also check if self messageId already matches an existing duplicate/other-folder row
  if (selfNormId) {
    const variants = buildMessageIdLookupVariants(selfNormId);
    const sameMsg = ctx.db
      .select({
        id: messages.id,
        threadId: messages.threadId,
        messageId: messages.messageId,
        inReplyTo: messages.inReplyTo,
        referencesHeader: messages.referencesHeader,
        subject: messages.subject,
      })
      .from(messages)
      .where(or(inArray(messages.messageId, variants)))
      .get();
    if (sameMsg) {
      return computeDeterministicThreadId(sameMsg);
    }
  }

  return computeDeterministicThreadId({
    id: input.fallbackId,
    messageId: input.messageId,
    inReplyTo: input.inReplyTo,
    referencesHeader: input.referencesHeader,
    subject: input.subject,
  });
}
