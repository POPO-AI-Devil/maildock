import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { SecurityConfigError, getStoragePaths } from "./config-isolation";
import { getMasterKey } from "./crypto";
import {
  MIN_AUTH_PASSWORD_LENGTH,
  hashPasswordScrypt,
  parseScryptHash,
  type ParsedScryptHash,
} from "./password";

export type MaildockMode = "local" | "online";

export interface PublicOriginInfo {
  origin: string;
  hostname: string;
  port: string;
  hostWithOptionalPort: string;
}

export interface LocalRuntimeConfig {
  mode: "local";
}

export interface OnlineRuntimeConfig {
  mode: "online";
  publicOrigin: PublicOriginInfo;
  trustProxy: boolean;
  authUsername: string;
  passwordHash: ParsedScryptHash;
  sessionSecret: Buffer;
}

export type RuntimeSecurityConfig = LocalRuntimeConfig | OnlineRuntimeConfig;

const MIN_SESSION_SECRET_BYTES = 32;

let cachedSessionSecret: Buffer | null = null;
let cachedSessionSecretSignature: string | null = null;

// Cache memory-derived scrypt hash for plaintext fallback so we only derive once per secret change
let cachedPlainPasswordDigest: string | null = null;
let cachedPlainPasswordHash: ParsedScryptHash | null = null;

export function getMaildockMode(): MaildockMode {
  const raw = process.env.MAILDOCK_MODE?.trim().toLowerCase();
  if (!raw || raw === "local") return "local";
  if (raw === "online") return "online";
  throw new SecurityConfigError(
    "INVALID_MAILDOCK_MODE",
    `MAILDOCK_MODE 配置无效（仅支持 local 或 online，收到：${raw}）。`
  );
}

export function isOnlineMode(): boolean {
  return getMaildockMode() === "online";
}

export function getTrustProxyEnabled(): boolean {
  const raw = process.env.MAILDOCK_TRUST_PROXY?.trim().toLowerCase();
  if (!raw || raw === "false" || raw === "0") return false;
  if (raw === "true" || raw === "1") return true;
  throw new SecurityConfigError(
    "INVALID_TRUST_PROXY",
    "MAILDOCK_TRUST_PROXY 配置无效，仅支持 true/1 或 false/0。"
  );
}

