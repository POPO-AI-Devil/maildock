import type { ParsedSearchQuery } from "@/lib/v22-types";

export type SearchChipKind = "from" | "to" | "has" | "is" | "after" | "before" | "in";

export interface SearchChip {
  id: string;
  kind: SearchChipKind;
  label: string;
  value: string;
  raw: string;
  start: number;
  end: number;
}

const KNOWN_OPERATORS = new Set<SearchChipKind>([
  "from",
  "to",
  "has",
  "is",
  "after",
  "before",
  "in",
]);

const MS_PER_DAY = 86_400_000;

function isWhitespaceCode(code: number): boolean {
  return (
    code === 32 || // space
    code === 9 || // \t
    code === 10 || // \n
    code === 13 || // \r
    code === 12 || // \f
    code === 11 || // \v
    code === 160 || // nbsp
    code === 0x3000 // ideographic space
  );
}

function isAsciiDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

/**
 * Strictly parses a YYYY-MM-DD calendar date in O(1) time without regexes.
 * Rejects malformed formats and non-existent calendar dates (e.g., 2026-02-30).
 */
function parseStrictYmdUtcMs(raw: string, endOfDay: boolean): number | null {
  if (raw.length !== 10) return null;
  if (raw.charCodeAt(4) !== 45 || raw.charCodeAt(7) !== 45) return null;

  for (const idx of [0, 1, 2, 3, 5, 6, 8, 9]) {
    if (!isAsciiDigit(raw.charCodeAt(idx))) return null;
  }

  const year = Number(raw.slice(0, 4));
  const month = Number(raw.slice(5, 7));
  const day = Number(raw.slice(8, 10));

  if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  const utcMs = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
  const check = new Date(utcMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }

  return endOfDay ? utcMs + MS_PER_DAY - 1 : utcMs;
}

interface InternalParseResult {
  query: ParsedSearchQuery;
  chips: SearchChip[];
}

/**
 * Single-pass O(n) deterministic lexer for Maildock structured search queries.
 * Uses zero backtracking regular expressions (immune to ReDoS on adversarial input).
 */
