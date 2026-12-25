import net from "node:net";
import tls from "node:tls";

export interface MockImapMessage {
  uid: number;
  flags: Set<string>;
  raw: Buffer;
}

export interface MockImapMailbox {
  name: string;
  attributes: string[];
  delimiter: string;
  uidValidity: number;
  nextUid: number;
  messages: MockImapMessage[];
}

export interface MockImapServerOptions {
  cert: string;
  key: string;
  expectedUser: string;
  expectedPass: string;
  expectedAccessToken?: string;
  requireIdBeforeSelect?: boolean;
  requirePostAuthId?: boolean;
  failNextConnectCount?: number;
  allowCreateMailbox?: boolean;
  emitCopyUid?: boolean;
  failStore?: boolean;
  failMove?: boolean;
}

interface PendingLiteralCommand {
  accumulated: string;
  literalBytesRemaining: number;
  literalChunks: Buffer[];
}

export class MockImapServer {
  private server: tls.Server;
  private sockets = new Set<net.Socket>();
  public port = 0;
  public mailboxes = new Map<string, MockImapMailbox>();
  public receivedIdCommands: Array<{ authenticated: boolean; raw: string }> = [];
  public receivedAuthMethods: string[] = [];
  public remainingConnectFailures: number;
  private options: MockImapServerOptions;

  constructor(options: MockImapServerOptions) {
    this.options = options;
    this.remainingConnectFailures = options.failNextConnectCount ?? 0;

    this.addMailbox("INBOX", ["\\HasNoChildren"]);
    this.server = tls.createServer(
      {
        cert: options.cert,
        key: options.key,
        minVersion: "TLSv1.2",
      },
      (socket) => this.handleConnection(socket)
    );
  }

  public addMailbox(
    name: string,
    attributes: string[] = ["\\HasNoChildren"],
    uidValidity = 1001
  ): MockImapMailbox {
    const existing = this.mailboxes.get(name);
    if (existing) return existing;
    const mb: MockImapMailbox = {
      name,
      attributes,
      delimiter: "/",
      uidValidity,
      nextUid: 1,
      messages: [],
    };
    this.mailboxes.set(name, mb);
    return mb;
  }

  public appendMessage(mailboxName: string, raw: Buffer, flags: string[] = []): number {
    const mb = this.mailboxes.get(mailboxName);
    if (!mb) throw new Error(`Mailbox not found: ${mailboxName}`);
    const uid = mb.nextUid++;
    mb.messages.push({
      uid,
      flags: new Set(flags),
      raw,
    });
    return uid;
  }

