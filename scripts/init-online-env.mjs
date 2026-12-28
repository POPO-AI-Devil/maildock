#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 512;
export const DEFAULT_GENERATED_PASSWORD_LENGTH = 24;
export const DEFAULT_USERNAME = "admin";
export const DEFAULT_OUT_PATH = ".env.online";
export const DOMAIN_CADDYFILE_PATH = "./deploy/Caddyfile";
export const IP_CADDYFILE_PATH = "./deploy/Caddyfile.ip";

export const SCRYPT_PARAMS = Object.freeze({
  N: 16384,
  r: 8,
  p: 1,
  keylen: 64,
  saltBytes: 16,
  maxmem: 128 * 1024 * 1024,
});

const CONTROL_CHARS_RE = /[\x00-\x1f\x7f]/;
const DNS_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD_ALPHA_RE = /^[a-z]{2,63}$/;
const TLD_PUNYCODE_RE = /^xn--[a-z0-9](?:[a-z0-9-]{0,57}[a-z0-9])?$/;
const USERNAME_FORBIDDEN_RE = /[\s\x00-\x1f\x7f$`'"\\#]/;
const EMAIL_RE = /^[^\s\x00-\x1f\x7f@$`'"\\#]+@[^\s\x00-\x1f\x7f@$`'"\\#]+\.[^\s\x00-\x1f\x7f@$`'"\\#]+$/;

const PASSWORD_UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const PASSWORD_LOWER = "abcdefghijkmnopqrstuvwxyz";
const PASSWORD_DIGITS = "23456789";
const PASSWORD_SYMBOLS = "@#%^*_-+=";
const PASSWORD_ALL = PASSWORD_UPPER + PASSWORD_LOWER + PASSWORD_DIGITS + PASSWORD_SYMBOLS;

function assertNoControlChars(value, fieldName) {
  if (typeof value !== "string") {
    throw new Error(`${fieldName} 必须是字符串。`);
  }
  if (CONTROL_CHARS_RE.test(value)) {
    throw new Error(`${fieldName} 包含非法控制字符（禁止 CR/LF/NUL 等）。`);
  }
}

/**
 * Generates a high-entropy random password without '$', quotes, whitespace,
 * or control characters so it is safe to display and enter across terminals.
 */
export function generateStrongPassword(length = DEFAULT_GENERATED_PASSWORD_LENGTH) {
  if (!Number.isInteger(length) || length < MIN_PASSWORD_LENGTH || length > 128) {
    throw new Error(`自动生成密码长度必须是 ${MIN_PASSWORD_LENGTH} 到 128 之间的整数。`);
  }

  const chars = [
    PASSWORD_UPPER[crypto.randomInt(PASSWORD_UPPER.length)],
    PASSWORD_LOWER[crypto.randomInt(PASSWORD_LOWER.length)],
    PASSWORD_DIGITS[crypto.randomInt(PASSWORD_DIGITS.length)],
    PASSWORD_SYMBOLS[crypto.randomInt(PASSWORD_SYMBOLS.length)],
  ];

  while (chars.length < length) {
    chars.push(PASSWORD_ALL[crypto.randomInt(PASSWORD_ALL.length)]);
  }

  // Fisher-Yates shuffle using CSPRNG
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }

  return chars.join("");
}

/**
 * Hashes a password with the exact same scrypt parameters used by
 * scripts/hash-password.mjs and src/lib/security/password.ts.
 */
export function hashPasswordScrypt(password) {
  if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`密码长度至少需要 ${MIN_PASSWORD_LENGTH} 个字符。`);
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    throw new Error(`密码长度不能超过 ${MAX_PASSWORD_LENGTH} 个字符。`);
  }
  if (password.trim().length === 0) {
    throw new Error("密码不能全为空白字符。");
  }
  if (/[\r\n\0]/.test(password)) {
    throw new Error("密码不能包含换行符或空字节控制字符。");
  }

  const salt = crypto.randomBytes(SCRYPT_PARAMS.saltBytes);
  const derived = crypto.scryptSync(password, salt, SCRYPT_PARAMS.keylen, {
    N: SCRYPT_PARAMS.N,
    r: SCRYPT_PARAMS.r,
    p: SCRYPT_PARAMS.p,
    maxmem: SCRYPT_PARAMS.maxmem,
  });

  return [
    "scrypt",
    String(SCRYPT_PARAMS.N),
    String(SCRYPT_PARAMS.r),
    String(SCRYPT_PARAMS.p),
    salt.toString("base64url"),
    derived.toString("base64url"),
  ].join(":");
}

