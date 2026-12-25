import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { SecurityConfigError, getStoragePaths } from "./config-isolation";
import { decryptSecret, encryptSecret, getMasterKey } from "./crypto";
import { parseScryptHash } from "./password";

const AUTH_OVERRIDE_AAD = "auth-override:v1";

const authOverrideSchema = z.object({
  version: z.literal(1),
  passwordHash: z.string().nullable(),
  totpSecret: z.string().nullable(),
  totpEnabled: z.boolean(),
  totpLastUsedStep: z.number().int().nullable().default(null),
  pendingTotpSecret: z.string().nullable().default(null),
  recoveryCodeHashes: z.array(z.string()),
  updatedAt: z.number(),
});

export type AuthOverrideConfig = z.infer<typeof authOverrideSchema>;

export function createDefaultAuthOverride(nowMs = Date.now()): AuthOverrideConfig {
  return {
    version: 1,
    passwordHash: null,
    totpSecret: null,
    totpEnabled: false,
    totpLastUsedStep: null,
    pendingTotpSecret: null,
    recoveryCodeHashes: [],
    updatedAt: nowMs,
  };
}

export function getAuthOverrideFilePath(): string {
  return getStoragePaths().authOverrideFilePath;
}

/**
 * Reads and decrypts `keyDir/auth-override.enc` using the master key.
 * Returns `null` if no override file exists yet; fails closed if existing file is corrupted or tampered.
 */
export function readAuthOverride(): AuthOverrideConfig | null {
  const filePath = getAuthOverrideFilePath();
  if (!fs.existsSync(filePath)) {
    return null;
  }

  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch (err) {
    throw new SecurityConfigError(
      "INVALID_AUTH_OVERRIDE",
      `无法读取安全覆盖配置：${err instanceof Error ? err.message : String(err)}`
    );
  }

  if (stat.isDirectory()) {
    throw new SecurityConfigError("INVALID_AUTH_OVERRIDE", "安全覆盖配置路径指向了目录而非文件。");
  }

  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Ignore on filesystems without POSIX chmod support
  }

  try {
    const raw = fs.readFileSync(filePath, "utf8").trim();
    if (!raw) {
      throw new Error("Empty auth-override file");
    }
    const plaintext = decryptSecret(raw, AUTH_OVERRIDE_AAD, getMasterKey());
    const parsed = authOverrideSchema.parse(JSON.parse(plaintext));
    if (parsed.passwordHash !== null) {
      parseScryptHash(parsed.passwordHash);
    }
    return parsed;
  } catch (err) {
    if (err instanceof SecurityConfigError) {
      throw err;
    }
    throw new SecurityConfigError(
      "INVALID_AUTH_OVERRIDE",
      "安全覆盖配置文件（auth-override.enc）已损坏或认证标签校验失败（Fail-Closed）。"
    );
  }
}

/**
 * Encrypts and atomically writes `auth-override.enc` in `keyDir` with strict 0600 permissions.
 */
export function writeAuthOverride(config: AuthOverrideConfig): AuthOverrideConfig {
  const validated = authOverrideSchema.parse(config);
  if (validated.passwordHash !== null) {
    parseScryptHash(validated.passwordHash);
  }

  const filePath = getAuthOverrideFilePath();
  const keyDir = path.dirname(filePath);
  fs.mkdirSync(keyDir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(keyDir, 0o700);
  } catch {
    // Ignore on filesystems without POSIX chmod support
  }

  const envelope = encryptSecret(JSON.stringify(validated), AUTH_OVERRIDE_AAD, getMasterKey());
  const tmpPath = path.join(
    keyDir,
    `auth-override.enc.tmp.${process.pid}.${crypto.randomBytes(6).toString("hex")}`
  );

  const fd = fs.openSync(
    tmpPath,
    fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL,
    0o600
  );
  try {
    fs.writeSync(fd, `${envelope}\n`, 0, "utf8");
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }

  try {
    fs.chmodSync(tmpPath, 0o600);
  } catch {
    // Ignore on filesystems without POSIX chmod support
  }

  fs.renameSync(tmpPath, filePath);

  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Ignore on filesystems without POSIX chmod support
  }

  return validated;
}

export interface AuthOverrideMutation<TResult = unknown> {
  next?: AuthOverrideConfig;
  result: TResult;
}

/**
 * Atomically evaluates and conditionally updates `auth-override.enc` from a single read snapshot.
 */
export function mutateAuthOverride<TMutation extends AuthOverrideMutation>(
  mutator: (current: AuthOverrideConfig) => TMutation
): TMutation["result"] {
  const nowMs = Date.now();
  const current = readAuthOverride() ?? createDefaultAuthOverride(nowMs);
  const outcome = mutator(current);
  if (outcome.next !== undefined) {
    writeAuthOverride({
      ...outcome.next,
      version: 1,
      updatedAt: nowMs,
    });
  }
  return outcome.result;
}

export function updateAuthOverride(
  updater: (current: AuthOverrideConfig) => AuthOverrideConfig
): AuthOverrideConfig {
  return mutateAuthOverride((current) => {
    const next = updater(current);
    return { next, result: next };
  });
}
