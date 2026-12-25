import crypto from "node:crypto";

export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_DIGITS = 6;
export const TOTP_DEFAULT_WINDOW = 1;
export const RECOVERY_CODE_COUNT = 8;

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 unambiguous chars (5 bits each)

export function encodeBase32(buf: Buffer): string {
  if (buf.length === 0) return "";
  let bits = 0;
  let value = 0;
  let output = "";

  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31]!;
      bits -= 5;
    }
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31]!;
  }
  return output;
}

export function decodeBase32(raw: string): Buffer {
  const cleaned = raw.trim().toUpperCase().replace(/[\s-]+/g, "").replace(/=+$/, "");
  if (!cleaned || !/^[A-Z2-7]+$/.test(cleaned)) {
    throw new Error("无效的 Base32 密钥格式");
  }

  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx < 0) {
      throw new Error("无效的 Base32 字符");
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  if (bytes.length === 0) {
    throw new Error("Base32 密钥字节长度为空");
  }
  return Buffer.from(bytes);
}

/**
 * Generates a 160-bit (20-byte) RFC 4226 / RFC 6238 compliant Base32 secret.
 */
export function generateTotpSecret(byteLength = 20): string {
  return encodeBase32(crypto.randomBytes(byteLength));
}

export function buildOtpauthUri(params: {
  issuer?: string;
  accountName: string;
  secret: string;
  digits?: number;
  periodSeconds?: number;
}): string {
  const issuer = (params.issuer ?? "Maildock").trim() || "Maildock";
  const accountName = params.accountName.trim() || "admin";
  const digits = params.digits ?? TOTP_DIGITS;
  const period = params.periodSeconds ?? TOTP_PERIOD_SECONDS;
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(accountName)}`;
  const qs = new URLSearchParams({
    secret: params.secret.trim().toUpperCase(),
    issuer,
    algorithm: "SHA1",
    digits: String(digits),
    period: String(period),
  });
  return `otpauth://totp/${label}?${qs.toString()}`;
}

export function getTotpTimeStep(
  nowMs: number = Date.now(),
  periodSeconds: number = TOTP_PERIOD_SECONDS
): number {
  return Math.floor(nowMs / 1000 / periodSeconds);
}

/**
 * Computes an HOTP code (RFC 4226) using HMAC-SHA1 over an 8-byte big-endian counter.
 */
export function generateHotpCode(
  secretBase32: string,
  counter: number | bigint,
  digits: number = TOTP_DIGITS
): string {
  const key = decodeBase32(secretBase32);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter), 0);

  const hmac = crypto.createHmac("sha1", key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const binary =
    ((hmac[offset]! & 0x7f) << 24) |
    ((hmac[offset + 1]! & 0xff) << 16) |
    ((hmac[offset + 2]! & 0xff) << 8) |
    (hmac[offset + 3]! & 0xff);

  const mod = 10 ** digits;
  return String(binary % mod).padStart(digits, "0");
}

/**
 * Computes a TOTP code (RFC 6238) for the given timestamp.
 */
export function generateTotpCode(
  secretBase32: string,
  nowMs: number = Date.now(),
  options: { periodSeconds?: number; digits?: number } = {}
): string {
  const period = options.periodSeconds ?? TOTP_PERIOD_SECONDS;
  const digits = options.digits ?? TOTP_DIGITS;
  const step = getTotpTimeStep(nowMs, period);
  return generateHotpCode(secretBase32, step, digits);
}

export type VerifyTotpResult =
  | { valid: true; matchedStep: number }
  | { valid: false; reason: "malformed" | "invalid" | "replayed" };

/**
 * Verifies a 6-digit TOTP code with +-1 time step tolerance, constant-time
 * comparison (`timingSafeEqual`), and strict same-step replay rejection.
 */
