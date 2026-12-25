import fs from "node:fs";
import path from "node:path";
import MailComposer from "nodemailer/lib/mail-composer";
import { eq } from "drizzle-orm";
import { getDbContext } from "@/db";
import { accounts, attachments, messages } from "@/db/schema";
import { sanitizeFilename } from "@/lib/security/attachments";
import { getStoragePaths } from "@/lib/security/config-isolation";
import { parseSafeListUnsubscribe } from "./unsubscribe";

interface AddressJsonItem {
  name?: string;
  address?: string;
}

function stripHeaderControls(val: string | null | undefined): string {
  if (!val) return "";
  return val.replace(/[\r\n\0]+/g, " ").trim();
}

function parseAddressJson(rawJson: string): Array<{ name: string; address: string }> {
  try {
    const parsed = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) return [];
    return (parsed as AddressJsonItem[])
      .map((item) => ({
        name: stripHeaderControls(item?.name),
        address: stripHeaderControls(item?.address),
      }))
      .filter((item) => Boolean(item.address));
  } catch {
    return [];
  }
}

export interface BuiltEmlResult {
  filename: string;
  mimeType: string;
  content: Buffer;
}

export async function buildMessageEml(messageId: string): Promise<BuiltEmlResult | null> {
  const ctx = getDbContext();
  const msg = ctx.db.select().from(messages).where(eq(messages.id, messageId)).get();
  if (!msg) return null;

  const account = ctx.db
    .select({ email: accounts.email, displayName: accounts.displayName })
    .from(accounts)
    .where(eq(accounts.id, msg.accountId))
    .get();

  const attRows = ctx.db
    .select()
    .from(attachments)
    .where(eq(attachments.messageId, msg.id))
    .all();

  const { attachmentsDir } = getStoragePaths();
  const resolvedDir = path.resolve(attachmentsDir);

  const mailAttachments: Array<{
    filename: string;
    content: Buffer;
    contentType: string;
    cid?: string;
  }> = [];

  for (const att of attRows) {
    if (att.isBlocked || !att.storageKey) continue;
    const resolvedFile = path.resolve(resolvedDir, path.basename(att.storageKey));
    if (!resolvedFile.startsWith(`${resolvedDir}${path.sep}`)) continue;
    if (!fs.existsSync(resolvedFile)) continue;

    mailAttachments.push({
      filename: sanitizeFilename(att.filename),
      content: fs.readFileSync(resolvedFile),
      contentType: stripHeaderControls(att.mimeType) || "application/octet-stream",
      ...(att.contentId ? { cid: stripHeaderControls(att.contentId) } : {}),
    });
  }

  const fromAddress = stripHeaderControls(msg.fromAddress) || stripHeaderControls(account?.email) || "unknown@maildock.local";
  const fromName = stripHeaderControls(msg.fromName);
  const toList = parseAddressJson(msg.toJson);
  const ccList = parseAddressJson(msg.ccJson);
  const safeSubject = stripHeaderControls(msg.subject) || "(无主题)";

  const headers: Record<string, string> = {};
  const safeUnsub = parseSafeListUnsubscribe(msg.listUnsubscribeUrl);
  if (safeUnsub.length > 0) {
    headers["List-Unsubscribe"] = safeUnsub.map((u) => `<${u.url}>`).join(", ");
  }

  const composer = new MailComposer({
    from: fromName ? { name: fromName, address: fromAddress } : fromAddress,
    to:
      toList.length > 0
        ? toList.map((t) => (t.name ? { name: t.name, address: t.address } : t.address))
        : undefined,
    cc:
      ccList.length > 0
        ? ccList.map((c) => (c.name ? { name: c.name, address: c.address } : c.address))
        : undefined,
    subject: safeSubject,
    date: new Date(msg.dateMs),
    messageId: stripHeaderControls(msg.messageId) || undefined,
    inReplyTo: stripHeaderControls(msg.inReplyTo) || undefined,
    references: stripHeaderControls(msg.referencesHeader) || undefined,
    text: msg.textBody || "",
    html: msg.rawHtmlBody || undefined,
    attachments: mailAttachments.length > 0 ? mailAttachments : undefined,
    ...(Object.keys(headers).length > 0 ? { headers } : {}),
  });

  const emlBuffer = await composer.compile().build();
  const baseName = sanitizeFilename(safeSubject).replace(/\.[^.]+$/, "") || "message";
  const emlFilename = `${baseName.slice(0, 120)}.eml`;

  return {
    filename: emlFilename,
    mimeType: "message/rfc822; charset=utf-8",
    content: emlBuffer,
  };
}