export function parseStrictPublicOrigin(rawOrigin: string | undefined): PublicOriginInfo {
  const trimmed = rawOrigin?.trim() ?? "";
  if (!trimmed) {
    throw new SecurityConfigError(
      "MISSING_PUBLIC_ORIGIN",
      "在线模式必须配置 MAILDOCK_PUBLIC_ORIGIN（例如 https://mail.example.com）。"
    );
  }
  if (/[\s\0\\@]/.test(trimmed)) {
    throw new SecurityConfigError(
      "INVALID_PUBLIC_ORIGIN",
      "MAILDOCK_PUBLIC_ORIGIN 包含非法字符或用户信息段（禁止 @ 或空白）。"
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new SecurityConfigError(
      "INVALID_PUBLIC_ORIGIN",
      "MAILDOCK_PUBLIC_ORIGIN 不是合法的 URL。"
    );
  }

  if (parsed.protocol !== "https:") {
    throw new SecurityConfigError(
      "INSECURE_PUBLIC_ORIGIN",
      "在线模式要求 MAILDOCK_PUBLIC_ORIGIN 必须使用 https:// 协议。"
    );
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new SecurityConfigError(
      "INVALID_PUBLIC_ORIGIN",
      "MAILDOCK_PUBLIC_ORIGIN 只能包含协议、域名和可选端口，不得包含路径、查询参数或用户信息。"
    );
  }

  const normalizedInput = trimmed.replace(/\/+$/, "");
  if (normalizedInput !== parsed.origin) {
    throw new SecurityConfigError(
      "INVALID_PUBLIC_ORIGIN",
      "MAILDOCK_PUBLIC_ORIGIN 不得包含多余路径或尾部非规范格式。"
    );
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    !hostname ||
    hostname === "0.0.0.0" ||
    hostname === "::" ||
    hostname === "[::]" ||
    hostname.includes("..") ||
    hostname.endsWith(".")
  ) {
    throw new SecurityConfigError(
      "INVALID_PUBLIC_ORIGIN",
      "MAILDOCK_PUBLIC_ORIGIN 域名或 IP 地址无效。"
    );
  }

  return {
    origin: parsed.origin,
    hostname,
    port: parsed.port || "443",
    hostWithOptionalPort: parsed.host.toLowerCase(),
  };
}

function assertHighEntropySecretBytes(buf: Buffer): Buffer {
  if (buf.length < MIN_SESSION_SECRET_BYTES) {
    throw new SecurityConfigError(
      "INVALID_SESSION_SECRET",
      "MAILDOCK_SESSION_SECRET 长度必须至少为 32 字节。"
    );
  }
  if (new Set(buf).size < 8) {
    throw new SecurityConfigError(
      "INVALID_SESSION_SECRET",
      "MAILDOCK_SESSION_SECRET 熵值过低，请使用至少 32 字节的随机密钥。"
    );
  }
  return buf;
}

function parseSessionSecretMaterial(raw: string): Buffer {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new SecurityConfigError(
      "INVALID_SESSION_SECRET",
      "MAILDOCK_SESSION_SECRET 不能为空。"
    );
  }

  // Pure hex strings must provide at least 64 hex chars (32 bytes)
  if (/^[0-9a-fA-F]+$/.test(trimmed)) {
    if (trimmed.length < MIN_SESSION_SECRET_BYTES * 2 || trimmed.length % 2 !== 0) {
      throw new SecurityConfigError(
        "INVALID_SESSION_SECRET",
        "十六进制格式的 MAILDOCK_SESSION_SECRET 长度至少需要 64 个字符（32 字节）。"
      );
    }
    return assertHighEntropySecretBytes(Buffer.from(trimmed, "hex"));
  }

  // Base64 encoded >= 32 bytes
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed) && trimmed.length % 4 === 0) {
    const b64 = Buffer.from(trimmed, "base64");
    if (
      b64.length >= MIN_SESSION_SECRET_BYTES &&
      b64.toString("base64").replace(/=+$/, "") === trimmed.replace(/=+$/, "")
    ) {
      return assertHighEntropySecretBytes(b64);
    }
  }

  // Raw high-entropy UTF-8 string >= 32 bytes
  return assertHighEntropySecretBytes(Buffer.from(trimmed, "utf8"));
}

function readOrInitSessionKeyFile(sessionKeyFilePath: string): Buffer {
  const keyDir = path.dirname(sessionKeyFilePath);
  fs.mkdirSync(keyDir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(keyDir, 0o700);
  } catch {
    // Ignore on filesystems without POSIX chmod support
  }

  if (fs.existsSync(sessionKeyFilePath)) {
    const stat = fs.statSync(sessionKeyFilePath);
    if (stat.isDirectory()) {
      throw new SecurityConfigError("INVALID_SESSION_KEY_FILE", "会话密钥路径指向了目录而非文件。");
    }
    try {
      fs.chmodSync(sessionKeyFilePath, 0o600);
    } catch {
      // Ignore on filesystems without POSIX chmod support
    }
    return parseSessionSecretMaterial(fs.readFileSync(sessionKeyFilePath, "utf8"));
  }

  const generated = crypto.randomBytes(MIN_SESSION_SECRET_BYTES);
  const hexKey = generated.toString("hex");
  try {
    const fd = fs.openSync(
      sessionKeyFilePath,
      fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL,
      0o600
    );
    try {
      fs.writeSync(fd, `${hexKey}\n`, 0, "utf8");
    } finally {
      fs.closeSync(fd);
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "EEXIST") {
      return parseSessionSecretMaterial(fs.readFileSync(sessionKeyFilePath, "utf8"));
    }
    throw err;
  }

  return generated;
}

export function getSessionSecret(): Buffer {
  const paths = getStoragePaths();
  const envSecret = process.env.MAILDOCK_SESSION_SECRET?.trim();
  const signature = envSecret
    ? `env:${crypto.createHash("sha256").update(envSecret).digest("hex")}`
    : `file:${paths.sessionKeyFilePath}`;

  if (cachedSessionSecret && cachedSessionSecretSignature === signature) {
    return cachedSessionSecret;
  }

  const secret = envSecret
    ? parseSessionSecretMaterial(envSecret)
    : readOrInitSessionKeyFile(paths.sessionKeyFilePath);

  cachedSessionSecret = secret;
  cachedSessionSecretSignature = signature;
  return secret;
}

