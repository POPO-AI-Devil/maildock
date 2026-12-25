#!/usr/bin/env node

import crypto from "node:crypto";
import readline from "node:readline";

const MIN_PASSWORD_LENGTH = 12;
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const SCRYPT_SALT_BYTES = 16;
const SCRYPT_MAXMEM_BYTES = 128 * 1024 * 1024;

function hashPassword(password) {
  if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`密码长度至少需要 ${MIN_PASSWORD_LENGTH} 个字符。`);
  }
  if (/\0/.test(password)) {
    throw new Error("密码不能包含空字节控制字符。");
  }

  const salt = crypto.randomBytes(SCRYPT_SALT_BYTES);
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: SCRYPT_MAXMEM_BYTES,
  });

  return [
    "scrypt",
    String(SCRYPT_N),
    String(SCRYPT_R),
    String(SCRYPT_P),
    salt.toString("base64url"),
    derived.toString("base64url"),
  ].join(":");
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

async function readPipedPassword() {
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });
  for await (const line of rl) {
    if (line.length > 0) {
      rl.close();
      return line;
    }
  }
  return "";
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    console.log("用法: npm run hash-password");
    console.log("交互模式会隐藏回显输入密码并生成 scrypt 盐值哈希（至少 12 位）。");
    console.log("管道模式示例: printf '%s\\n' 'YourStrongPassword123!' | npm run hash-password --silent");
    process.exit(0);
  }

  const rawOnly = args.includes("--raw");

  if (!process.stdin.isTTY) {
    const pw = await readPipedPassword();
    const hash = hashPassword(pw);
    console.log(hash);
    return;
  }

  const pw1 = await promptHidden("请输入 Maildock 在线登录密码（至少 12 位）: ");
  if (pw1.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`密码长度至少需要 ${MIN_PASSWORD_LENGTH} 个字符。`);
  }
  const pw2 = await promptHidden("请再次输入密码确认: ");
  if (pw1 !== pw2) {
    throw new Error("两次输入的密码不一致。");
  }

  const hash = hashPassword(pw1);
  if (rawOnly) {
    console.log(hash);
    return;
  }

  console.log("");
  console.log("请将以下配置写入 .env.online：");
  console.log(`MAILDOCK_AUTH_PASSWORD_HASH=${hash}`);
}

main().catch((err) => {
  console.error(`错误: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
