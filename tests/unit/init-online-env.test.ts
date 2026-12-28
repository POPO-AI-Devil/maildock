import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseScryptHash, verifyScryptPassword } from "@/lib/security/password";
import { parseStrictPublicOrigin } from "@/lib/security/runtime-config";

interface DomainOrIpResult {
  host: string;
  isIp: boolean;
  ipVersion: 0 | 4 | 6;
  caddyfilePath: string;
}

interface BuildOnlineEnvOptions {
  domain: string;
  username?: string;
  password?: string;
  email?: string;
}

interface BuildOnlineEnvResult {
  content: string;
  domain: string;
  isIp: boolean;
  ipVersion: 0 | 4 | 6;
  caddyfilePath: string;
  acmeEmail: string;
  username: string;
  passwordHash: string;
  generatedPassword: string | null;
}

interface WriteOnlineEnvOptions extends BuildOnlineEnvOptions {
  outPath?: string;
  force?: boolean;
}

interface WriteOnlineEnvResult extends BuildOnlineEnvResult {
  outPath: string;
}

interface ParsedCliArgs {
  help: boolean;
  force: boolean;
  domain?: string;
  username?: string;
  password?: string;
  email?: string;
  outPath: string;
}

interface InitOnlineEnvModule {
  MIN_PASSWORD_LENGTH: number;
  MAX_PASSWORD_LENGTH: number;
  DEFAULT_GENERATED_PASSWORD_LENGTH: number;
  SCRYPT_PARAMS: Readonly<{
    N: number;
    r: number;
    p: number;
    keylen: number;
    saltBytes: number;
    maxmem: number;
  }>;
  generateStrongPassword: (length?: number) => string;
  hashPasswordScrypt: (password: string) => string;
  validateAndNormalizeDomainOrIp: (input: string) => DomainOrIpResult;
  validateUsername: (input: string) => string;
  validateAcmeEmail: (input: string | undefined, isIp: boolean) => string;
  buildOnlineEnvContent: (options: BuildOnlineEnvOptions) => BuildOnlineEnvResult;
  writeOnlineEnvFile: (options: WriteOnlineEnvOptions) => WriteOnlineEnvResult;
  parseCliArgs: (argv: string[]) => ParsedCliArgs;
}

const SCRIPT_PATH = path.resolve(process.cwd(), "scripts/init-online-env.mjs");

async function loadInitOnlineEnvModule(): Promise<InitOnlineEnvModule> {
  const url = pathToFileURL(SCRIPT_PATH).href;
  return (await import(url)) as InitOnlineEnvModule;
}

