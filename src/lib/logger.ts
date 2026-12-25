const SENSITIVE_KEY_PATTERN =
  /^(pass(word)?(hash)?|currentpassword|newpassword|secret|authcode|encryptedsecret|token|authorization|cookie|masterkey|sessionsecret|key|privatekey|apikey|x-maildock-csrf|maildock_auth_password(_hash)?|maildock_session(_secret)?|totpsecret|pendingtotpsecret|totpcode|recoverycode(s|hashes)?|challengetoken|codeverifier|clientsecret|encryptedoauthtokens|accesstoken|refreshtoken|idtoken|otpauthuri)$/i;

const SECRET_STRING_PATTERNS: Array<[RegExp, string]> = [
  [/v1:[A-Za-z0-9+/=_-]+:[A-Za-z0-9+/=_-]+:[A-Za-z0-9+/=_-]+/g, "[REDACTED_CIPHERTEXT]"],
  [/scrypt:\d+:\d+:\d+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+/g, "[REDACTED_PASSWORD_HASH]"],
  [/\bt1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[REDACTED_CHALLENGE_TOKEN]"],
  [/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[REDACTED]"],
  [/((?:PASS|LOGIN|PLAIN)\s+)[^\r\n]+/gi, "$1[REDACTED]"],
  [/(password|passwordHash|secret|authCode|token|masterKey|sessionSecret|maildock_session|maildock_oauth_tx|client_secret|code_verifier|refresh_token|access_token|id_token)=([^&\s;]+)/gi, "$1=[REDACTED]"],
];

export function redactString(input: string): string {
  let out = input;
  for (const [pattern, replacement] of SECRET_STRING_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 5) return "[TRUNCATED]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return redactString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactString(value.message),
      code: (value as NodeJS.ErrnoException).code,
    };
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactValue(v, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

type LogLevel = "info" | "warn" | "error" | "debug";

function emit(level: LogLevel, message: string, meta?: Record<string, unknown>): void {
  if (level === "debug" && process.env.MAILDOCK_DEBUG !== "1") {
    return;
  }
  const entry = {
    ts: new Date().toISOString(),
    level,
    msg: redactString(message),
    ...(meta ? { meta: redactValue(meta) } : {}),
  };
  const line = JSON.stringify(entry);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.info(line);
  }
}

export const logger = {
  info: (message: string, meta?: Record<string, unknown>) => emit("info", message, meta),
  warn: (message: string, meta?: Record<string, unknown>) => emit("warn", message, meta),
  error: (message: string, meta?: Record<string, unknown>) => emit("error", message, meta),
  debug: (message: string, meta?: Record<string, unknown>) => emit("debug", message, meta),
};