/**
 * Validates a domain name or bare IPv4/IPv6 address and resolves the matching
 * Caddyfile path (./deploy/Caddyfile for domains, ./deploy/Caddyfile.ip for IPs).
 */
export function validateAndNormalizeDomainOrIp(rawInput) {
  assertNoControlChars(rawInput, "MAILDOCK_DOMAIN");
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error("MAILDOCK_DOMAIN 不能为空，请提供域名或服务器公网 IP。");
  }
  if (/[\s/@?#\\$`'"!]/.test(trimmed)) {
    throw new Error("MAILDOCK_DOMAIN 只能填写纯域名或裸 IP，不得包含协议、路径、@ 或空白字符。");
  }

  // Unwrap optional brackets around IPv6 addresses
  const isBracketed = trimmed.startsWith("[") && trimmed.endsWith("]");
  const candidateIp = isBracketed ? trimmed.slice(1, -1) : trimmed;
  const ipVersion = net.isIP(candidateIp);

  if (ipVersion === 4) {
    if (isBracketed) {
      throw new Error("IPv4 地址不能使用方括号包裹。");
    }
    if (candidateIp === "0.0.0.0") {
      throw new Error("MAILDOCK_DOMAIN 不能为未指定地址 0.0.0.0。");
    }
    return {
      host: candidateIp,
      isIp: true,
      ipVersion: 4,
      caddyfilePath: IP_CADDYFILE_PATH,
    };
  }

  if (ipVersion === 6) {
    let parsedUrl;
    try {
      parsedUrl = new URL(`https://[${candidateIp}]`);
    } catch {
      throw new Error("MAILDOCK_DOMAIN 不是有效的 IPv6 地址。");
    }
    if (parsedUrl.hostname === "[::]" || parsedUrl.hostname === "::") {
      throw new Error("MAILDOCK_DOMAIN 不能为未指定地址 ::。");
    }
    const normalizedV6 = parsedUrl.hostname.startsWith("[")
      ? parsedUrl.hostname
      : `[${parsedUrl.hostname}]`;
    return {
      host: normalizedV6,
      isIp: true,
      ipVersion: 6,
      caddyfilePath: IP_CADDYFILE_PATH,
    };
  }

  if (isBracketed || trimmed.includes(":")) {
    throw new Error("MAILDOCK_DOMAIN 格式无效，请填写合法域名或裸 IP（不带端口和协议）。");
  }

  const lower = trimmed.toLowerCase();
  if (lower.length > 253 || lower.startsWith(".") || lower.endsWith(".") || lower.includes("..")) {
    throw new Error("MAILDOCK_DOMAIN 域名格式无效。");
  }

  const labels = lower.split(".");
  if (labels.length < 2) {
    throw new Error("MAILDOCK_DOMAIN 域名必须包含有效后缀（例如 mail.example.com），或直接填写公网 IP。");
  }

  for (const label of labels) {
    if (!DNS_LABEL_RE.test(label)) {
      throw new Error(`MAILDOCK_DOMAIN 包含无效域名标签: ${label}`);
    }
  }

  const tld = labels[labels.length - 1];
  if (!TLD_ALPHA_RE.test(tld) && !TLD_PUNYCODE_RE.test(tld)) {
    throw new Error("MAILDOCK_DOMAIN 顶级域名无效（如果输入的是 IP，请检查 IPv4/IPv6 格式）。");
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(`https://${lower}`);
  } catch {
    throw new Error("MAILDOCK_DOMAIN 不是有效的域名。");
  }
  if (parsedUrl.hostname !== lower) {
    throw new Error("MAILDOCK_DOMAIN 域名规范化校验失败。");
  }

  return {
    host: lower,
    isIp: false,
    ipVersion: 0,
    caddyfilePath: DOMAIN_CADDYFILE_PATH,
  };
}