describe("scripts/init-online-env.mjs", () => {
  let mod: InitOnlineEnvModule;
  let tmpDir: string;

  beforeEach(async () => {
    mod = await loadInitOnlineEnvModule();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "maildock-init-online-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("auto-detects domain vs bare IPv4/IPv6 and selects matching Caddyfile", () => {
    const domainRes = mod.validateAndNormalizeDomainOrIp("Mail.Example.COM");
    expect(domainRes).toEqual({
      host: "mail.example.com",
      isIp: false,
      ipVersion: 0,
      caddyfilePath: "./deploy/Caddyfile",
    });
    expect(parseStrictPublicOrigin(`https://${domainRes.host}`).hostname).toBe("mail.example.com");

    const ipv4Res = mod.validateAndNormalizeDomainOrIp("203.0.113.10");
    expect(ipv4Res).toEqual({
      host: "203.0.113.10",
      isIp: true,
      ipVersion: 4,
      caddyfilePath: "./deploy/Caddyfile.ip",
    });
    expect(parseStrictPublicOrigin(`https://${ipv4Res.host}`).hostname).toBe("203.0.113.10");

    const ipv6Bare = mod.validateAndNormalizeDomainOrIp("2001:db8::1");
    expect(ipv6Bare).toEqual({
      host: "[2001:db8::1]",
      isIp: true,
      ipVersion: 6,
      caddyfilePath: "./deploy/Caddyfile.ip",
    });
    expect(parseStrictPublicOrigin(`https://${ipv6Bare.host}`).hostname).toBe("[2001:db8::1]");

    const ipv6Bracketed = mod.validateAndNormalizeDomainOrIp("[2001:db8::1]");
    expect(ipv6Bracketed).toEqual(ipv6Bare);
  });

  it("generates scrypt hashes compatible with runtime password verification", () => {
    expect(mod.SCRYPT_PARAMS).toEqual({
      N: 16384,
      r: 8,
      p: 1,
      keylen: 64,
      saltBytes: 16,
      maxmem: 128 * 1024 * 1024,
    });

    const explicitPassword = "MaildockStrongPass#2026!";
    const built = mod.buildOnlineEnvContent({
      domain: "mail.example.com",
      username: "admin",
      password: explicitPassword,
      email: "ops@example.com",
    });

    expect(built.generatedPassword).toBeNull();
    expect(built.caddyfilePath).toBe("./deploy/Caddyfile");
    expect(built.acmeEmail).toBe("ops@example.com");
    expect(built.passwordHash.includes("$")).toBe(false);
    expect(built.content).toContain("CADDYFILE_PATH=./deploy/Caddyfile\n");
    expect(built.content).toContain("MAILDOCK_DOMAIN=mail.example.com\n");
    expect(built.content).toContain("CADDY_ACME_EMAIL=ops@example.com\n");
    expect(built.content).toContain("MAILDOCK_AUTH_USERNAME=admin\n");
    expect(built.content).toContain(`MAILDOCK_AUTH_PASSWORD_HASH=${built.passwordHash}\n`);
    expect(built.content).not.toContain(explicitPassword);

    const parsedHash = parseScryptHash(built.passwordHash);
    expect(parsedHash.n).toBe(16384);
    expect(parsedHash.r).toBe(8);
    expect(parsedHash.p).toBe(1);
    expect(parsedHash.salt.length).toBe(16);
    expect(parsedHash.digest.length).toBe(64);
    expect(verifyScryptPassword(explicitPassword, parsedHash)).toBe(true);
    expect(verifyScryptPassword("WrongPassword#2026!", parsedHash)).toBe(false);
  });

  it("auto-generates high-entropy passwords when --password is omitted", () => {
    const built = mod.buildOnlineEnvContent({
      domain: "203.0.113.42",
      username: "ops_user",
    });

    expect(built.isIp).toBe(true);
    expect(built.caddyfilePath).toBe("./deploy/Caddyfile.ip");
    expect(built.acmeEmail).toBe("");
    expect(built.content).toContain("CADDYFILE_PATH=./deploy/Caddyfile.ip\n");
    expect(built.content).toContain("CADDY_ACME_EMAIL=\n");
    expect(built.generatedPassword).not.toBeNull();

    const genPw = built.generatedPassword ?? "";
    expect(genPw.length).toBe(mod.DEFAULT_GENERATED_PASSWORD_LENGTH);
    expect(genPw.includes("$")).toBe(false);
    expect(/[A-Z]/.test(genPw)).toBe(true);
    expect(/[a-z]/.test(genPw)).toBe(true);
    expect(/[0-9]/.test(genPw)).toBe(true);
    expect(/[@#%^*_\-+=]/.test(genPw)).toBe(true);
    expect(built.content).not.toContain(genPw);

    const parsedHash = parseScryptHash(built.passwordHash);
    expect(verifyScryptPassword(genPw, parsedHash)).toBe(true);
  });

  it("writes files with 0600 permissions and blocks overwrite without --force", () => {
    const outFile = path.join(tmpDir, ".env.online");
    const first = mod.writeOnlineEnvFile({
      domain: "mail.example.com",
      username: "admin",
      password: "InitialPassword#2026!",
      email: "admin@example.com",
      outPath: outFile,
    });

    expect(first.outPath).toBe(outFile);
    const stat1 = fs.statSync(outFile);
    expect(stat1.mode & 0o777).toBe(0o600);
    const originalContent = fs.readFileSync(outFile, "utf8");

    // Refuses overwrite without force and preserves original file
    expect(() =>
      mod.writeOnlineEnvFile({
        domain: "other.example.com",
        username: "other",
        password: "AnotherPassword#2026!",
        outPath: outFile,
      })
    ).toThrow(/已存在|拒绝覆盖/);
    expect(fs.readFileSync(outFile, "utf8")).toBe(originalContent);

    // Loosen permissions artificially, then atomically overwrite with --force and verify new inode + 0600 + no temp leftovers
    fs.chmodSync(outFile, 0o644);
    const second = mod.writeOnlineEnvFile({
      domain: "198.51.100.7",
      username: "rotated",
      password: "RotatedPassword#2026!",
      outPath: outFile,
      force: true,
    });
    expect(second.isIp).toBe(true);
    const stat2 = fs.statSync(outFile);
    expect(stat2.mode & 0o777).toBe(0o600);
    expect(stat2.ino).not.toBe(stat1.ino);
    expect(fs.readdirSync(tmpDir).filter((name) => name.includes(".tmp-"))).toEqual([]);
    const updatedContent = fs.readFileSync(outFile, "utf8");
    expect(updatedContent).toContain("MAILDOCK_DOMAIN=198.51.100.7\n");
    expect(updatedContent).toContain("CADDYFILE_PATH=./deploy/Caddyfile.ip\n");
    expect(updatedContent).toContain("MAILDOCK_AUTH_USERNAME=rotated\n");

    // Refuse symlink overwrite (valid and dangling) both with and without --force
    const symlinkTarget = path.join(tmpDir, "target.txt");
    const symlinkPath = path.join(tmpDir, "link.env");
    fs.writeFileSync(symlinkTarget, "keep-me", "utf8");
    fs.symlinkSync(symlinkTarget, symlinkPath);
    for (const force of [false, true]) {
      expect(() =>
        mod.writeOnlineEnvFile({
          domain: "mail.example.com",
          username: "admin",
          password: "SymlinkPassword#2026!",
          outPath: symlinkPath,
          force,
        })
      ).toThrow(/符号链接/);
    }
    expect(fs.readFileSync(symlinkTarget, "utf8")).toBe("keep-me");

    const danglingTarget = path.join(tmpDir, "does-not-exist.txt");
    const danglingLink = path.join(tmpDir, "dangling.env");
    fs.symlinkSync(danglingTarget, danglingLink);
    for (const force of [false, true]) {
      expect(() =>
        mod.writeOnlineEnvFile({
          domain: "mail.example.com",
          username: "admin",
          password: "DanglingPassword#2026!",
          outPath: danglingLink,
          force,
        })
      ).toThrow(/符号链接/);
    }
    expect(fs.existsSync(danglingTarget)).toBe(false);
    expect(fs.readdirSync(tmpDir).filter((name) => name.includes(".tmp-"))).toEqual([]);

    // Refuse writing to a directory target
    const dirTarget = path.join(tmpDir, "env-dir");
    fs.mkdirSync(dirTarget);
    for (const force of [false, true]) {
      expect(() =>
        mod.writeOnlineEnvFile({
          domain: "mail.example.com",
          username: "admin",
          password: "DirTargetPassword#2026!",
          outPath: dirTarget,
          force,
        })
      ).toThrow(/目录/);
    }
  });

  it("rejects invalid domains, empty usernames, weak passwords, and CRLF/env injection", () => {
    const invalidDomains = [
      "",
      "   ",
      "https://mail.example.com",
      "http://203.0.113.10",
      "mail.example.com/app",
      "mail.example.com:8443",
      "mail.example.com@evil.com",
      "0.0.0.0",
      "::",
      "[::]",
      "[203.0.113.10]",
      "999.999.999.999",
      "localhost",
      "-leading.example.com",
      "trailing-.example.com",
      "double..dot.example.com",
      ".example.com",
      "example.com.",
      "mail.example.com\nMAILDOCK_MODE=local",
      "mail.example.com\r\nMAILDOCK_AUTH_PASSWORD=pwned",
      "mail.example.com\0",
      "mail.example.com;id",
      "mail.example.com$HOME",
    ];
    for (const bad of invalidDomains) {
      expect(() => mod.validateAndNormalizeDomainOrIp(bad), `domain=${JSON.stringify(bad)}`).toThrow();
    }

    const invalidUsernames = [
      "",
      "   ",
      "admin\nMAILDOCK_MODE=local",
      "admin\r\nFOO=bar",
      "admin\0",
      "admin$HOME",
      "admin user",
      "admin#comment",
      'admin"quote',
      "a".repeat(129),
    ];
    for (const bad of invalidUsernames) {
      expect(() => mod.validateUsername(bad), `username=${JSON.stringify(bad)}`).toThrow();
    }

    const invalidEmails = [
      "not-an-email",
      "admin@localhost",
      "admin@example.com\nMAILDOCK_MODE=local",
      "admin@example.com\r\nFOO=bar",
      "admin@example.com\0",
      "admin$x@example.com",
    ];
    for (const bad of invalidEmails) {
      expect(() => mod.validateAcmeEmail(bad, false), `email=${JSON.stringify(bad)}`).toThrow();
    }

    // Weak, whitespace-only, overly long, or control-char passwords rejected
    expect(mod.MAX_PASSWORD_LENGTH).toBe(512);
    expect(() => mod.hashPasswordScrypt("short-11chr")).toThrow();
    expect(() => mod.hashPasswordScrypt("            ")).toThrow(/空白/);
    expect(() => mod.hashPasswordScrypt("\t ".repeat(8))).toThrow(/空白/);
    expect(() => mod.hashPasswordScrypt("A".repeat(513))).toThrow(/512/);
    expect(() => mod.hashPasswordScrypt("ValidLength12\nInjected")).toThrow();
    expect(() => mod.hashPasswordScrypt("ValidLength12\0Null")).toThrow();

    // Exact 512-character boundary password is accepted and verifies cleanly
    const maxLenPw = "P".repeat(512);
    const maxLenHash = mod.hashPasswordScrypt(maxLenPw);
    expect(verifyScryptPassword(maxLenPw, parseScryptHash(maxLenHash))).toBe(true);

    // Out path CRLF injection rejected
    expect(() =>
      mod.writeOnlineEnvFile({
        domain: "mail.example.com",
        password: "ValidPassword#2026!",
        outPath: `${tmpDir}/.env\n.evil`,
      })
    ).toThrow();
  });

  it("parses CLI arguments strictly and runs end-to-end via node subprocess", () => {
    expect(
      mod.parseCliArgs([
        "--domain",
        "mail.example.com",
        "--username=ops",
        "--email",
        "ops@example.com",
        "--out",
        "/tmp/.env.online",
        "--force",
      ])
    ).toEqual({
      help: false,
      force: true,
      domain: "mail.example.com",
      username: "ops",
      password: undefined,
      email: "ops@example.com",
      outPath: "/tmp/.env.online",
    });

    expect(() => mod.parseCliArgs(["--unknown-flag", "1"])).toThrow(/未知参数/);
    expect(() => mod.parseCliArgs(["--domain"])).toThrow(/缺少取值/);

    const outFile = path.join(tmpDir, "cli.env.online");
    const stdout = execFileSync(
      process.execPath,
      [SCRIPT_PATH, "--domain", "203.0.113.88", "--username", "cliadmin", "--out", outFile],
      { encoding: "utf8" }
    );

    expect(fs.statSync(outFile).mode & 0o777).toBe(0o600);
    const pwMatch = stdout.match(/^MAILDOCK_LOGIN_PASSWORD=(.+)$/m);
    expect(pwMatch).not.toBeNull();
    const generatedPw = pwMatch?.[1] ?? "";

    const content = fs.readFileSync(outFile, "utf8");
    const hashMatch = content.match(/^MAILDOCK_AUTH_PASSWORD_HASH=(.+)$/m);
    expect(hashMatch).not.toBeNull();
    expect(content).toContain("CADDYFILE_PATH=./deploy/Caddyfile.ip\n");
    expect(content).toContain("MAILDOCK_DOMAIN=203.0.113.88\n");
    expect(content).toContain("MAILDOCK_AUTH_USERNAME=cliadmin\n");
    expect(verifyScryptPassword(generatedPw, parseScryptHash(hashMatch?.[1] ?? ""))).toBe(true);

    // Running again without --force must fail with non-zero exit code
    expect(() =>
      execFileSync(
        process.execPath,
        [SCRIPT_PATH, "--domain", "203.0.113.88", "--out", outFile],
        { encoding: "utf8", stdio: "pipe" }
      )
    ).toThrow();
  });
});