export function resetSessionSecretCache(): void {
  if (cachedSessionSecret) {
    cachedSessionSecret.fill(0);
    cachedSessionSecret = null;
  }
  cachedSessionSecretSignature = null;
  cachedPlainPasswordDigest = null;
  cachedPlainPasswordHash = null;
}

function resolveOnlinePasswordVerifier(): ParsedScryptHash {
  const rawHash = process.env.MAILDOCK_AUTH_PASSWORD_HASH?.trim();
  if (rawHash) {
    return parseScryptHash(rawHash);
  }

  const rawPlain = process.env.MAILDOCK_AUTH_PASSWORD;
  if (rawPlain !== undefined && rawPlain.length > 0) {
    if (rawPlain.length < MIN_AUTH_PASSWORD_LENGTH || !rawPlain.trim()) {
      throw new SecurityConfigError(
        "WEAK_AUTH_PASSWORD",
        `明文 MAILDOCK_AUTH_PASSWORD 长度不能少于 ${MIN_AUTH_PASSWORD_LENGTH} 个字符，生产环境强烈建议使用 MAILDOCK_AUTH_PASSWORD_HASH。`
      );
    }
    if (/[\0]/.test(rawPlain)) {
      throw new SecurityConfigError(
        "INVALID_AUTH_PASSWORD",
        "MAILDOCK_AUTH_PASSWORD 包含非法空字节字符。"
      );
    }

    const digest = crypto.createHash("sha256").update(rawPlain, "utf8").digest("hex");
    if (cachedPlainPasswordDigest === digest && cachedPlainPasswordHash) {
      return cachedPlainPasswordHash;
    }

    // Derive in memory only; never persist or log plaintext password
    const derivedStr = hashPasswordScrypt(rawPlain);
    const parsed = parseScryptHash(derivedStr);
    cachedPlainPasswordDigest = digest;
    cachedPlainPasswordHash = parsed;
    return parsed;
  }

  throw new SecurityConfigError(
    "MISSING_AUTH_PASSWORD",
    "在线模式必须设置 MAILDOCK_AUTH_PASSWORD_HASH（推荐，可通过 npm run hash-password 生成）或至少 12 位的 MAILDOCK_AUTH_PASSWORD。"
  );
}

export function getRuntimeSecurityConfig(): RuntimeSecurityConfig {
  const mode = getMaildockMode();
  // Fail closed on invalid MAILDOCK_MASTER_KEY or key/data isolation violations at startup & per guard
  getMasterKey();

  if (mode === "local") {
    return { mode: "local" };
  }

  const publicOrigin = parseStrictPublicOrigin(process.env.MAILDOCK_PUBLIC_ORIGIN);
  const trustProxy = getTrustProxyEnabled();

  const authUsername = process.env.MAILDOCK_AUTH_USERNAME?.trim() ?? "";
  if (!authUsername || authUsername.length > 128 || /[\r\n\0]/.test(authUsername)) {
    throw new SecurityConfigError(
      "MISSING_AUTH_USERNAME",
      "在线模式必须配置有效的 MAILDOCK_AUTH_USERNAME（非空且不含控制字符）。"
    );
  }

  const passwordHash = resolveOnlinePasswordVerifier();
  const sessionSecret = getSessionSecret();

  return {
    mode: "online",
    publicOrigin,
    trustProxy,
    authUsername,
    passwordHash,
    sessionSecret,
  };
}

export function enforceStartupSecurityConfigOrExit(): RuntimeSecurityConfig {
  try {
    return getRuntimeSecurityConfig();
  } catch (err) {
    const message =
      err instanceof SecurityConfigError
        ? err.message
        : "在线模式安全配置无效，服务已拒绝启动（Fail-Closed）。";
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "error",
        msg: "Maildock startup aborted due to invalid security configuration (Fail-Closed)",
        code: err instanceof SecurityConfigError ? err.code : "CONFIG_ERROR",
        reason: message,
      })
    );
    process.exit(1);
  }
}
