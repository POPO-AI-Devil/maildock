import crypto from "node:crypto";
import { SecurityConfigError } from "./config-isolation";

export const MIN_AUTH_PASSWORD_LENGTH = 12;
export const SCRYPT_DEFAULT_N = 16384;
export const SCRYPT_DEFAULT_R = 8;
export const SCRYPT_DEFAULT_P = 1;
const SCRYPT_KEYLEN = 64;
const SCRYPT_SALT_BYTES = 16;
const SCRYPT_MAXMEM_BYTES = 128 * 1024 * 1024;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

export interface ParsedScryptHash {
  n: number;
  r: number;
  p: number;
  salt: Buffer;
  digest: Buffer;
}

function isPowerOfTwo(value: number): boolean {
  return Number.isInteger(value) && value > 0 && (value & (value - 1)) === 0;
}

/**
 * Generates a scrypt salted password hash string without '$' characters
 * so it can be safely stored in .env files and Docker Compose configs.
 */
export function hashPasswordScrypt(password: string): string {
  if (typeof password !== "string" || password.length < MIN_AUTH_PASSWORD_LENGTH) {
    throw new SecurityConfigError(
      "WEAK_AUTH_PASSWORD",
      `登录密码长度不能少于 ${MIN_AUTH_PASSWORD_LENGTH} 个字符。`
    );
  }
  if (/\0/.test(password)) {
    throw new SecurityConfigError("INVALID_AUTH_PASSWORD", "登录密码不能包含空字节控制字符。");
  }

  const salt = crypto.randomBytes(SCRYPT_SALT_BYTES);
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_DEFAULT_N,
    r: SCRYPT_DEFAULT_R,
    p: SCRYPT_DEFAULT_P,
    maxmem: SCRYPT_MAXMEM_BYTES,
  });

  return [
    "scrypt",
    String(SCRYPT_DEFAULT_N),
    String(SCRYPT_DEFAULT_R),
    String(SCRYPT_DEFAULT_P),
    salt.toString("base64url"),
    derived.toString("base64url"),
  ].join(":");
}

export function parseScryptHash(rawHash: string): ParsedScryptHash {
  const trimmed = rawHash.trim();
  const parts = trimmed.split(":");
  if (parts.length !== 6 || parts[0] !== "scrypt") {
    throw new SecurityConfigError(
      "INVALID_PASSWORD_HASH",
      "MAILDOCK_AUTH_PASSWORD_HASH 格式无效，应为 scrypt:<N>:<r>:<p>:<salt>:<hash>。"
    );
  }

  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const saltPart = parts[4] ?? "";
  const digestPart = parts[5] ?? "";

  if (
    !isPowerOfTwo(n) ||
    n < 16384 ||
    n > 131072 ||
    !Number.isInteger(r) ||
    r < 1 ||
    r > 16 ||
    !Number.isInteger(p) ||
    p < 1 ||
    p > 8 ||
    128 * n * (r + p + 2) > SCRYPT_MAXMEM_BYTES
  ) {
    throw new SecurityConfigError(
      "INVALID_PASSWORD_HASH",
      "MAILDOCK_AUTH_PASSWORD_HASH 参数超出安全范围。"
    );
  }

  if (!BASE64URL_RE.test(saltPart) || !BASE64URL_RE.test(digestPart)) {
    throw new SecurityConfigError(
      "INVALID_PASSWORD_HASH",
      "MAILDOCK_AUTH_PASSWORD_HASH 编码格式无效。"
    );
  }

  const salt = Buffer.from(saltPart, "base64url");
  const digest = Buffer.from(digestPart, "base64url");

  if (salt.length < 16 || digest.length < 32 || digest.length > 128) {
    throw new SecurityConfigError(
      "INVALID_PASSWORD_HASH",
      "MAILDOCK_AUTH_PASSWORD_HASH 盐值或摘要长度不足。"
    );
  }

  return { n, r, p, salt, digest };
}

export function verifyScryptPassword(password: string, parsed: ParsedScryptHash): boolean {
  if (typeof password !== "string" || password.length === 0 || /\0/.test(password)) {
    // Still perform dummy scrypt work for timing uniformity
    const dummy = crypto.scryptSync("invalid-dummy-input", parsed.salt, parsed.digest.length, {
      N: parsed.n,
      r: parsed.r,
      p: parsed.p,
      maxmem: SCRYPT_MAXMEM_BYTES,
    });
    crypto.timingSafeEqual(dummy, parsed.digest);
    return false;
  }

  const candidate = crypto.scryptSync(password, parsed.salt, parsed.digest.length, {
    N: parsed.n,
    r: parsed.r,
    p: parsed.p,
    maxmem: SCRYPT_MAXMEM_BYTES,
  });

  if (candidate.length !== parsed.digest.length) {
    return false;
  }
  return crypto.timingSafeEqual(candidate, parsed.digest);
}
