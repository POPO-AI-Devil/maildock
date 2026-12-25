import { SMTPServer } from "smtp-server";

export interface CapturedSmtpMessage {
  mailFrom: string;
  rcptTo: string[];
  raw: Buffer;
}

export interface MockSmtpServerOptions {
  cert: string;
  key: string;
  expectedUser: string;
  expectedPass: string;
}

export class MockSmtpServer {
  private server: SMTPServer;
  public port = 0;
  public receivedMessages: CapturedSmtpMessage[] = [];

  constructor(options: MockSmtpServerOptions) {
    this.server = new SMTPServer({
      secure: true,
      cert: options.cert,
      key: options.key,
      authMethods: ["PLAIN", "LOGIN"],
      disabledCommands: [],
      onAuth: (auth, _session, callback) => {
        if (auth.username === options.expectedUser && auth.password === options.expectedPass) {
          callback(null, { user: auth.username });
        } else {
          callback(new Error("Invalid SMTP auth code"));
        }
      },
      onData: (stream, session, callback) => {
        const chunks: Buffer[] = [];
        stream.on("data", (chunk: Buffer) => chunks.push(chunk));
        stream.on("end", () => {
          this.receivedMessages.push({
            mailFrom: session.envelope.mailFrom ? session.envelope.mailFrom.address : "",
            rcptTo: session.envelope.rcptTo.map((r) => r.address),
            raw: Buffer.concat(chunks),
          });
          callback();
        });
      },
    });
  }

  public async start(): Promise<number> {
    await new Promise<void>((resolve) => {
      this.server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = this.server.server.address();
    if (!addr || typeof addr === "string") {
      throw new Error("Failed to bind MockSmtpServer");
    }
    this.port = addr.port;
    return this.port;
  }

  public async stop(): Promise<void> {
    await new Promise<void>((resolve) => {
      this.server.close(() => resolve());
    });
  }
}