function scanStructuredSearch(raw: string): InternalParseResult {
  const query: ParsedSearchQuery = { text: "" };
  const chips: SearchChip[] = [];

  if (typeof raw !== "string" || raw.length === 0) {
    return { query, chips };
  }

  const textParts: string[] = [];
  const len = raw.length;
  let i = 0;

  while (i < len) {
    while (i < len && isWhitespaceCode(raw.charCodeAt(i))) {
      i += 1;
    }
    if (i >= len) break;

    const tokenStart = i;

    // 1. Standalone quoted phrase (e.g. "Q4 invoice report")
    if (raw.charCodeAt(i) === 34) {
      i += 1;
      let phrase = "";
      while (i < len) {
        const ch = raw.charCodeAt(i);
        if (ch === 92 && i + 1 < len && (raw.charCodeAt(i + 1) === 34 || raw.charCodeAt(i + 1) === 92)) {
          phrase += raw[i + 1]!;
          i += 2;
          continue;
        }
        if (ch === 34) {
          i += 1;
          break;
        }
        phrase += raw[i]!;
        i += 1;
      }
      const trimmedPhrase = phrase.trim();
      if (trimmedPhrase) {
        textParts.push(trimmedPhrase);
      }
      continue;
    }

    // 2. Peek ahead for an operator prefix `op:` before whitespace or quote
    let scan = i;
    let colonIdx = -1;
    while (scan < len) {
      const code = raw.charCodeAt(scan);
      if (isWhitespaceCode(code) || code === 34) {
        break;
      }
      if (code === 58) {
        colonIdx = scan;
        break;
      }
      scan += 1;
    }

    const opCandidate =
      colonIdx > tokenStart && colonIdx - tokenStart <= 10
        ? raw.slice(tokenStart, colonIdx).toLowerCase()
        : "";

    if (KNOWN_OPERATORS.has(opCandidate as SearchChipKind)) {
      const kind = opCandidate as SearchChipKind;
      let valStart = colonIdx + 1;
      let val = "";

      if (valStart < len && raw.charCodeAt(valStart) === 34) {
        // Quoted operator value: e.g. from:"GitHub Security"
        valStart += 1;
        i = valStart;
        while (i < len) {
          const ch = raw.charCodeAt(i);
          if (
            ch === 92 &&
            i + 1 < len &&
            (raw.charCodeAt(i + 1) === 34 || raw.charCodeAt(i + 1) === 92)
          ) {
            val += raw[i + 1]!;
            i += 2;
            continue;
          }
          if (ch === 34) {
            i += 1;
            break;
          }
          val += raw[i]!;
          i += 1;
        }
        val = val.trim();
      } else {
        // Unquoted operator value up to next whitespace
        i = valStart;
        while (i < len && !isWhitespaceCode(raw.charCodeAt(i))) {
          i += 1;
        }
        val = raw.slice(valStart, i).trim();
      }

      const tokenEnd = i;
      const rawSlice = raw.slice(tokenStart, tokenEnd);

      if (kind === "from") {
        if (val) {
          query.from = val;
          chips.push({
            id: `from:${tokenStart}`,
            kind: "from",
            label: `from:${val}`,
            value: val,
            raw: rawSlice,
            start: tokenStart,
            end: tokenEnd,
          });
        }
        continue;
      }

      if (kind === "to") {
        if (val) {
          query.to = val;
          chips.push({
            id: `to:${tokenStart}`,
            kind: "to",
            label: `to:${val}`,
            value: val,
            raw: rawSlice,
            start: tokenStart,
            end: tokenEnd,
          });
        }
        continue;
      }

      if (kind === "has") {
        const lowerVal = val.toLowerCase();
        if (lowerVal === "attachment" || lowerVal === "attachments") {
          query.hasAttachment = true;
          chips.push({
            id: `has:${tokenStart}`,
            kind: "has",
            label: "has:attachment",
            value: "attachment",
            raw: rawSlice,
            start: tokenStart,
            end: tokenEnd,
          });
        } else if (val) {
          textParts.push(rawSlice);
        }
        continue;
      }

      if (kind === "is") {
        const lowerVal = val.toLowerCase();
        if (lowerVal === "unread") {
          query.isUnread = true;
          chips.push({
            id: `is:${tokenStart}`,
            kind: "is",
            label: "is:unread",
            value: "unread",
            raw: rawSlice,
            start: tokenStart,
            end: tokenEnd,
          });
        } else if (lowerVal === "starred") {
          query.isStarred = true;
          chips.push({
            id: `is:${tokenStart}`,
            kind: "is",
            label: "is:starred",
            value: "starred",
            raw: rawSlice,
            start: tokenStart,
            end: tokenEnd,
          });
        } else if (val) {
          textParts.push(rawSlice);
        }
        continue;
      }

      if (kind === "after") {
        const ms = parseStrictYmdUtcMs(val, false);
        if (ms !== null) {
          query.after = ms;
          chips.push({
            id: `after:${tokenStart}`,
            kind: "after",
            label: `after:${val}`,
            value: val,
            raw: rawSlice,
            start: tokenStart,
            end: tokenEnd,
          });
        }
        continue;
      }

      if (kind === "before") {
        const ms = parseStrictYmdUtcMs(val, true);
        if (ms !== null) {
          query.before = ms;
          chips.push({
            id: `before:${tokenStart}`,
            kind: "before",
            label: `before:${val}`,
            value: val,
            raw: rawSlice,
            start: tokenStart,
            end: tokenEnd,
          });
        }
        continue;
      }

      if (kind === "in") {
        if (val) {
          query.inFolder = val;
          chips.push({
            id: `in:${tokenStart}`,
            kind: "in",
            label: `in:${val}`,
            value: val,
            raw: rawSlice,
            start: tokenStart,
            end: tokenEnd,
          });
        }
        continue;
      }
    }

    // 3. Regular free-text token (including unknown prefixes like https://... or Re:...)
    while (i < len && !isWhitespaceCode(raw.charCodeAt(i))) {
      i += 1;
    }
    const word = raw.slice(tokenStart, i).trim();
    if (word) {
      textParts.push(word);
    }
  }

  query.text = textParts.join(" ").trim();
  return { query, chips };
}

/**
 * Deterministically parses a structured search string into a `ParsedSearchQuery`.
 * Supports: `from:<val>`, `to:<val>`, `has:attachment`, `is:unread`, `is:starred`,
 * `after:YYYY-MM-DD`, `before:YYYY-MM-DD`, `in:<folder>`, and quoted phrases.
 */
export function parseStructuredSearchQuery(raw: string): ParsedSearchQuery {
  return scanStructuredSearch(raw).query;
}

/**
 * Extracts structured operator chips from a raw search query string for UI pill display
 * and one-click removal.
 */
export function extractSearchChips(raw: string): SearchChip[] {
  return scanStructuredSearch(raw).chips;
}

/**
 * Removes a single chip span from a raw search query and collapses extra whitespace.
 */
export function removeSearchChip(raw: string, chip: Pick<SearchChip, "start" | "end">): string {
  if (typeof raw !== "string" || raw.length === 0) return "";
  const start = Math.max(0, Math.min(chip.start, raw.length));
  const end = Math.max(start, Math.min(chip.end, raw.length));
  const before = raw.slice(0, start).trimEnd();
  const after = raw.slice(end).trimStart();
  if (!before) return after;
  if (!after) return before;
  return `${before} ${after}`;
}
