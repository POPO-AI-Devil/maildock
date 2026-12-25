import type { IcsAttendee, IcsEventSummary } from "@/lib/v2-types";

const WINDOWS_TZ_MAP: Record<string, string> = {
  "china standard time": "Asia/Shanghai",
  "beijing": "Asia/Shanghai",
  "taipei standard time": "Asia/Taipei",
  "tokyo standard time": "Asia/Tokyo",
  "korea standard time": "Asia/Seoul",
  "singapore standard time": "Asia/Singapore",
  "utc": "UTC",
  "coordinated universal time": "UTC",
  "gmt standard time": "Europe/London",
  "w. europe standard time": "Europe/Berlin",
  "romance standard time": "Europe/Paris",
  "central european standard time": "Europe/Warsaw",
  "eastern standard time": "America/New_York",
  "central standard time": "America/Chicago",
  "mountain standard time": "America/Denver",
  "pacific standard time": "America/Los_Angeles",
};

function unfoldIcsLines(raw: string): string[] {
  const normalized = raw.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const unfolded = normalized.replace(/\n[ \t]/g, "");
  return unfolded.split("\n").map((l) => l.trimEnd()).filter(Boolean);
}

function unescapeIcsText(val: string): string {
  return val
    .replace(/\\n/gi, "\n")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\")
    .replace(/\0/g, "")
    .trim();
}

interface ParsedPropLine {
  name: string;
  params: Record<string, string>;
  value: string;
}

function parseIcsPropertyLine(line: string): ParsedPropLine | null {
  let inQuotes = false;
  let colonIdx = -1;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ":" && !inQuotes) {
      colonIdx = i;
      break;
    }
  }
  if (colonIdx <= 0) return null;

  const left = line.slice(0, colonIdx);
  const value = line.slice(colonIdx + 1);

  const segments: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < left.length; i++) {
    const ch = left[i]!;
    if (ch === '"') {
      q = !q;
      cur += ch;
    } else if (ch === ";" && !q) {
      segments.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur) segments.push(cur);

  const name = (segments[0] ?? "").trim().toUpperCase();
  if (!name) return null;

  const params: Record<string, string> = {};
  for (let i = 1; i < segments.length; i++) {
    const seg = segments[i]!;
    const eq = seg.indexOf("=");
    if (eq <= 0) continue;
    const pName = seg.slice(0, eq).trim().toUpperCase();
    let pVal = seg.slice(eq + 1).trim();
    if (pVal.startsWith('"') && pVal.endsWith('"') && pVal.length >= 2) {
      pVal = pVal.slice(1, -1);
    }
    params[pName] = pVal;
  }

  return { name, params, value };
}

function stripMailto(raw: string): string {
  return raw.replace(/^mailto:/i, "").replace(/\0/g, "").trim();
}

function resolveIanaTimeZone(rawTzid: string | undefined): string | null {
  if (!rawTzid) return null;
  const cleaned = rawTzid.replace(/^\/+/, "").trim();
  if (!cleaned) return null;
  const mapped = WINDOWS_TZ_MAP[cleaned.toLowerCase()] ?? cleaned;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: mapped });
    return mapped;
  } catch {
    return null;
  }
}

function zonedDateTimeToEpochMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  timeZone: string
): number {
  const approxUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  try {
    const fmt = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
    const parts = fmt.formatToParts(new Date(approxUtc));
    const map: Record<string, number> = {};
    for (const p of parts) {
      if (p.type !== "literal") {
        map[p.type] = Number(p.value);
      }
    }
    const zHour = map.hour === 24 ? 0 : (map.hour ?? 0);
    const asUtc = Date.UTC(
      map.year ?? year,
      (map.month ?? month) - 1,
      map.day ?? day,
      zHour,
      map.minute ?? minute,
      map.second ?? second
    );
    const offset = asUtc - approxUtc;
    return approxUtc - offset;
  } catch {
    return approxUtc;
  }
}