export function validateUsername(rawUsername) {
  assertNoControlChars(rawUsername, "MAILDOCK_AUTH_USERNAME");
  const trimmed = rawUsername.trim();
  if (!trimmed) {
    throw new Error("MAILDOCK_AUTH_USERNAME 不能为空。");
  }
  if (trimmed.length > 128) {
    throw new Error("MAILDOCK_AUTH_USERNAME 长度不能超过 128 个字符。");
  }
  if (USERNAME_FORBIDDEN_RE.test(trimmed)) {
    throw new Error("MAILDOCK_AUTH_USERNAME 包含空白、引号、$、# 或控制字符。");
  }
  return trimmed;
}

export function validateAcmeEmail(rawEmail, isIp) {
  if (rawEmail === undefined || rawEmail === null) {
    return "";
  }
  assertNoControlChars(rawEmail, "CADDY_ACME_EMAIL");
  const trimmed = rawEmail.trim();
  if (!trimmed) {
    return "";
  }
  if (trimmed.length > 254 || !EMAIL_RE.test(trimmed)) {
    throw new Error("CADDY_ACME_EMAIL 格式无效，请填写合法邮箱地址（例如 admin@example.com）。");
  }
  return isIp ? "" : trimmed;
}

/**
 * Pure builder that validates all inputs and constructs the .env.online content.
 */
export function buildOnlineEnvContent(options) {
  const domainInfo = validateAndNormalizeDomainOrIp(options.domain);
  const username = validateUsername(options.username ?? DEFAULT_USERNAME);

  let acmeEmail = "";
  if (domainInfo.isIp) {
    if (options.email !== undefined && options.email !== null && String(options.email).length > 0) {
      validateAcmeEmail(String(options.email), true);
    }
    acmeEmail = "";
  } else if (options.email !== undefined && options.email !== null && String(options.email).trim() !== "") {
    acmeEmail = validateAcmeEmail(String(options.email), false);
  } else {
    if (options.email !== undefined && options.email !== null) {
      assertNoControlChars(String(options.email), "CADDY_ACME_EMAIL");
    }
    acmeEmail = `admin@${domainInfo.host}`;
  }

  const passwordProvided = options.password !== undefined && options.password !== null && options.password !== "";
  const password = passwordProvided ? options.password : generateStrongPassword();
  const passwordHash = hashPasswordScrypt(password);

  const lines = [
    "# Generated by scripts/init-online-env.mjs (permissions 0600)",
    "# WARNING: Never commit this file to git.",
    "",
    `CADDYFILE_PATH=${domainInfo.caddyfilePath}`,
    `MAILDOCK_DOMAIN=${domainInfo.host}`,
    `CADDY_ACME_EMAIL=${acmeEmail}`,
    `MAILDOCK_AUTH_USERNAME=${username}`,
    `MAILDOCK_AUTH_PASSWORD_HASH=${passwordHash}`,
    "# MAILDOCK_IMAGE=ghcr.io/popo-ai-devil/maildock:latest",
    "# MAILDOCK_SESSION_SECRET=",
    "",
  ];

  return {
    content: lines.join("\n"),
    domain: domainInfo.host,
    isIp: domainInfo.isIp,
    ipVersion: domainInfo.ipVersion,
    caddyfilePath: domainInfo.caddyfilePath,
    acmeEmail,
    username,
    passwordHash,
    generatedPassword: passwordProvided ? null : password,
  };
}

function assertSafeTargetPath(resolvedPath, force) {
  let stat;
  try {
    stat = fs.lstatSync(resolvedPath);
  } catch (err) {
    if (err && typeof err === "object" && "code" in err && err.code === "ENOENT") {
      return;
    }
    throw err;
  }

  if (stat.isDirectory()) {
    throw new Error(`输出路径是目录而非文件: ${resolvedPath}`);
  }
  if (stat.isSymbolicLink()) {
    throw new Error(`出于安全原因拒绝覆盖符号链接: ${resolvedPath}`);
  }
  if (!force) {
    throw new Error(
      `目标文件已存在，已拒绝覆盖以保护生产密钥: ${resolvedPath}（如确需覆盖请传入 --force）。`
    );
  }
}