  public async start(): Promise<number> {
    await new Promise<void>((resolve) => {
      this.server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = this.server.address();
    if (!addr || typeof addr === "string") {
      throw new Error("Failed to bind MockImapServer");
    }
    this.port = addr.port;
    return this.port;
  }

  public async stop(): Promise<void> {
    for (const sock of this.sockets) {
      sock.destroy();
    }
    this.sockets.clear();
    await new Promise<void>((resolve) => {
      this.server.close(() => resolve());
    });
  }

  private findMailbox(requestedName: string): MockImapMailbox | undefined {
    if (requestedName.toUpperCase() === "INBOX") {
      return this.mailboxes.get("INBOX");
    }
    return this.mailboxes.get(requestedName);
  }

  private handleConnection(socket: tls.TLSSocket): void {
    this.sockets.add(socket);
    socket.on("close", () => this.sockets.delete(socket));

    if (this.remainingConnectFailures > 0) {
      this.remainingConnectFailures -= 1;
      socket.destroy();
      return;
    }

    let authenticated = false;
    let receivedPreOrPostId = false;
    let receivedPostAuthId = false;
    let selectedMailbox: MockImapMailbox | null = null;
    let awaitingContinuationTag: string | null = null;
    let awaitingAuthMechanism: "PLAIN" | "XOAUTH2" | null = null;
    let rawBuf = Buffer.alloc(0);
    let pendingLiteral: PendingLiteralCommand | null = null;

    const authCaps = this.options.expectedAccessToken ? "AUTH=XOAUTH2 AUTH=PLAIN SASL-IR" : "AUTH=PLAIN";
    const capString = `IMAP4rev1 ${authCaps} ID SPECIAL-USE UIDPLUS MOVE LITERAL+`;

    socket.write(`* OK [CAPABILITY ${capString}] Maildock Mock IMAP ready\r\n`);

    const verifyXoauth2Payload = (rawBase64: string): boolean => {
      if (!this.options.expectedAccessToken) return false;
      const decoded = Buffer.from(rawBase64.trim(), "base64").toString("utf8");
      const fields = decoded.split("\x01");
      let user = "";
      let authHeader = "";
      for (const field of fields) {
        if (field.toLowerCase().startsWith("user=")) {
          user = field.slice(5);
        } else if (field.toLowerCase().startsWith("auth=")) {
          authHeader = field.slice(5);
        }
      }
      return (
        user === this.options.expectedUser &&
        authHeader === `Bearer ${this.options.expectedAccessToken}`
      );
    };

    const processLine = (line: string) => {
      if (awaitingContinuationTag) {
        const tag = awaitingContinuationTag;
        const mech = awaitingAuthMechanism ?? "PLAIN";
        awaitingContinuationTag = null;
        awaitingAuthMechanism = null;
        if (mech === "XOAUTH2") {
          if (verifyXoauth2Payload(line)) {
            authenticated = true;
            socket.write(
              `${tag} OK [CAPABILITY IMAP4rev1 ID SPECIAL-USE UIDPLUS MOVE LITERAL+] AUTHENTICATE completed\r\n`
            );
          } else {
            socket.write(`${tag} NO [AUTHENTICATIONFAILED] Invalid XOAUTH2 token\r\n`);
          }
          return;
        }
        const decoded = Buffer.from(line.trim(), "base64").toString("utf8");
        const parts = decoded.split("\0");
        const user = parts[1] ?? "";
        const pass = parts[2] ?? "";
        if (user === this.options.expectedUser && pass === this.options.expectedPass) {
          authenticated = true;
          socket.write(
            `${tag} OK [CAPABILITY IMAP4rev1 ID SPECIAL-USE UIDPLUS MOVE LITERAL+] AUTHENTICATE completed\r\n`
          );
        } else {
          socket.write(`${tag} NO [AUTHENTICATIONFAILED] Invalid credentials\r\n`);
        }
        return;
      }

      const match = line.match(/^([^\s]+)\s+([^\s]+)(?:\s+(.*))?$/);
      if (!match) return;
      const tag = match[1]!;
      const cmd = match[2]!.toUpperCase();
      const rest = match[3] ?? "";

      if (cmd === "CAPABILITY") {
        socket.write(`* CAPABILITY ${capString}\r\n`);
        socket.write(`${tag} OK CAPABILITY completed\r\n`);
        return;
      }

      if (cmd === "ID") {
        this.receivedIdCommands.push({ authenticated, raw: rest });
        receivedPreOrPostId = true;
        if (authenticated) receivedPostAuthId = true;
        socket.write('* ID ("name" "MaildockMockIMAP" "version" "1.0")\r\n');
        socket.write(`${tag} OK ID completed\r\n`);
        return;
      }

      if (cmd === "LOGIN") {
        this.receivedAuthMethods.push("LOGIN");
        const args = parseImapTokens(rest);
        const user = args[0] ?? "";
        const pass = args[1] ?? "";
        if (user === this.options.expectedUser && pass === this.options.expectedPass) {
          authenticated = true;
          socket.write(`${tag} OK LOGIN completed\r\n`);
        } else {
          socket.write(`${tag} NO [AUTHENTICATIONFAILED] Invalid username or auth code\r\n`);
        }
        return;
      }

      if (cmd === "AUTHENTICATE") {
        const args = rest.trim().split(/\s+/);
        const mech = args[0]?.toUpperCase();
        if (mech === "XOAUTH2" && this.options.expectedAccessToken) {
          this.receivedAuthMethods.push("XOAUTH2");
          if (args[1]) {
            if (verifyXoauth2Payload(args[1])) {
              authenticated = true;
              socket.write(`${tag} OK AUTHENTICATE completed\r\n`);
            } else {
              socket.write(`${tag} NO [AUTHENTICATIONFAILED] Invalid XOAUTH2 token\r\n`);
            }
          } else {
            awaitingContinuationTag = tag;
            awaitingAuthMechanism = "XOAUTH2";
            socket.write("+ \r\n");
          }
          return;
        }
        if (mech === "PLAIN") {
          this.receivedAuthMethods.push("PLAIN");
          if (args[1]) {
            const decoded = Buffer.from(args[1], "base64").toString("utf8");
            const parts = decoded.split("\0");
            if (parts[1] === this.options.expectedUser && parts[2] === this.options.expectedPass) {
              authenticated = true;
              socket.write(`${tag} OK AUTHENTICATE completed\r\n`);
            } else {
              socket.write(`${tag} NO [AUTHENTICATIONFAILED] Invalid credentials\r\n`);
            }
          } else {
            awaitingContinuationTag = tag;
            awaitingAuthMechanism = "PLAIN";
            socket.write("+ \r\n");
          }
          return;
        }
        socket.write(`${tag} NO Unsupported auth mechanism\r\n`);
        return;
      }

      if (cmd === "LOGOUT") {
        socket.write("* BYE Mock IMAP logging out\r\n");
        socket.write(`${tag} OK LOGOUT completed\r\n`);
        socket.end();
        return;
      }

      if (cmd === "NOOP") {
        socket.write(`${tag} OK NOOP completed\r\n`);
        return;
      }

      if (!authenticated) {
        socket.write(`${tag} NO Authenticate first\r\n`);
        return;
      }

      if (cmd === "NAMESPACE") {
        socket.write('* NAMESPACE (("" "/")) NIL NIL\r\n');
        socket.write(`${tag} OK NAMESPACE completed\r\n`);
        return;
      }

      if (cmd === "ENABLE") {
        socket.write(`${tag} OK ENABLE completed\r\n`);
        return;
      }

      if (cmd === "LIST" || cmd === "LSUB") {
        const args = parseImapTokens(rest);
        const reference = args[0] ?? "";
        const pattern = args[1] ?? "*";
        const respName = cmd;

        if (pattern === "") {
          // RFC 3501 delimiter/root probe
          socket.write(`* ${respName} (\\Noselect) "/" ""\r\n`);
        } else {
          for (const mb of this.mailboxes.values()) {
            if (reference && !mb.name.startsWith(reference)) {
              continue;
            }
            const attrs = mb.attributes.join(" ");
            socket.write(`* ${respName} (${attrs}) "${mb.delimiter}" "${mb.name}"\r\n`);
          }
        }
        socket.write(`${tag} OK ${cmd} completed\r\n`);
        return;
      }

      if (cmd === "CREATE") {
        const args = parseImapTokens(rest);
        const mbName = args[0] ?? "";
        if (!this.options.allowCreateMailbox || !mbName) {
          socket.write(`${tag} NO Cannot create mailbox\r\n`);
          return;
        }
        this.addMailbox(mbName, ["\\HasNoChildren"]);
        socket.write(`${tag} OK CREATE completed\r\n`);
        return;
      }

      if (cmd === "SELECT" || cmd === "EXAMINE") {
        if (this.options.requireIdBeforeSelect && !receivedPreOrPostId) {
          socket.write(`${tag} NO Unsafe Login. Please send IMAP ID.\r\n`);
          return;
        }
        if (this.options.requirePostAuthId && !receivedPostAuthId) {
          socket.write(`${tag} NO Unsafe Login. Post-auth IMAP ID required.\r\n`);
          return;
        }
        const args = parseImapTokens(rest);
        const mbName = args[0] ?? "";
        const mb = this.findMailbox(mbName);
        if (!mb) {
          socket.write(`${tag} NO [NONEXISTENT] Mailbox does not exist\r\n`);
          return;
        }
        selectedMailbox = mb;
        socket.write(`* ${mb.messages.length} EXISTS\r\n`);
        socket.write("* 0 RECENT\r\n");
        socket.write(`* OK [UIDVALIDITY ${mb.uidValidity}] UIDs valid\r\n`);
        socket.write(`* OK [UIDNEXT ${mb.nextUid}] Predicted next UID\r\n`);
        socket.write("* FLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft)\r\n");
        socket.write("* OK [PERMANENTFLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft \\*)]\r\n");
        socket.write(`${tag} OK [READ-WRITE] ${cmd} completed\r\n`);
        return;
      }

      if (cmd === "UID") {
        if (!selectedMailbox) {
          socket.write(`${tag} BAD No mailbox selected\r\n`);
          return;
        }
        const subMatch = rest.match(/^([^\s]+)\s+(.*)$/);
        if (!subMatch) {
          socket.write(`${tag} BAD Invalid UID command\r\n`);
          return;
        }
        const subCmd = subMatch[1]!.toUpperCase();
        const subRest = subMatch[2]!;

        if (subCmd === "SEARCH") {
          const upper = subRest.toUpperCase();
          let matched = selectedMailbox.messages;
          const uidRangeMatch = upper.match(/\bUID\s+(\d+):(\d+|\*)/);
          if (uidRangeMatch) {
            const start = Number(uidRangeMatch[1]);
            const end = uidRangeMatch[2] === "*" ? Number.MAX_SAFE_INTEGER : Number(uidRangeMatch[2]);
            matched = matched.filter((m) => m.uid >= start && m.uid <= end);
          }
          const headerMatch = subRest.match(/HEADER\s+MESSAGE-ID\s+"?([^"\s]+)"?/i);
          if (headerMatch) {
            const targetMsgId = headerMatch[1]!.toLowerCase();
            matched = matched.filter((m) =>
              m.raw.toString("utf8").toLowerCase().includes(targetMsgId)
            );
          }
          const sinceMatch = upper.match(/\bSINCE\s+(\d{1,2}-[A-Z]{3}-\d{4})/);
          if (sinceMatch) {
            const sinceMs = parseImapSearchDateMs(sinceMatch[1]!);
            if (sinceMs !== null) {
              matched = matched.filter((m) => {
                const msgMs = extractMessageDateMs(m.raw);
                return msgMs === null || msgMs >= sinceMs;
              });
            }
          }
          const beforeMatch = upper.match(/\bBEFORE\s+(\d{1,2}-[A-Z]{3}-\d{4})/);
          if (beforeMatch) {
            const beforeMs = parseImapSearchDateMs(beforeMatch[1]!);
            if (beforeMs !== null) {
              matched = matched.filter((m) => {
                const msgMs = extractMessageDateMs(m.raw);
                return msgMs === null || msgMs < beforeMs;
              });
            }
          }
          const uids = matched.map((m) => m.uid).join(" ");
          socket.write(`* SEARCH${uids ? ` ${uids}` : ""}\r\n`);
          socket.write(`${tag} OK UID SEARCH completed\r\n`);
          return;
        }

        if (subCmd === "FETCH") {
          const fetchMatch = subRest.match(/^([^\s]+)\s+(.*)$/);
          if (!fetchMatch) {
            socket.write(`${tag} BAD Invalid UID FETCH\r\n`);
            return;
          }
          const setStr = fetchMatch[1]!;
          const what = fetchMatch[2]!.toUpperCase();
          const targetMsgs = filterByUidSet(selectedMailbox.messages, setStr);

          for (const m of targetMsgs) {
            const seq = selectedMailbox.messages.indexOf(m) + 1;
            const flagList = Array.from(m.flags).join(" ");
            const wantsBody =
              what.includes("BODY[]") ||
              what.includes("BODY.PEEK[]") ||
              /\bRFC822\b(?!\.SIZE)/.test(what);
            if (wantsBody) {
              socket.write(
                `* ${seq} FETCH (UID ${m.uid} FLAGS (${flagList}) BODY[] {${m.raw.length}}\r\n`
              );
              socket.write(m.raw);
              socket.write(")\r\n");
            } else if (what.includes("RFC822.SIZE")) {
              socket.write(
                `* ${seq} FETCH (UID ${m.uid} RFC822.SIZE ${m.raw.length})\r\n`
              );
            } else {
              socket.write(`* ${seq} FETCH (UID ${m.uid} FLAGS (${flagList}))\r\n`);
            }
          }
          socket.write(`${tag} OK UID FETCH completed\r\n`);
          return;
        }

        if (subCmd === "STORE") {
          if (this.options.failStore) {
            socket.write(`${tag} NO Store rejected by server\r\n`);
            return;
          }
          const storeMatch = subRest.match(/^([^\s]+)\s+([+-]?FLAGS(?:\.SILENT)?)\s+\(([^)]*)\)/i);
          if (!storeMatch) {
            socket.write(`${tag} BAD Invalid UID STORE\r\n`);
            return;
          }
          const setStr = storeMatch[1]!;
          const action = storeMatch[2]!.toUpperCase();
          const flags = storeMatch[3]!.split(/\s+/).filter(Boolean);
          const targetMsgs = filterByUidSet(selectedMailbox.messages, setStr);

          for (const m of targetMsgs) {
            if (action.startsWith("+")) {
              for (const f of flags) m.flags.add(f);
            } else if (action.startsWith("-")) {
              for (const f of flags) m.flags.delete(f);
            } else {
              m.flags = new Set(flags);
            }
            if (!action.includes(".SILENT")) {
              const seq = selectedMailbox.messages.indexOf(m) + 1;
              socket.write(
                `* ${seq} FETCH (UID ${m.uid} FLAGS (${Array.from(m.flags).join(" ")}))\r\n`
              );
            }
          }
          socket.write(`${tag} OK UID STORE completed\r\n`);
          return;
        }

        if (subCmd === "MOVE") {
          if (this.options.failMove) {
            socket.write(`${tag} NO Move rejected by server\r\n`);
            return;
          }
          const spaceIdx = subRest.indexOf(" ");
          if (spaceIdx < 0) {
            socket.write(`${tag} BAD Invalid UID MOVE\r\n`);
            return;
          }
          const setStr = subRest.slice(0, spaceIdx);
          const destTokens = parseImapTokens(subRest.slice(spaceIdx + 1));
          const destName = destTokens[0] ?? "";
          const destMb = this.findMailbox(destName);
          if (!destMb) {
            socket.write(`${tag} NO [TRYCREATE] Destination mailbox not found\r\n`);
            return;
          }
          const toMove = filterByUidSet(selectedMailbox.messages, setStr);
          const srcUids: number[] = [];
          const destUids: number[] = [];
          for (const m of toMove) {
            const seq = selectedMailbox.messages.indexOf(m) + 1;
            const newUid = destMb.nextUid++;
            srcUids.push(m.uid);
            destUids.push(newUid);
            destMb.messages.push({ uid: newUid, flags: new Set(m.flags), raw: m.raw });
            selectedMailbox.messages = selectedMailbox.messages.filter((item) => item.uid !== m.uid);
            socket.write(`* ${seq} EXPUNGE\r\n`);
          }
          if (this.options.emitCopyUid !== false && srcUids.length > 0) {
            socket.write(
              `* OK [COPYUID ${destMb.uidValidity} ${srcUids.join(",")} ${destUids.join(",")}] Moved\r\n`
            );
          }
          socket.write(`${tag} OK UID MOVE completed\r\n`);
          return;
        }

        if (subCmd === "EXPUNGE") {
          const setStr = subRest.trim();
          const toDelete = new Set(filterByUidSet(selectedMailbox.messages, setStr).map((m) => m.uid));
          selectedMailbox.messages = selectedMailbox.messages.filter(
            (m) => !(toDelete.has(m.uid) && m.flags.has("\\Deleted"))
          );
          socket.write(`${tag} OK UID EXPUNGE completed\r\n`);
          return;
        }
      }

      if (cmd === "EXPUNGE" && selectedMailbox) {
        selectedMailbox.messages = selectedMailbox.messages.filter((m) => !m.flags.has("\\Deleted"));
        socket.write(`${tag} OK EXPUNGE completed\r\n`);
        return;
      }

      socket.write(`${tag} BAD Unsupported command ${cmd}\r\n`);
    };

    const drainBuffer = () => {
      while (rawBuf.length > 0) {
        if (pendingLiteral) {
          const take = Math.min(pendingLiteral.literalBytesRemaining, rawBuf.length);
          pendingLiteral.literalChunks.push(rawBuf.subarray(0, take));
          rawBuf = rawBuf.subarray(take);
          pendingLiteral.literalBytesRemaining -= take;

          if (pendingLiteral.literalBytesRemaining > 0) {
            return;
          }

          const literalText = Buffer.concat(pendingLiteral.literalChunks).toString("utf8");
          const quotedLiteral = `"${literalText.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
          const prefix = pendingLiteral.accumulated;
          pendingLiteral = null;

          // Prepend the resolved quoted literal to the remaining line buffer
          rawBuf = Buffer.concat([Buffer.from(prefix + quotedLiteral, "utf8"), rawBuf]);
          continue;
        }

        const crlfIdx = rawBuf.indexOf("\r\n");
        if (crlfIdx < 0) return;

        const lineText = rawBuf.subarray(0, crlfIdx).toString("utf8");
        rawBuf = rawBuf.subarray(crlfIdx + 2);

        const litMatch = lineText.match(/^(.*)\{(\d+)(\+)?\}$/);
        if (litMatch) {
          const byteCount = Number(litMatch[2]);
          const isLiteralPlus = Boolean(litMatch[3]);
          if (!isLiteralPlus) {
            socket.write("+ Ready for literal data\r\n");
          }
          pendingLiteral = {
            accumulated: litMatch[1]!,
            literalBytesRemaining: byteCount,
            literalChunks: [],
          };
          continue;
        }

        if (lineText.length > 0 || awaitingContinuationTag) {
          processLine(lineText);
        }
      }
    };

    socket.on("data", (chunk: Buffer) => {
      rawBuf = Buffer.concat([rawBuf, chunk]);
      drainBuffer();
    });
  }
}

function parseImapTokens(input: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  while (i < input.length) {
    while (i < input.length && input[i] === " ") i++;
    if (i >= input.length) break;
    if (input[i] === '"') {
      i++;
      let val = "";
      while (i < input.length && input[i] !== '"') {
        if (input[i] === "\\" && i + 1 < input.length) {
          val += input[i + 1];
          i += 2;
        } else {
          val += input[i];
          i++;
        }
      }
      i++;
      tokens.push(val);
    } else {
      let val = "";
      while (i < input.length && input[i] !== " ") {
        val += input[i];
        i++;
      }
      tokens.push(val);
    }
  }
  return tokens;
}

function parseImapSearchDateMs(token: string): number | null {
  const months: Record<string, number> = {
    JAN: 0,
    FEB: 1,
    MAR: 2,
    APR: 3,
    MAY: 4,
    JUN: 5,
    JUL: 6,
    AUG: 7,
    SEP: 8,
    OCT: 9,
    NOV: 10,
    DEC: 11,
  };
  const m = /^(\d{1,2})-([A-Z]{3})-(\d{4})$/i.exec(token.trim());
  if (!m) return null;
  const day = Number(m[1]);
  const monthIdx = months[m[2]!.toUpperCase()];
  const year = Number(m[3]);
  if (monthIdx === undefined || !Number.isFinite(day) || !Number.isFinite(year)) return null;
  return Date.UTC(year, monthIdx, day, 0, 0, 0);
}

function extractMessageDateMs(raw: Buffer): number | null {
  const head = raw.subarray(0, Math.min(raw.length, 4096)).toString("utf8");
  const m = /^Date:\s*(.+)$/im.exec(head);
  if (!m) return null;
  const parsed = Date.parse(m[1]!.trim());
  if (!Number.isFinite(parsed)) return null;
  const d = new Date(parsed);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0);
}

function filterByUidSet(messages: MockImapMessage[], setStr: string): MockImapMessage[] {
  const ranges = setStr.split(",");
  const matched: MockImapMessage[] = [];
  const maxUid = messages.reduce((acc, m) => Math.max(acc, m.uid), 0);

  for (const m of messages) {
    const inRange = ranges.some((part) => {
      if (part.includes(":")) {
        const [rawA, rawB] = part.split(":");
        const a = rawA === "*" ? maxUid : Number(rawA);
        const b = rawB === "*" ? maxUid : Number(rawB);
        const lo = Math.min(a, b);
        const hi = Math.max(a, b);
        return m.uid >= lo && m.uid <= hi;
      }
      const single = part === "*" ? maxUid : Number(part);
      return m.uid === single;
    });
    if (inRange) matched.push(m);
  }
  return matched;
}