function parseIcsDateValue(
  rawVal: string,
  params: Record<string, string>
): { ms: number; allDay: boolean } | null {
  const val = rawVal.trim();
  const dateOnly = /^(\d{4})(\d{2})(\d{2})$/.exec(val);
  if (dateOnly) {
    const y = Number(dateOnly[1]);
    const m = Number(dateOnly[2]);
    const d = Number(dateOnly[3]);
    const ms = Date.UTC(y, m - 1, d, 0, 0, 0);
    return Number.isFinite(ms) ? { ms, allDay: true } : null;
  }

  const dtMatch = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/i.exec(val);
  if (!dtMatch) return null;

  const y = Number(dtMatch[1]);
  const m = Number(dtMatch[2]);
  const d = Number(dtMatch[3]);
  const hh = Number(dtMatch[4]);
  const mm = Number(dtMatch[5]);
  const ss = Number(dtMatch[6]);
  const isUtc = Boolean(dtMatch[7]);

  if (isUtc) {
    const ms = Date.UTC(y, m - 1, d, hh, mm, ss);
    return Number.isFinite(ms) ? { ms, allDay: params.VALUE?.toUpperCase() === "DATE" } : null;
  }

  const tz = resolveIanaTimeZone(params.TZID);
  const ms = tz
    ? zonedDateTimeToEpochMs(y, m, d, hh, mm, ss, tz)
    : new Date(y, m - 1, d, hh, mm, ss).getTime();

  return Number.isFinite(ms) ? { ms, allDay: params.VALUE?.toUpperCase() === "DATE" } : null;
}

function parseIcsDurationMs(rawDuration: string): number | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(
    rawDuration.trim()
  );
  if (!m) return null;
  const sign = m[1] === "-" ? -1 : 1;
  const weeks = Number(m[2] ?? 0);
  const days = Number(m[3] ?? 0);
  const hours = Number(m[4] ?? 0);
  const minutes = Number(m[5] ?? 0);
  const seconds = Number(m[6] ?? 0);
  const totalSec = (((weeks * 7 + days) * 24 + hours) * 60 + minutes) * 60 + seconds;
  return totalSec > 0 ? sign * totalSec * 1000 : null;
}

export function parseIcsCalendar(rawIcs: string | null | undefined): IcsEventSummary | null {
  if (!rawIcs || typeof rawIcs !== "string") return null;
  if (!/BEGIN:VCALENDAR/i.test(rawIcs) && !/BEGIN:VEVENT/i.test(rawIcs)) {
    return null;
  }

  const lines = unfoldIcsLines(rawIcs);
  let method: string | null = null;
  let inEvent = false;
  let foundEvent = false;
  let depth = 0;

  let uid: string | null = null;
  let summary = "";
  let description: string | null = null;
  let location: string | null = null;
  let organizerName: string | null = null;
  let organizerEmail: string | null = null;
  const attendees: IcsAttendee[] = [];
  let startAtMs: number | null = null;
  let endAtMs: number | null = null;
  let allDay = false;
  let status: string | null = null;
  let durationMs: number | null = null;

  for (const line of lines) {
    const prop = parseIcsPropertyLine(line);
    if (!prop) continue;

    if (prop.name === "METHOD" && !inEvent && !method) {
      method = prop.value.trim().toUpperCase() || null;
      continue;
    }

    if (prop.name === "BEGIN" && prop.value.trim().toUpperCase() === "VEVENT") {
      if (!foundEvent) {
        inEvent = true;
        foundEvent = true;
        depth = 1;
      }
      continue;
    }

    if (inEvent) {
      if (prop.name === "BEGIN") {
        depth += 1;
        continue;
      }
      if (prop.name === "END") {
        depth -= 1;
        if (prop.value.trim().toUpperCase() === "VEVENT" && depth <= 0) {
          inEvent = false;
          break;
        }
        continue;
      }
      // Skip nested VALARM properties
      if (depth > 1) continue;

      switch (prop.name) {
        case "UID":
          uid = unescapeIcsText(prop.value) || null;
          break;
        case "SUMMARY":
          summary = unescapeIcsText(prop.value);
          break;
        case "DESCRIPTION": {
          const text = unescapeIcsText(prop.value);
          description = text ? text.slice(0, 4000) : null;
          break;
        }
        case "LOCATION":
          location = unescapeIcsText(prop.value) || null;
          break;
        case "STATUS":
          status = prop.value.trim().toUpperCase() || null;
          break;
        case "ORGANIZER":
          organizerName = prop.params.CN ? unescapeIcsText(prop.params.CN) : null;
          organizerEmail = stripMailto(prop.value) || null;
          break;
        case "ATTENDEE": {
          const email = stripMailto(prop.value);
          if (email) {
            attendees.push({
              name: prop.params.CN ? unescapeIcsText(prop.params.CN) : null,
              email,
              status: prop.params.PARTSTAT ? prop.params.PARTSTAT.trim().toUpperCase() : null,
            });
          }
          break;
        }
        case "DTSTART": {
          const parsed = parseIcsDateValue(prop.value, prop.params);
          if (parsed) {
            startAtMs = parsed.ms;
            allDay = parsed.allDay;
          }
          break;
        }
        case "DTEND": {
          const parsed = parseIcsDateValue(prop.value, prop.params);
          if (parsed) {
            endAtMs = parsed.ms;
          }
          break;
        }
        case "DURATION":
          durationMs = parseIcsDurationMs(prop.value);
          break;
      }
    }
  }

  if (!foundEvent) return null;
  if (!summary && startAtMs === null) return null;

  if (endAtMs === null && startAtMs !== null && durationMs !== null) {
    endAtMs = startAtMs + durationMs;
  }

  return {
    uid,
    summary: summary || "(日历邀请)",
    description,
    location,
    organizerName,
    organizerEmail,
    attendees,
    startAtMs,
    endAtMs,
    startIso: startAtMs !== null ? new Date(startAtMs).toISOString() : null,
    endIso: endAtMs !== null ? new Date(endAtMs).toISOString() : null,
    allDay,
    method,
    status,
  };
}