function writeNewFileMode0600(filePath, content) {
  const fd = fs.openSync(
    filePath,
    fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL,
    0o600
  );
  let closed = false;
  try {
    try {
      fs.fchmodSync(fd, 0o600);
    } catch {
      // Ignore on filesystems without POSIX fchmod support
    }
    fs.writeSync(fd, content, 0, "utf8");
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    closed = true;
  } catch (err) {
    if (!closed) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close error during cleanup
      }
    }
    try {
      fs.rmSync(filePath, { force: true });
    } catch {
      // Ignore cleanup failure
    }
    throw err;
  }
}

/**
 * Writes the generated .env.online file with strict 0o600 permissions,
 * refusing to overwrite existing files or symlinks unless force === true.
 * When force === true, writes to a sibling 0o600 temp file and atomically renames.
 */
export function writeOnlineEnvFile(options) {
  const outPathRaw = options.outPath ?? DEFAULT_OUT_PATH;
  assertNoControlChars(outPathRaw, "输出路径");
  const trimmedOut = outPathRaw.trim();
  if (!trimmedOut) {
    throw new Error("输出路径不能为空。");
  }

  const resolvedPath = path.resolve(trimmedOut);
  const force = Boolean(options.force);
  const built = buildOnlineEnvContent(options);

  const parentDir = path.dirname(resolvedPath);
  fs.mkdirSync(parentDir, { recursive: true });
  assertSafeTargetPath(resolvedPath, force);

  if (force) {
    const tmpName = `.${path.basename(resolvedPath)}.tmp-${process.pid}-${crypto.randomBytes(8).toString("hex")}`;
    const tmpPath = path.join(parentDir, tmpName);
    writeNewFileMode0600(tmpPath, built.content);
    try {
      assertSafeTargetPath(resolvedPath, true);
      fs.renameSync(tmpPath, resolvedPath);
    } catch (err) {
      try {
        fs.rmSync(tmpPath, { force: true });
      } catch {
        // Ignore cleanup failure
      }
      throw err;
    }
  } else {
    try {
      writeNewFileMode0600(resolvedPath, built.content);
    } catch (err) {
      if (err && typeof err === "object" && "code" in err && err.code === "EEXIST") {
        throw new Error(
          `目标文件已存在，已拒绝覆盖以保护生产密钥: ${resolvedPath}（如确需覆盖请传入 --force）。`
        );
      }
      throw err;
    }
  }

  return {
    ...built,
    outPath: resolvedPath,
  };
}

export function parseCliArgs(argv) {
  const result = {
    help: false,
    force: false,
    domain: undefined,
    username: undefined,
    password: undefined,
    email: undefined,
    outPath: DEFAULT_OUT_PATH,
  };

  const valueFlags = new Map([
    ["--domain", "domain"],
    ["--username", "username"],
    ["--password", "password"],
    ["--email", "email"],
    ["--out", "outPath"],
  ]);

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      result.help = true;
      continue;
    }
    if (arg === "--force" || arg === "-f") {
      result.force = true;
      continue;
    }

    const eqIdx = arg.indexOf("=");
    if (eqIdx > 0) {
      const flag = arg.slice(0, eqIdx);
      const val = arg.slice(eqIdx + 1);
      const key = valueFlags.get(flag);
      if (!key) {
        throw new Error(`未知参数: ${flag}`);
      }
      result[key] = val;
      continue;
    }

    const key = valueFlags.get(arg);
    if (key) {
      if (i + 1 >= argv.length) {
        throw new Error(`参数 ${arg} 缺少取值。`);
      }
      result[key] = argv[i + 1];
      i += 1;
      continue;
    }

    throw new Error(`未知参数: ${arg}`);
  }

  return result;
}

function promptLine(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

function promptHidden(question) {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    const stdout = process.stdout;
    stdout.write(question);

    const wasRaw = stdin.isRaw;
    if (stdin.isTTY) {
      stdin.setRawMode(true);
    }
    stdin.resume();
    stdin.setEncoding("utf8");

    let value = "";
    const cleanup = () => {
      stdin.removeListener("data", onData);
      if (stdin.isTTY && typeof wasRaw === "boolean") {
        stdin.setRawMode(wasRaw);
      }
      stdin.pause();
    };

    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === "\u0003") {
          cleanup();
          stdout.write("\n");
          reject(new Error("已取消输入。"));
          return;
        }
        if (ch === "\r" || ch === "\n") {
          cleanup();
          stdout.write("\n");
          resolve(value);
          return;
        }
        if (ch === "\u007f" || ch === "\b") {
          if (value.length > 0) {
            value = value.slice(0, -1);
          }
          continue;
        }
        value += ch;
      }
    };

    stdin.on("data", onData);
  });
}

