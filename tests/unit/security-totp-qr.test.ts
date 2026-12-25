import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { maskClientIp, parseDeviceLabel, sanitizeUserAgent } from "@/lib/security/audit";
import {
  createDefaultAuthOverride,
  getAuthOverrideFilePath,
  mutateAuthOverride,
  readAuthOverride,
  writeAuthOverride,
} from "@/lib/security/auth-override";
import { SecurityConfigError } from "@/lib/security/config-isolation";
import { hashPasswordScrypt } from "@/lib/security/password";
import { generateQrMatrix, generateQrSvg } from "@/lib/security/qr-svg";
import {
  TOTP_PERIOD_SECONDS,
  buildOtpauthUri,
  decodeBase32,
  encodeBase32,
  generateHotpCode,
  generateRecoveryCodes,
  generateTotpCode,
  generateTotpSecret,
  verifyAndConsumeRecoveryCode,
  verifyTotpCode,
} from "@/lib/security/totp";
import { createIsolatedTestEnv, type IsolatedTestEnv } from "../helpers/test-env";

/**
 * Minimal ISO/IEC 18004 QR decoder verification helper for unit tests:
 * extracts format bits, demasks data modules, reads byte-mode payload, and asserts
 * exact match against the original text (including finder/timing/dark-module checks).
 */