function decodeQuotedPrintable(input: string): Buffer {
  const cleaned = input.replace(/=\r?\n/g, "");
  const bytes: number[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i]!;
    if (ch === "=" && i + 2 < cleaned.length && /^[0-9A-Fa-f]{2}$/.test(cleaned.slice(i + 1, i + 3))) {
      bytes.push(parseInt(cleaned.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(cleaned.charCodeAt(i) & 0xff);
    }
  }
  return Buffer.from(bytes);
}

/**
 * Fallback extraction for multipart/alternative text/calendar parts when mailparser
 * treats them as alternative text rather than an attachment.
 */
export function extractIcsFromRawMime(rawSource: Buffer): string | null {
  const rawStr = rawSource.toString("latin1");
  const directMatch = /BEGIN:VCALENDAR[\s\S]*?END:VCALENDAR/i.exec(rawStr);
  if (directMatch && /BEGIN:VEVENT/i.test(directMatch[0])) {
    const decoded = rawSource
      .toString("utf8")
      .match(/BEGIN:VCALENDAR[\s\S]*?END:VCALENDAR/i);
    if (decoded?.[0]) return decoded[0];
  }

  if (!/text\/calendar/i.test(rawStr)) return null;

  const parts = rawStr.split(/\r?\n--[^\r\n]+/);
  for (const part of parts) {
    const sepMatch = /\r?\n\r?\n/.exec(part);
    if (!sepMatch) continue;
    const headers = part.slice(0, sepMatch.index);
    if (!/content-type\s*:\s*text\/calendar/i.test(headers)) continue;

    const body = part.slice(sepMatch.index + sepMatch[0].length).trim();
    if (!body) continue;

    const charsetMatch = /charset\s*=\s*"?([A-Za-z0-9_-]+)"?/i.exec(headers);
    const charset = (charsetMatch?.[1] || "utf-8").toLowerCase();
    const decoderCharset = charset === "gbk" || charset === "gb2312" ? "gb18030" : charset;

    let decodedBuf: Buffer;
    if (/content-transfer-encoding\s*:\s*base64/i.test(headers)) {
      decodedBuf = Buffer.from(body.replace(/\s+/g, ""), "base64");
    } else if (/content-transfer-encoding\s*:\s*quoted-printable/i.test(headers)) {
      decodedBuf = decodeQuotedPrintable(body);
    } else {
      decodedBuf = Buffer.from(body, "latin1");
    }

    try {
      const text = new TextDecoder(decoderCharset).decode(decodedBuf);
      if (/BEGIN:VCALENDAR/i.test(text) && /BEGIN:VEVENT/i.test(text)) {
        return text;
      }
    } catch {
      const utf8Text = decodedBuf.toString("utf8");
      if (/BEGIN:VCALENDAR/i.test(utf8Text) && /BEGIN:VEVENT/i.test(utf8Text)) {
        return utf8Text;
      }
    }
  }

  return null;
}

const ALLOWED_ICS_METHODS = new Set([
  "PUBLISH",
  "REQUEST",
  "REPLY",
  "ADD",
  "CANCEL",
  "REFRESH",
  "COUNTER",
  "DECLINECOUNTER",
]);

const ALLOWED_ICS_STATUSES = new Set(["TENTATIVE", "CONFIRMED", "CANCELLED"]);

const ALLOWED_ICS_PARTSTATS = new Set([
  "NEEDS-ACTION",
  "ACCEPTED",
  "DECLINED",
  "TENTATIVE",
  "DELEGATED",
]);

function stripIcsControlChars(val: string): string {
  return val.replace(/[\r\n\0]/g, "").trim();
}

function escapeIcsValue(val: string): string {
  return val
    .replace(/\0/g, "")
    .replace(/\\/g, "\\\\")
    .replace(/\r\n/g, "\\n")
    .replace(/\r/g, "")
    .replace(/\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

function sanitizeIcsParamCn(rawCn: string): string {
  return rawCn.replace(/[\r\n\0"]/g, "").trim();
}

function sanitizeIcsEmail(rawEmail: string): string {
  return rawEmail.replace(/[\r\n\0\s<>:;]/g, "").trim();
}

function formatUtcStamp(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
  );
}

function formatAllDayDate(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
}

export function serializeIcsEvent(event: IcsEventSummary): string {
  const now = Date.now();
  const rawMethod = stripIcsControlChars(event.method || "").toUpperCase();
  const safeMethod = ALLOWED_ICS_METHODS.has(rawMethod) ? rawMethod : "PUBLISH";
  const rawStatus = stripIcsControlChars(event.status || "").toUpperCase();
  const safeStatus = ALLOWED_ICS_STATUSES.has(rawStatus) ? rawStatus : null;
  const safeUid = stripIcsControlChars(event.uid || `maildock-${now}@local`) || `maildock-${now}@local`;

  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Maildock//Calendar Export//EN",
    `METHOD:${safeMethod}`,
    "BEGIN:VEVENT",
    `UID:${escapeIcsValue(safeUid)}`,
    `DTSTAMP:${formatUtcStamp(now)}`,
    `SUMMARY:${escapeIcsValue(stripIcsControlChars(event.summary || "(日历邀请)") || "(日历邀请)")}`,
  ];

  if (event.startAtMs !== null && Number.isFinite(event.startAtMs)) {
    lines.push(
      event.allDay
        ? `DTSTART;VALUE=DATE:${formatAllDayDate(event.startAtMs)}`
        : `DTSTART:${formatUtcStamp(event.startAtMs)}`
    );
  }
  if (event.endAtMs !== null && Number.isFinite(event.endAtMs)) {
    lines.push(
      event.allDay
        ? `DTEND;VALUE=DATE:${formatAllDayDate(event.endAtMs)}`
        : `DTEND:${formatUtcStamp(event.endAtMs)}`
    );
  }
  if (event.location) {
    const loc = escapeIcsValue(event.location);
    if (loc) lines.push(`LOCATION:${loc}`);
  }
  if (event.description) {
    const desc = escapeIcsValue(event.description);
    if (desc) lines.push(`DESCRIPTION:${desc}`);
  }
  if (event.organizerEmail) {
    const safeOrgEmail = sanitizeIcsEmail(event.organizerEmail);
    if (safeOrgEmail) {
      const safeCn = event.organizerName ? sanitizeIcsParamCn(event.organizerName) : "";
      const cn = safeCn ? `;CN="${safeCn}"` : "";
      lines.push(`ORGANIZER${cn}:mailto:${safeOrgEmail}`);
    }
  }
  for (const att of event.attendees) {
    const safeAttEmail = sanitizeIcsEmail(att.email);
    if (!safeAttEmail) continue;
    const safeCn = att.name ? sanitizeIcsParamCn(att.name) : "";
    const cn = safeCn ? `;CN="${safeCn}"` : "";
    const rawPs = stripIcsControlChars(att.status || "").toUpperCase();
    const ps = ALLOWED_ICS_PARTSTATS.has(rawPs) ? `;PARTSTAT=${rawPs}` : "";
    lines.push(`ATTENDEE${cn}${ps}:mailto:${safeAttEmail}`);
  }
  if (safeStatus) {
    lines.push(`STATUS:${safeStatus}`);
  }

  lines.push("END:VEVENT", "END:VCALENDAR");
  return `${lines.join("\r\n")}\r\n`;
}