function printHelp() {
  console.log("用法: npm run init:online -- [选项]");
  console.log("");
  console.log("一键生成用于 docker-compose.online.yml 的 .env.online（权限 0600，自动识别域名或裸 IP）。");
  console.log("");
  console.log("选项:");
  console.log("  --domain <domain-or-ip>  访问域名（如 mail.example.com）或服务器公网 IP（如 203.0.113.10）");
  console.log("  --username <user>        登录用户名（默认: admin）");
  console.log("  --password <pw>          登录密码（12-512 位；留空自动生成 24 位高熵密码，注意命令行传参可能进入 shell 历史）");
  console.log("  --email <acme-email>     Let's Encrypt 通知邮箱（仅域名模式需要；裸 IP 模式自动留空）");
  console.log("  --out <path>             输出文件路径（默认: .env.online）");
  console.log("  --force, -f              覆盖已存在的目标文件（默认拒绝覆盖以防误删生产密钥）");
  console.log("  --help, -h               显示此帮助信息");
}

async function main() {
  const parsed = parseCliArgs(process.argv.slice(2));
  if (parsed.help) {
    printHelp();
    return;
  }

  let domain = parsed.domain;
  let username = parsed.username;
  let password = parsed.password;
  let email = parsed.email;

  if (!domain) {
    if (!process.stdin.isTTY) {
      throw new Error("非交互模式下必须传入 --domain <domain-or-ip>（使用 --help 查看帮助）。");
    }
    domain = await promptLine("请输入访问域名（如 mail.example.com）或公网裸 IP（如 203.0.113.10）: ");
    const domainInfo = validateAndNormalizeDomainOrIp(domain);
    if (!domainInfo.isIp && email === undefined) {
      const emailInput = await promptLine(`请输入 HTTPS 证书通知邮箱（留空默认 admin@${domainInfo.host}）: `);
      email = emailInput.trim() || `admin@${domainInfo.host}`;
    }
    if (username === undefined) {
      const userInput = await promptLine(`请输入登录用户名（默认 ${DEFAULT_USERNAME}）: `);
      username = userInput.trim() || DEFAULT_USERNAME;
    }
    if (password === undefined) {
      const pwInput = await promptHidden("请输入登录密码（至少 12 位；直接回车自动生成高熵随机密码）: ");
      if (pwInput.length > 0) {
        const pwConfirm = await promptHidden("请再次输入密码确认: ");
        if (pwInput !== pwConfirm) {
          throw new Error("两次输入的密码不一致。");
        }
        password = pwInput;
      }
    }
  }

  const res = writeOnlineEnvFile({
    domain,
    username: username ?? DEFAULT_USERNAME,
    password,
    email,
    outPath: parsed.outPath,
    force: parsed.force,
  });

  console.log(`已生成配置文件: ${res.outPath} (权限 0600)`);
  console.log(`模式: ${res.isIp ? `裸 IP (IPv${res.ipVersion}) + Caddy 内置自签名 HTTPS` : "域名 + Caddy 自动申请 HTTPS 证书"}`);
  console.log(`CADDYFILE_PATH: ${res.caddyfilePath}`);
  console.log(`MAILDOCK_DOMAIN: ${res.domain}`);
  console.log(`MAILDOCK_AUTH_USERNAME: ${res.username}`);
  if (res.generatedPassword) {
    console.log("");
    console.log("已自动生成高熵随机登录密码（仅显示一次，请立即保存到密码管理器）：");
    console.log(`MAILDOCK_LOGIN_PASSWORD=${res.generatedPassword}`);
  }
  console.log("");
  console.log("下一步：运行以下命令拉取预构建镜像并启动服务：");
  console.log(`  docker compose -f docker-compose.online.yml --env-file ${parsed.outPath} pull`);
  console.log(`  docker compose -f docker-compose.online.yml --env-file ${parsed.outPath} up -d`);
}

const isMainModule =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  main().catch((err) => {
    console.error(`错误: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