function decodeQrMatrixBytePayload(qr: { version: number; mask: number; size: number; modules: boolean[][] }): string {
  const { version, size, modules } = qr;

  // Verify 3 finder patterns (outer 7x7 ring dark, 5x5 ring light, 3x3 center dark)
  for (const [tr, lc] of [
    [0, 0],
    [0, size - 7],
    [size - 7, 0],
  ] as const) {
    for (let dr = 0; dr < 7; dr++) {
      for (let dc = 0; dc < 7; dc++) {
        const expected =
          dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4);
        expect(modules[tr + dr]![lc + dc]).toBe(expected);
      }
    }
  }
  // Dark module
  expect(modules[size - 8]![8]).toBe(true);

  // Read and unmask both 15-bit format info copies
  let rawFormatCopy1 = 0;
  let rawFormatCopy2 = 0;
  for (let i = 0; i < 15; i++) {
    const bit1 =
      i < 6
        ? modules[i]![8]!
        : i < 8
          ? modules[i + 1]![8]!
          : i === 8
            ? modules[8]![7]!
            : modules[8]![14 - i]!;
    rawFormatCopy1 |= (bit1 ? 1 : 0) << i;

    const bit2 = i < 8 ? modules[8]![size - 1 - i]! : modules[size - 15 + i]![8]!;
    rawFormatCopy2 |= (bit2 ? 1 : 0) << i;
  }
  expect(rawFormatCopy1).toBe(rawFormatCopy2);
  const unmaskedFormat = rawFormatCopy1 ^ 0x5412;
  const ecLevelBits = (unmaskedFormat >>> 13) & 0b11;
  const decodedMask = (unmaskedFormat >>> 10) & 0b111;
  expect(ecLevelBits).toBe(0b00); // Level M
  expect(decodedMask).toBe(qr.mask);

  // Reconstruct function module mask to traverse data modules in zig-zag order
  const isFn = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  for (const [tr, lc] of [
    [0, 0],
    [0, size - 7],
    [size - 7, 0],
  ] as const) {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = tr + dr;
        const c = lc + dc;
        if (r >= 0 && c >= 0 && r < size && c < size) isFn[r]![c] = true;
      }
    }
  }
  for (let i = 0; i < size; i++) {
    isFn[6]![i] = true;
    isFn[i]![6] = true;
  }
  const alignTable: number[][] = [
    [], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50],
  ];
  const coords = alignTable[version] ?? [];
  for (const r of coords) {
    for (const c of coords) {
      if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) isFn[r + dr]![c + dc] = true;
      }
    }
  }
  for (let i = 0; i < 9; i++) {
    isFn[8]![i] = true;
    isFn[i]![8] = true;
  }
  for (let i = 0; i < 8; i++) {
    isFn[8]![size - 1 - i] = true;
    isFn[size - 1 - i]![8] = true;
  }
  if (version >= 7) {
    for (let i = 0; i < 6; i++) {
      for (let j = 0; j < 3; j++) {
        isFn[i]![size - 11 + j] = true;
        isFn[size - 11 + j]![i] = true;
      }
    }
  }

  const maskBit = (r: number, c: number) => {
    switch (decodedMask) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
      default: return false;
    }
  };

  const bits: number[] = [];
  let upward = true;
  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) rightCol = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = rightCol - dc;
        if (!isFn[r]![c]) {
          const val = modules[r]![c]!;
          bits.push((maskBit(r, c) ? !val : val) ? 1 : 0);
        }
      }
    }
    upward = !upward;
  }

  // Read interleaved codewords -> single-block or multi-block first block check
  const cwCount = Math.floor(bits.length / 8);
  const codewords: number[] = [];
  for (let i = 0; i < cwCount; i++) {
    let v = 0;
    for (let b = 0; b < 8; b++) v = (v << 1) | bits[i * 8 + b]!;
    codewords.push(v);
  }

  // Re-deinterleave data codewords for versions 1..10 Level M
  const specTable: Record<number, [number, number, number, number]> = {
    1: [1, 16, 0, 0], 2: [1, 28, 0, 0], 3: [1, 44, 0, 0], 4: [2, 32, 0, 0], 5: [2, 43, 0, 0],
    6: [4, 27, 0, 0], 7: [4, 31, 0, 0], 8: [2, 38, 2, 39], 9: [3, 36, 2, 37], 10: [4, 43, 1, 44],
  };
  const [g1b, g1d, g2b, g2d] = specTable[version]!;
  const blocks: number[][] = [
    ...Array.from({ length: g1b }, () => [] as number[]),
    ...Array.from({ length: g2b }, () => [] as number[]),
  ];
  let idx = 0;
  const maxD = Math.max(g1d, g2d);
  for (let r = 0; r < maxD; r++) {
    for (let b = 0; b < g1b + g2b; b++) {
      const cap = b < g1b ? g1d : g2d;
      if (r < cap) blocks[b]!.push(codewords[idx++]!);
    }
  }
  const dataBytes = blocks.flat();
  const dataBits: number[] = [];
  for (const byte of dataBytes) {
    for (let b = 7; b >= 0; b--) dataBits.push((byte >>> b) & 1);
  }

  const readInt = (start: number, len: number) => {
    let n = 0;
    for (let i = 0; i < len; i++) n = (n << 1) | dataBits[start + i]!;
    return n;
  };

  expect(readInt(0, 4)).toBe(0b0100); // Byte mode
  const countBits = version <= 9 ? 8 : 16;
  const byteLen = readInt(4, countBits);
  const out = Buffer.alloc(byteLen);
  for (let i = 0; i < byteLen; i++) {
    out[i] = readInt(4 + countBits + i * 8, 8);
  }
  return out.toString("utf8");
}

