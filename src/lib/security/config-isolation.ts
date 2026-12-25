import fs from "node:fs";
import path from "node:path";

export class SecurityConfigError extends Error {
  public readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "SecurityConfigError";
    this.code = code;
  }
}

export interface StoragePaths {
  dataDir: string;
  dbPath: string;
  attachmentsDir: string;
  keyFilePath: string;
  sessionKeyFilePath: string;
  authOverrideFilePath: string;
}

function resolveCanonicalPath(targetPath: string): string {
  const absolute = path.resolve(targetPath);
  const segments: string[] = [];
  let cursor = absolute;

  while (!fs.existsSync(cursor)) {
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    segments.unshift(path.basename(cursor));
    cursor = parent;
  }

  const baseReal = fs.existsSync(cursor) ? fs.realpathSync(cursor) : cursor;
  return path.join(baseReal, ...segments);
}

function isSameOrInside(candidate: string, parentDir: string): boolean {
  const rel = path.relative(parentDir, candidate);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export function assertKeyDataIsolation(dataDirInput: string, keyFileInput: string): {
  dataDir: string;
  keyFilePath: string;
} {
  const dataDir = resolveCanonicalPath(dataDirInput);
  const keyFilePath = resolveCanonicalPath(keyFileInput);
  const keyDir = path.dirname(keyFilePath);

  if (keyFilePath === dataDir || isSameOrInside(keyFilePath, dataDir)) {
    throw new SecurityConfigError(
      "KEY_DATA_ISOLATION_VIOLATION",
      "安全策略拒绝启动：加密密钥路径不得位于数据目录内部或与数据目录相同。"
    );
  }

  if (isSameOrInside(dataDir, keyDir) && dataDir === keyDir) {
    throw new SecurityConfigError(
      "KEY_DATA_ISOLATION_VIOLATION",
      "安全策略拒绝启动：数据目录与密钥目录不得共用同一文件夹。"
    );
  }

  return { dataDir, keyFilePath };
}

export function getStoragePaths(): StoragePaths {
  const rawDataDir = process.env.MAILDOCK_DATA_DIR?.trim() || path.resolve(process.cwd(), "data");
  const rawKeyFile =
    process.env.MAILDOCK_KEY_FILE?.trim() || path.resolve(process.cwd(), "secrets", "master.key");

  const { dataDir, keyFilePath } = assertKeyDataIsolation(rawDataDir, rawKeyFile);
  const keyDir = path.dirname(keyFilePath);
  const sessionKeyFilePath = path.join(keyDir, "session.key");
  const authOverrideFilePath = path.join(keyDir, "auth-override.enc");
  if (sessionKeyFilePath === dataDir || isSameOrInside(sessionKeyFilePath, dataDir)) {
    throw new SecurityConfigError(
      "KEY_DATA_ISOLATION_VIOLATION",
      "安全策略拒绝启动：会话密钥路径不得位于数据目录内部。"
    );
  }
  if (authOverrideFilePath === dataDir || isSameOrInside(authOverrideFilePath, dataDir)) {
    throw new SecurityConfigError(
      "KEY_DATA_ISOLATION_VIOLATION",
      "安全策略拒绝启动：认证覆盖配置路径不得位于数据目录内部。"
    );
  }

  return {
    dataDir,
    dbPath: path.join(dataDir, "maildock.db"),
    attachmentsDir: path.join(dataDir, "attachments"),
    keyFilePath,
    sessionKeyFilePath,
    authOverrideFilePath,
  };
}
