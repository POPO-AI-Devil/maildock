import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { SecurityConfigError, getStoragePaths } from "./config-isolation";

const KEY_LENGTH_BYTES = 32;
const IV_LENGTH_BYTES = 12;
const ENVELOPE_VERSION = "v1";

let cachedMasterKey: Buffer | null = null;
let cachedKeySourceSignature: string | null = null;

function parseKeyMaterial(raw: string): Buffer {
  const trimmed = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }
  const b64 = Buffer.from(trimmed, "base64");
  if (b64.length === KEY_LENGTH_BYTES && b64.toString("base64").replace(/=+$/, "") === trimmed.replace(/=+$/, "")) {
    return b64;
  }
  throw new SecurityConfigError(
    "INVALID_MASTER_KEY",
    "主密钥格式无效：必须为 32 字节（64 位十六进制或 Base64 编码）。"
  );
}

function readOrInitKeyFile(keyFilePath: string): Buffer {
  const keyDir = path.dirname(keyFilePath);
  fs.mkdirSync(keyDir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(keyDir, 0o700);
  } catch {
    // Ignore on filesystems without POSIX chmod support
  }

  if (fs.existsSync(keyFilePath)) {
    const stat = fs.statSync(keyFilePath);
    if (stat.isDirectory()) {
      throw new SecurityConfigError("INVALID_KEY_FILE", "密钥路径指向了目录而非文件。");
    }
    try {
      fs.chmodSync(keyFilePath, 0o600);
    } catch {
      // Ignore on filesystems without POSIX chmod support
    }
    const content = fs.readFileSync(keyFilePath, "utf8");
    return parseKeyMaterial(content);
  }

  const generated = crypto.randomBytes(KEY_LENGTH_BYTES);
  const hexKey = generated.toString("hex");
  try {
    const fd = fs.openSync(keyFilePath, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600);
    try {
      fs.writeSync(fd, `${hexKey}\n`, 0, "utf8");
    } finally {
      fs.closeSync(fd);
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "EEXIST") {
      return parseKeyMaterial(fs.readFileSync(keyFilePath, "utf8"));
    }
    throw err;
  }
  return generated;
}

export function getMasterKey(): Buffer {
  const paths = getStoragePaths();
  const envKey = process.env.MAILDOCK_MASTER_KEY?.trim();
  const signature = envKey ? `env:${crypto.createHash("sha256").update(envKey).digest("hex")}` : `file:${paths.keyFilePath}`;

  if (cachedMasterKey && cachedKeySourceSignature === signature) {
    return cachedMasterKey;
  }

  const key = envKey ? parseKeyMaterial(envKey) : readOrInitKeyFile(paths.keyFilePath);
  cachedMasterKey = key;
  cachedKeySourceSignature = signature;
  return key;
}

export function resetMasterKeyCache(): void {
  if (cachedMasterKey) {
    cachedMasterKey.fill(0);
    cachedMasterKey = null;
  }
  cachedKeySourceSignature = null;
}

export function deriveSubKey(purpose: string, masterKey: Buffer = getMasterKey()): Buffer {
  const derived = crypto.hkdfSync(
    "sha256",
    masterKey,
    Buffer.from("maildock-hkdf-salt-v1", "utf8"),
    Buffer.from(purpose, "utf8"),
    KEY_LENGTH_BYTES
  );
  return Buffer.from(derived);
}

export function encryptSecret(
  plaintext: string,
  aadContext: string,
  masterKey: Buffer = getMasterKey()
): string {
  if (!plaintext) {
    throw new Error("Cannot encrypt empty secret");
  }
  const iv = crypto.randomBytes(IV_LENGTH_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", masterKey, iv);
  cipher.setAAD(Buffer.from(`maildock:${ENVELOPE_VERSION}:${aadContext}`, "utf8"));
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return [
    ENVELOPE_VERSION,
    iv.toString("base64url"),
    authTag.toString("base64url"),
    encrypted.toString("base64url"),
  ].join(":");
}

export function decryptSecret(
  envelope: string,
  aadContext: string,
  masterKey: Buffer = getMasterKey()
): string {
  const parts = envelope.split(":");
  if (parts.length !== 4 || parts[0] !== ENVELOPE_VERSION) {
    throw new Error("Invalid encrypted secret envelope format");
  }
  const [, ivPart, tagPart, dataPart] = parts;
  if (!ivPart || !tagPart || !dataPart) {
    throw new Error("Malformed encrypted secret envelope");
  }
  const iv = Buffer.from(ivPart, "base64url");
  const authTag = Buffer.from(tagPart, "base64url");
  const encrypted = Buffer.from(dataPart, "base64url");

  if (iv.length !== IV_LENGTH_BYTES || authTag.length !== 16) {
    throw new Error("Invalid cryptographic parameters in envelope");
  }

  const decipher = crypto.createDecipheriv("aes-256-gcm", masterKey, iv);
  decipher.setAAD(Buffer.from(`maildock:${ENVELOPE_VERSION}:${aadContext}`, "utf8"));
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString("utf8");
}
