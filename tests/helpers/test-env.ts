import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { closeDbContext } from "@/db";
import { resetSyncSchedulerForTest } from "@/lib/mail/sync-scheduler";
import { resetMasterKeyCache } from "@/lib/security/crypto";
import { resetLoginRateLimiter } from "@/lib/security/rate-limit";
import { resetSessionSecretCache } from "@/lib/security/runtime-config";

export interface IsolatedTestEnv {
  rootDir: string;
  dataDir: string;
  secretsDir: string;
  keyFilePath: string;
  tlsCert: string;
  tlsKey: string;
  caCertPath: string;
  cleanup: () => void;
}

export function createIsolatedTestEnv(prefix = "maildock-test-"): IsolatedTestEnv {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const dataDir = path.join(rootDir, "data");
  const secretsDir = path.join(rootDir, "secrets");
  const certsDir = path.join(rootDir, "certs");
  const keyFilePath = path.join(secretsDir, "master.key");

  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(secretsDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(certsDir, { recursive: true, mode: 0o700 });

  const keyPath = path.join(certsDir, "server.key");
  const certPath = path.join(certsDir, "server.crt");
  const extConfPath = path.join(certsDir, "openssl.cnf");

  fs.writeFileSync(
    extConfPath,
    [
      "[req]",
      "distinguished_name = req_dn",
      "x509_extensions = v3_req",
      "prompt = no",
      "[req_dn]",
      "CN = localhost",
      "[v3_req]",
      "subjectAltName = DNS:localhost,IP:127.0.0.1",
      "basicConstraints = CA:FALSE",
      "keyUsage = digitalSignature,keyEncipherment",
      "extendedKeyUsage = serverAuth",
    ].join("\n"),
    "utf8"
  );

  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      keyPath,
      "-out",
      certPath,
      "-days",
      "2",
      "-config",
      extConfPath,
    ],
    { stdio: "pipe" }
  );

  const tlsCert = fs.readFileSync(certPath, "utf8");
  const tlsKey = fs.readFileSync(keyPath, "utf8");

  process.env.MAILDOCK_DATA_DIR = dataDir;
  process.env.MAILDOCK_KEY_FILE = keyFilePath;
  process.env.MAILDOCK_ALLOW_LOCAL_MOCK_MAIL = "1";
  process.env.MAILDOCK_EXTRA_CA_CERT = certPath;
  delete process.env.MAILDOCK_MASTER_KEY;
  delete process.env.MAILDOCK_MODE;
  delete process.env.MAILDOCK_PUBLIC_ORIGIN;
  delete process.env.MAILDOCK_TRUST_PROXY;
  delete process.env.MAILDOCK_AUTH_USERNAME;
  delete process.env.MAILDOCK_AUTH_PASSWORD_HASH;
  delete process.env.MAILDOCK_AUTH_PASSWORD;
  delete process.env.MAILDOCK_SESSION_SECRET;

  resetMasterKeyCache();
  resetSessionSecretCache();
  resetLoginRateLimiter();
  resetSyncSchedulerForTest();
  closeDbContext();

  return {
    rootDir,
    dataDir,
    secretsDir,
    keyFilePath,
    tlsCert,
    tlsKey,
    caCertPath: certPath,
    cleanup: () => {
      resetSyncSchedulerForTest();
      closeDbContext();
      resetMasterKeyCache();
      resetSessionSecretCache();
      resetLoginRateLimiter();
      delete process.env.MAILDOCK_DATA_DIR;
      delete process.env.MAILDOCK_KEY_FILE;
      delete process.env.MAILDOCK_ALLOW_LOCAL_MOCK_MAIL;
      delete process.env.MAILDOCK_EXTRA_CA_CERT;
      delete process.env.MAILDOCK_MASTER_KEY;
      delete process.env.MAILDOCK_MODE;
      delete process.env.MAILDOCK_PUBLIC_ORIGIN;
      delete process.env.MAILDOCK_TRUST_PROXY;
      delete process.env.MAILDOCK_AUTH_USERNAME;
      delete process.env.MAILDOCK_AUTH_PASSWORD_HASH;
      delete process.env.MAILDOCK_AUTH_PASSWORD;
      delete process.env.MAILDOCK_SESSION_SECRET;
      fs.rmSync(rootDir, { recursive: true, force: true });
    },
  };
}
