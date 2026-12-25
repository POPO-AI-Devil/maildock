export const SIGNATURE_DELIMITER = "\n\n-- \n";

export function formatSignatureBlock(signatureText: string | null | undefined): string {
  const trimmed = (signatureText ?? "").trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("--\n") || trimmed.startsWith("-- \n")) {
    return `\n\n${trimmed}`;
  }
  return `${SIGNATURE_DELIMITER}${trimmed}`;
}

const QUOTE_MARKERS = ["\n\n---- 原始邮件 ----", "\n\n---- Original Message ----", "\n\n---- 转发邮件 ----", "\n\n---- Forwarded Message ----"];

function findQuoteSplitIndex(body: string): number {
  let earliest = -1;
  for (const marker of QUOTE_MARKERS) {
    const idx = body.indexOf(marker);
    if (idx !== -1 && (earliest === -1 || idx < earliest)) {
      earliest = idx;
    }
  }
  return earliest;
}

/**
 * Replaces the previous account's signature block with the next account's signature block
 * while preserving the user's message content and any quoted/forwarded body below.
 */
export function replaceAccountSignatureInBody(
  body: string,
  prevSignatureText: string | null | undefined,
  nextSignatureText: string | null | undefined
): string {
  const prevBlock = formatSignatureBlock(prevSignatureText);
  const nextBlock = formatSignatureBlock(nextSignatureText);

  if (prevBlock === nextBlock) return body;

  if (prevBlock) {
    const exactIdx = body.lastIndexOf(prevBlock);
    if (exactIdx !== -1) {
      return body.slice(0, exactIdx) + nextBlock + body.slice(exactIdx + prevBlock.length);
    }
    const trimmedPrev = prevBlock.trimStart();
    const trimmedIdx = body.lastIndexOf(trimmedPrev);
    if (trimmedIdx !== -1) {
      const replacement = nextBlock ? nextBlock.trimStart() : "";
      return body.slice(0, trimmedIdx) + replacement + body.slice(trimmedIdx + trimmedPrev.length);
    }
  }

  if (!nextBlock) return body;

  const quoteIdx = findQuoteSplitIndex(body);
  if (quoteIdx !== -1) {
    const head = body.slice(0, quoteIdx).replace(/\s+$/, "");
    const tail = body.slice(quoteIdx);
    return `${head}${nextBlock}${tail}`;
  }

  return `${body.replace(/\s+$/, "")}${nextBlock}`;
}

export function buildComposeBodyWithSignature(
  introText: string,
  signatureText: string | null | undefined,
  quotedTail = ""
): string {
  const sigBlock = formatSignatureBlock(signatureText);
  return `${introText}${sigBlock}${quotedTail}`;
}

export interface ReplyRecipientsInput {
  fromAddress: string;
  to: Array<{ address: string }>;
  cc: Array<{ address: string }>;
  selfEmail: string;
  replyAll: boolean;
}

export function buildReplyRecipients(input: ReplyRecipientsInput): {
  to: string[];
  cc: string[];
} {
  const selfLower = input.selfEmail.trim().toLowerCase();
  const fromAddr = input.fromAddress.trim();
  const fromLower = fromAddr.toLowerCase();

  const dedupe = (list: string[], excluded: Set<string>): string[] => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of list) {
      const clean = raw.trim();
      if (!clean) continue;
      const lower = clean.toLowerCase();
      if (excluded.has(lower) || seen.has(lower)) continue;
      seen.add(lower);
      out.push(clean);
    }
    return out;
  };

  // If user is replying to an email they sent themselves, reply to original recipients
  if (fromLower === selfLower || !fromAddr) {
    const selfSet = new Set([selfLower]);
    const to = dedupe(
      input.to.map((t) => t.address),
      selfSet
    );
    const toSet = new Set([...selfSet, ...to.map((a) => a.toLowerCase())]);
    const cc = input.replyAll
      ? dedupe(
          input.cc.map((c) => c.address),
          toSet
        )
      : [];
    return { to, cc };
  }

  const to = [fromAddr];
  if (!input.replyAll) {
    return { to, cc: [] };
  }

  const excludedForCc = new Set([selfLower, fromLower]);
  const cc = dedupe(
    [...input.to.map((t) => t.address), ...input.cc.map((c) => c.address)],
    excludedForCc
  );

  return { to, cc };
}