export function verifyTotpCode(
  secretBase32: string,
  rawCode: string,
  options: {
    nowMs?: number;
    window?: number;
    lastUsedStep?: number | null;
    periodSeconds?: number;
    digits?: number;
  } = {}
): VerifyTotpResult {
  const digits = options.digits ?? TOTP_DIGITS;
  const period = options.periodSeconds ?? TOTP_PERIOD_SECONDS;
  const window = options.window ?? TOTP_DEFAULT_WINDOW;
  const nowMs = options.nowMs ?? Date.now();
  const normalized = rawCode.trim().replace(/\s+/g, "");

  if (!new RegExp(`^\\d{${digits}}$`).test(normalized)) {
    return { valid: false, reason: "malformed" };
  }

  const candidateBuf = Buffer.from(normalized, "utf8");
  const currentStep = getTotpTimeStep(nowMs, period);

  let matchedStep: number | null = null;
  for (let delta = -window; delta <= window; delta++) {
    const step = currentStep + delta;
    if (step < 0) continue;
    const expected = generateHotpCode(secretBase32, step, digits);
    const expectedBuf = Buffer.from(expected, "utf8");
    if (
      candidateBuf.length === expectedBuf.length &&
      crypto.timingSafeEqual(candidateBuf, expectedBuf)
    ) {
      matchedStep = step;
    }
  }

  if (matchedStep === null) {
    return { valid: false, reason: "invalid" };
  }

  if (
    options.lastUsedStep !== undefined &&
    options.lastUsedStep !== null &&
    matchedStep <= options.lastUsedStep
  ) {
    return { valid: false, reason: "replayed" };
  }

  return { valid: true, matchedStep };
}

export function normalizeRecoveryCode(rawCode: string): string {
  return rawCode.trim().toUpperCase().replace(/[\s-]+/g, "");
}

function hashNormalizedRecoveryCode(normalized: string): string {
  const salt = crypto.randomBytes(16);
  const digest = crypto.createHash("sha256").update(salt).update(":").update(normalized, "utf8").digest();
  return `r1:${salt.toString("base64url")}:${digest.toString("base64url")}`;
}

/**
 * Generates `count` (default 8) human-readable one-time recovery codes (`XXXXX-XXXXX`)
 * along with salted one-way SHA-256 hashes for encrypted storage.
 */
export function generateRecoveryCodes(count: number = RECOVERY_CODE_COUNT): {
  plainCodes: string[];
  hashes: string[];
} {
  const plainCodes: string[] = [];
  const hashes: string[] = [];

  for (let i = 0; i < count; i++) {
    const bytes = crypto.randomBytes(10);
    let chars = "";
    for (let j = 0; j < 10; j++) {
      chars += RECOVERY_ALPHABET[bytes[j]! & 31]!;
    }
    const formatted = `${chars.slice(0, 5)}-${chars.slice(5, 10)}`;
    plainCodes.push(formatted);
    hashes.push(hashNormalizedRecoveryCode(chars));
  }

  return { plainCodes, hashes };
}

/**
 * Constant-time single-use verification & consumption of a recovery code.
 */
export function verifyAndConsumeRecoveryCode(
  rawCode: string,
  existingHashes: string[]
): { valid: boolean; remainingHashes: string[] } {
  const normalized = normalizeRecoveryCode(rawCode);
  if (!/^[A-Z0-9]{8,16}$/.test(normalized) || existingHashes.length === 0) {
    return { valid: false, remainingHashes: existingHashes };
  }

  let matchedIndex = -1;
  for (let i = 0; i < existingHashes.length; i++) {
    const entry = existingHashes[i]!;
    const parts = entry.split(":");
    if (parts.length !== 3 || parts[0] !== "r1") continue;

    const salt = Buffer.from(parts[1]!, "base64url");
    const expectedDigest = Buffer.from(parts[2]!, "base64url");
    if (salt.length !== 16 || expectedDigest.length !== 32) continue;

    const actualDigest = crypto
      .createHash("sha256")
      .update(salt)
      .update(":")
      .update(normalized, "utf8")
      .digest();

    if (
      actualDigest.length === expectedDigest.length &&
      crypto.timingSafeEqual(actualDigest, expectedDigest)
    ) {
      matchedIndex = i;
    }
  }

  if (matchedIndex === -1) {
    return { valid: false, remainingHashes: existingHashes };
  }

  return {
    valid: true,
    remainingHashes: existingHashes.filter((_, idx) => idx !== matchedIndex),
  };
}