describe("TOTP RFC 6238, Recovery Codes, Local QR SVG & Auth Override", () => {
  let env: IsolatedTestEnv;

  beforeEach(() => {
    env = createIsolatedTestEnv("maildock-totp-unit-");
  });

  afterEach(() => {
    env.cleanup();
  });

  it("matches official RFC 6238 Appendix B HMAC-SHA1 test vectors and 6-digit TOTP codes", () => {
    const rfcSecret = encodeBase32(Buffer.from("12345678901234567890", "ascii"));
    expect(rfcSecret).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    expect(decodeBase32(rfcSecret).toString("ascii")).toBe("12345678901234567890");

    // Official RFC 6238 Appendix B SHA1 8-digit vectors (X=30, T0=0)
    const vectors: Array<[number, string, string]> = [
      [59, "94287082", "287082"],
      [1111111109, "07081804", "081804"],
      [1111111111, "14050471", "050471"],
      [1234567890, "89005924", "005924"],
      [2000000000, "69279037", "279037"],
      [20000000000, "65353130", "353130"],
    ];

    for (const [epochSec, expected8, expected6] of vectors) {
      const step = Math.floor(epochSec / TOTP_PERIOD_SECONDS);
      expect(generateHotpCode(rfcSecret, step, 8)).toBe(expected8);
      expect(generateTotpCode(rfcSecret, epochSec * 1000, { digits: 8 })).toBe(expected8);
      expect(generateTotpCode(rfcSecret, epochSec * 1000, { digits: 6 })).toBe(expected6);
    }
  });

  it("enforces +-1 time-step window, malformed rejection, and strict same-step anti-replay", () => {
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(decodeBase32(secret).length).toBe(20);

    const uri = buildOtpauthUri({
      issuer: "Maildock",
      accountName: "owner@example.com",
      secret,
    });
    expect(uri).toContain("otpauth://totp/Maildock:owner%40example.com?");
    expect(uri).toContain(`secret=${secret}`);
    expect(uri).toContain("algorithm=SHA1");
    expect(uri).toContain("digits=6");
    expect(uri).toContain("period=30");

    const baseMs = 1_700_000_010_000;
    const prevCode = generateTotpCode(secret, baseMs - 30_000);
    const currCode = generateTotpCode(secret, baseMs);
    const nextCode = generateTotpCode(secret, baseMs + 30_000);
    const tooOldCode = generateTotpCode(secret, baseMs - 60_000);
    const tooNewCode = generateTotpCode(secret, baseMs + 60_000);

    // +-1 window succeeds (including spaces pasted in code like "123 456")
    const spacedCurrCode = `${currCode.slice(0, 3)} ${currCode.slice(3)}`;
    const resSpaced = verifyTotpCode(secret, spacedCurrCode, { nowMs: baseMs });
    expect(resSpaced.valid).toBe(true);
    const resPrev = verifyTotpCode(secret, prevCode, { nowMs: baseMs });
    expect(resPrev.valid).toBe(true);
    const resCurr = verifyTotpCode(secret, currCode, { nowMs: baseMs });
    expect(resCurr.valid).toBe(true);
    const resNext = verifyTotpCode(secret, nextCode, { nowMs: baseMs });
    expect(resNext.valid).toBe(true);

    // +-2 outside window rejected
    expect(verifyTotpCode(secret, tooOldCode, { nowMs: baseMs })).toEqual({
      valid: false,
      reason: "invalid",
    });
    expect(verifyTotpCode(secret, tooNewCode, { nowMs: baseMs })).toEqual({
      valid: false,
      reason: "invalid",
    });

    // Malformed rejected
    expect(verifyTotpCode(secret, "12345", { nowMs: baseMs })).toEqual({
      valid: false,
      reason: "malformed",
    });
    expect(verifyTotpCode(secret, "abc123", { nowMs: baseMs })).toEqual({
      valid: false,
      reason: "malformed",
    });

    // Same-step and earlier-step replay protection
    if (resCurr.valid) {
      expect(
        verifyTotpCode(secret, currCode, {
          nowMs: baseMs,
          lastUsedStep: resCurr.matchedStep,
        })
      ).toEqual({ valid: false, reason: "replayed" });

      expect(
        verifyTotpCode(secret, prevCode, {
          nowMs: baseMs,
          lastUsedStep: resCurr.matchedStep,
        })
      ).toEqual({ valid: false, reason: "replayed" });

      // Next step still succeeds
      const resFuture = verifyTotpCode(secret, nextCode, {
        nowMs: baseMs,
        lastUsedStep: resCurr.matchedStep,
      });
      expect(resFuture.valid).toBe(true);
    }
  });

  it("generates 8 salted one-way recovery codes and enforces single-use consumption", () => {
    const { plainCodes, hashes } = generateRecoveryCodes(8);
    expect(plainCodes).toHaveLength(8);
    expect(hashes).toHaveLength(8);
    expect(new Set(plainCodes).size).toBe(8);

    for (let i = 0; i < plainCodes.length; i++) {
      expect(plainCodes[i]).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
      expect(hashes[i]).toMatch(/^r1:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$/);
      expect(hashes[i]).not.toContain(plainCodes[i]!.replace("-", ""));
    }

    // Wrong code fails without removing hashes
    const bad = verifyAndConsumeRecoveryCode("AAAAA-BBBBB", hashes);
    expect(bad.valid).toBe(false);
    expect(bad.remainingHashes).toHaveLength(8);

    // Valid code accepted case-insensitively without hyphen and consumed once
    const firstRaw = plainCodes[0]!.toLowerCase().replace("-", " ");
    const consumed = verifyAndConsumeRecoveryCode(firstRaw, hashes);
    expect(consumed.valid).toBe(true);
    expect(consumed.remainingHashes).toHaveLength(7);

    // Replaying the same recovery code fails
    const replay = verifyAndConsumeRecoveryCode(plainCodes[0]!, consumed.remainingHashes);
    expect(replay.valid).toBe(false);
    expect(replay.remainingHashes).toHaveLength(7);

    // Remaining codes still work
    const second = verifyAndConsumeRecoveryCode(plainCodes[1]!, consumed.remainingHashes);
    expect(second.valid).toBe(true);
    expect(second.remainingHashes).toHaveLength(6);
  });

  it("generates valid offline ISO/IEC 18004 QR Code SVGs with zero external API calls", () => {
    const secret = generateTotpSecret();
    const uri = buildOtpauthUri({
      issuer: "Maildock",
      accountName: "admin@maildock.example",
      secret,
    });

    const svg = generateQrSvg(uri);
    expect(svg.startsWith("<svg ")).toBe(true);
    expect(svg.endsWith("</svg>")).toBe(true);
    expect(svg.replace('xmlns="http://www.w3.org/2000/svg"', "")).not.toMatch(/https?:\/\//i);
    expect(svg).toContain('fill="#ffffff"');
    expect(svg).toContain('fill="#111111"');

    // Decode QR matrix back to byte payload across multiple sizes
    for (const sample of [
      "otpauth://totp/Maildock:a?secret=GEZDGNBVGY3TQOJQ",
      uri,
      `${uri}&extra=padding_to_trigger_multi_block_version_8_matrix_test_1234567890`,
    ]) {
      const qr = generateQrMatrix(sample);
      expect(decodeQrMatrixBytePayload(qr)).toBe(sample);
    }

    // Strict hex color & geometry validation prevents SVG attribute injection
    const customSvg = generateQrSvg("otpauth://totp/Maildock:a?secret=GEZDGNBVGY3TQOJQ", {
      darkColor: "#0f172a",
      lightColor: "#fff",
      size: 200,
      margin: 2,
    });
    expect(customSvg).toContain('fill="#0f172a"');
    expect(customSvg).toContain('fill="#fff"');

    for (const badColor of [
      '" onload="alert(1)',
      "red",
      "#12345",
      "#gggggg",
      "url(https://evil.com)",
    ]) {
      expect(() => generateQrSvg("test", { darkColor: badColor })).toThrow();
      expect(() => generateQrSvg("test", { lightColor: badColor })).toThrow();
    }
    expect(() => generateQrSvg("test", { size: 10 })).toThrow();
    expect(() => generateQrSvg("test", { margin: -1 })).toThrow();

    // Verify SecurityCenterPanel relaxes maxLength to allow spaced TOTP paste
    const secPanelSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/SecurityCenterPanel.tsx"),
      "utf8"
    );
    expect(secPanelSrc).toContain("maxLength={16}");
    expect(secPanelSrc).not.toContain("dangerouslySetInnerHTML");
  });

  it("supports atomic mutateAuthOverride decision+write and stores encrypted auth-override.enc in isolated keyDir", () => {
    expect(readAuthOverride()).toBeNull();
    // Atomic decision without write when rejected
    const noWrite = mutateAuthOverride((cur) => ({
      result: { allowed: !cur.totpEnabled, wrote: false },
    }));
    expect(noWrite).toEqual({ allowed: true, wrote: false });
    expect(readAuthOverride()).toBeNull();

    // Atomic decision + write
    const didWrite = mutateAuthOverride((cur) => ({
      next: { ...cur, pendingTotpSecret: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ" },
      result: true,
    }));
    expect(didWrite).toBe(true);
    expect(readAuthOverride()?.pendingTotpSecret).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    fs.unlinkSync(getAuthOverrideFilePath());
    const overridePath = getAuthOverrideFilePath();
    expect(overridePath.startsWith(fs.realpathSync(env.secretsDir))).toBe(true);
    expect(overridePath.startsWith(fs.realpathSync(env.dataDir))).toBe(false);

    const passwordHash = hashPasswordScrypt("OverrideStrongPass#2026");
    const secret = generateTotpSecret();
    const { hashes } = generateRecoveryCodes(8);

    const base = createDefaultAuthOverride();
    writeAuthOverride({
      ...base,
      passwordHash,
      totpSecret: secret,
      totpEnabled: true,
      totpLastUsedStep: 12345,
      recoveryCodeHashes: hashes,
    });

    expect(fs.existsSync(overridePath)).toBe(true);
    const stat = fs.statSync(overridePath);
    expect(stat.mode & 0o077).toBe(0);

    const rawCipher = fs.readFileSync(overridePath, "utf8");
    expect(rawCipher).toMatch(/^v1:/);
    expect(rawCipher).not.toContain(passwordHash);
    expect(rawCipher).not.toContain(secret);

    const loaded = readAuthOverride();
    expect(loaded?.passwordHash).toBe(passwordHash);
    expect(loaded?.totpSecret).toBe(secret);
    expect(loaded?.totpEnabled).toBe(true);
    expect(loaded?.totpLastUsedStep).toBe(12345);
    expect(loaded?.recoveryCodeHashes).toEqual(hashes);

    // Tampered file fails closed
    fs.writeFileSync(overridePath, "v1:tampered:badtag:ciphertext", "utf8");
    expect(() => readAuthOverride()).toThrow(SecurityConfigError);

    // Cleanup valid override for sanity
    fs.unlinkSync(overridePath);
    expect(readAuthOverride()).toBeNull();
  });

  it("masks IPv4/IPv6 client addresses and sanitizes/truncates User-Agent strings", () => {
    expect(maskClientIp("203.0.113.55")).toBe("203.0.113.*");
    expect(maskClientIp("::ffff:198.51.100.77")).toBe("198.51.100.*");
    expect(maskClientIp("2001:db8:85a3:1234:5678:8a2e:370:7334")).toBe("2001:db8:85a3:*");
    expect(maskClientIp("direct")).toBe("direct");
    expect(maskClientIp(null)).toBe("direct");

    const dirtyUa = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0\r\nEvil\0 ${"x".repeat(300)}`;
    const cleanUa = sanitizeUserAgent(dirtyUa);
    expect(cleanUa).not.toBeNull();
    expect(cleanUa!.length).toBeLessThanOrEqual(256);
    expect(cleanUa).not.toContain("\r");
    expect(cleanUa).not.toContain("\n");
    expect(cleanUa).not.toContain("\0");
    expect(parseDeviceLabel(cleanUa)).toBe("Chrome · macOS");
    expect(parseDeviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1")).toBe(
      "Safari · iOS"
    );
    expect(parseDeviceLabel("curl/8.7.1")).toBe("curl");
    expect(crypto.randomBytes(1).length).toBe(1);
  });
});
