import crypto from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDbContext } from "@/db";
import { accounts } from "@/db/schema";
import { MAIL_PROVIDER_PRESETS } from "@/lib/presets";
import type { OAuthProviderId } from "@/lib/v2-types";
import { decryptSecret, encryptSecret } from "./crypto";
import { isAllowedLocalHostHeader } from "./local-request";
import type { RuntimeSecurityConfig } from "./runtime-config";

export const OAUTH_TX_COOKIE_NAME = "maildock_oauth_tx";
export const OAUTH_TX_TTL_SECONDS = 10 * 60;
const OAUTH_TX_AAD = "oauth-tx:v1";

interface OAuthProviderDefinition {
  provider: OAuthProviderId;
  label: string;
  clientIdEnv: string;
  clientSecretEnv: string;
  authUrl: string;
  tokenUrl: string;
  userInfoUrl: string;
  scopes: string[];
  extraAuthParams: Record<string, string>;
  guideSteps: string[];
}

const OAUTH_PROVIDERS: Record<OAuthProviderId, OAuthProviderDefinition> = {
  gmail: {
    provider: "gmail",
    label: "Google Gmail",
    clientIdEnv: "MAILDOCK_GOOGLE_CLIENT_ID",
    clientSecretEnv: "MAILDOCK_GOOGLE_CLIENT_SECRET",
    authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    userInfoUrl: "https://openidconnect.googleapis.com/v1/userinfo",
    scopes: ["openid", "email", "profile", "https://mail.google.com/"],
    extraAuthParams: {
      access_type: "offline",
      prompt: "consent",
    },
    guideSteps: [
      "在 Google Cloud Console 创建 OAuth 2.0 Web 客户端凭据，并启用 Gmail API。",
      "将下方回调地址（Callback URL）添加到已获授权的重定向 URI 列表中。",
      "在环境变量中配置 MAILDOCK_GOOGLE_CLIENT_ID 与 MAILDOCK_GOOGLE_CLIENT_SECRET 后重启服务即可启用。",
    ],
  },
  outlook: {
    provider: "outlook",
    label: "Microsoft Outlook",
    clientIdEnv: "MAILDOCK_MICROSOFT_CLIENT_ID",
    clientSecretEnv: "MAILDOCK_MICROSOFT_CLIENT_SECRET",
    authUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    tokenUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    userInfoUrl: "https://graph.microsoft.com/oidc/userinfo",
    scopes: [
      "openid",
      "email",
      "profile",
      "offline_access",
      "https://outlook.office.com/IMAP.AccessAsUser.All",
      "https://outlook.office.com/SMTP.Send",
    ],
    extraAuthParams: {
      response_mode: "query",
    },
    guideSteps: [
      "在 Microsoft Entra ID（Azure AD）注册 Web 应用，支持个人 Microsoft 账户与工作/学校账户。",
      "将下方回调地址（Callback URL）添加为 Web 重定向 URI，并授予 IMAP/SMTP 权限。",
      "在环境变量中配置 MAILDOCK_MICROSOFT_CLIENT_ID 与 MAILDOCK_MICROSOFT_CLIENT_SECRET 后重启服务即可启用。",
    ],
  },
};

export interface OAuthProviderPublicStatus {
  provider: OAuthProviderId;
  label: string;
  configured: boolean;
  hasClientId: boolean;
  hasClientSecret: boolean;
  callbackUrl: string;
  envVars: {
    clientId: string;
    clientSecret: string;
  };
  scopes: string[];
  guideSteps: string[];
}

export interface ConnectedOAuthAccountInfo {
  id: string;
  email: string;
  displayName: string;
  provider: string;
  oauthProvider: OAuthProviderId | null;
  hasOauthTokens: boolean;
  updatedAt: number;
}

export interface OAuthTokenBundle {
  provider: OAuthProviderId;
  accessToken: string;
  refreshToken: string | null;
  tokenType: string;
  scope: string | null;
  expiresAt: number | null;
  idTokenPresent: boolean;
  updatedAt: number;
}

const oauthTxSchema = z.object({
  v: z.literal(1),
  provider: z.enum(["gmail", "outlook"]),
  state: z.string().min(16),
  codeVerifier: z.string().min(32),
  redirectUri: z.string().url(),
  accountId: z.string().nullable(),
  createdAt: z.number(),
  expiresAt: z.number(),
});

export type OAuthTransactionPayload = z.infer<typeof oauthTxSchema>;

export function parseOAuthProvider(raw: string): OAuthProviderId | null {
  const normalized = raw.trim().toLowerCase();
  if (normalized === "gmail" || normalized === "outlook") {
    return normalized;
  }
  return null;
}

export function resolveOAuthBaseOrigin(
  req: Pick<Request, "headers">,
  config: RuntimeSecurityConfig
): string {
  if (config.mode === "online") {
    return config.publicOrigin.origin;
  }
  const host = req.headers.get("host");
  if (host && isAllowedLocalHostHeader(host)) {
    return `http://${host.trim().toLowerCase()}`;
  }
  return "http://127.0.0.1:3000";
}

export function buildOAuthCallbackUrl(provider: OAuthProviderId, baseOrigin: string): string {
  return `${baseOrigin.replace(/\/+$/, "")}/api/oauth/${provider}/callback`;
}

export function readOAuthCredentials(provider: OAuthProviderId): {
  configured: boolean;
  clientId: string | null;
  clientSecret: string | null;
} {
  const def = OAUTH_PROVIDERS[provider];
  const clientId = process.env[def.clientIdEnv]?.trim() || null;
  const clientSecret = process.env[def.clientSecretEnv]?.trim() || null;
  return {
    configured: Boolean(clientId && clientSecret),
    clientId,
    clientSecret,
  };
}

export function getOAuthProviderPublicStatus(
  provider: OAuthProviderId,
  baseOrigin: string
): OAuthProviderPublicStatus {
  const def = OAUTH_PROVIDERS[provider];
  const creds = readOAuthCredentials(provider);
  return {
    provider,
    label: def.label,
    configured: creds.configured,
    hasClientId: Boolean(creds.clientId),
    hasClientSecret: Boolean(creds.clientSecret),
    callbackUrl: buildOAuthCallbackUrl(provider, baseOrigin),
    envVars: {
      clientId: def.clientIdEnv,
      clientSecret: def.clientSecretEnv,
    },
    scopes: def.scopes,
    guideSteps: def.guideSteps,
  };
}

export function listAllOAuthProviderStatuses(baseOrigin: string): OAuthProviderPublicStatus[] {
  return [
    getOAuthProviderPublicStatus("gmail", baseOrigin),
    getOAuthProviderPublicStatus("outlook", baseOrigin),
  ];
}

export function listConnectedOAuthAccounts(): ConnectedOAuthAccountInfo[] {
  const ctx = getDbContext();
  const rows = ctx.db
    .select({
      id: accounts.id,
      email: accounts.email,
      displayName: accounts.displayName,
      provider: accounts.provider,
      authType: accounts.authType,
      oauthProvider: accounts.oauthProvider,
      encryptedOauthTokens: accounts.encryptedOauthTokens,
      updatedAt: accounts.updatedAt,
    })
    .from(accounts)
    .where(eq(accounts.authType, "oauth2"))
    .orderBy(asc(accounts.createdAt))
    .all();

  return rows.map((row) => ({
    id: row.id,
    email: row.email,
    displayName: row.displayName,
    provider: row.provider,
    oauthProvider: (row.oauthProvider ?? null) as OAuthProviderId | null,
    hasOauthTokens: Boolean(row.encryptedOauthTokens),
    updatedAt: row.updatedAt,
  }));
}

export function computePkceCodeChallenge(codeVerifier: string): string {
  return crypto.createHash("sha256").update(codeVerifier, "utf8").digest("base64url");
}

/**
 * Creates an encrypted OAuth2 PKCE + CSRF state transaction cookie and authorization URL.
 */
export function startOAuthAuthorization(params: {
  provider: OAuthProviderId;
  baseOrigin: string;
  accountId?: string | null;
  nowMs?: number;
}): {
  authorizationUrl: string;
  state: string;
  codeVerifier: string;
  codeChallenge: string;
  sealedCookie: string;
  redirectUri: string;
} {
  const def = OAUTH_PROVIDERS[params.provider];
  const creds = readOAuthCredentials(params.provider);
  if (!creds.configured || !creds.clientId) {
    throw new Error(
      `${def.label} OAuth2 尚未配置，请先设置环境变量 ${def.clientIdEnv} 与 ${def.clientSecretEnv}。`
    );
  }

  const nowMs = params.nowMs ?? Date.now();
  const state = crypto.randomBytes(24).toString("base64url");
  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = computePkceCodeChallenge(codeVerifier);
  const redirectUri = buildOAuthCallbackUrl(params.provider, params.baseOrigin);

  const txPayload: OAuthTransactionPayload = {
    v: 1,
    provider: params.provider,
    state,
    codeVerifier,
    redirectUri,
    accountId: params.accountId ?? null,
    createdAt: nowMs,
    expiresAt: nowMs + OAUTH_TX_TTL_SECONDS * 1000,
  };

  const sealedCookie = encryptSecret(JSON.stringify(txPayload), OAUTH_TX_AAD);

  const url = new URL(def.authUrl);
  url.searchParams.set("client_id", creds.clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", def.scopes.join(" "));
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  for (const [k, v] of Object.entries(def.extraAuthParams)) {
    url.searchParams.set(k, v);
  }

  return {
    authorizationUrl: url.toString(),
    state,
    codeVerifier,
    codeChallenge,
    sealedCookie,
    redirectUri,
  };
}

function timingSafeCompareStrings(a: string, b: string): boolean {
  const hashA = crypto.createHash("sha256").update(a, "utf8").digest();
  const hashB = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Strictly decrypts the OAuth2 transaction cookie and verifies state & expiry against CSRF.
 */
export function verifyOAuthCallbackState(params: {
  rawCookie: string | null | undefined;
  expectedProvider: OAuthProviderId;
  returnedState: string | null | undefined;
  nowMs?: number;
}):
  | { ok: true; tx: OAuthTransactionPayload }
  | { ok: false; reason: "missing_cookie" | "invalid_cookie" | "provider_mismatch" | "expired" | "state_mismatch" } {
  if (!params.rawCookie || !params.rawCookie.trim()) {
    return { ok: false, reason: "missing_cookie" };
  }

  let tx: OAuthTransactionPayload;
  try {
    const plaintext = decryptSecret(params.rawCookie.trim(), OAUTH_TX_AAD);
    tx = oauthTxSchema.parse(JSON.parse(plaintext));
  } catch {
    return { ok: false, reason: "invalid_cookie" };
  }

  if (tx.provider !== params.expectedProvider) {
    return { ok: false, reason: "provider_mismatch" };
  }

  const nowMs = params.nowMs ?? Date.now();
  if (nowMs > tx.expiresAt) {
    return { ok: false, reason: "expired" };
  }

  const stateCandidate = params.returnedState?.trim() ?? "";
  if (!stateCandidate || !timingSafeCompareStrings(tx.state, stateCandidate)) {
    return { ok: false, reason: "state_mismatch" };
  }

  return { ok: true, tx };
}

export function buildOAuthTxCookieAttributes(isOnline: boolean, clear = false) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/api/oauth",
    secure: isOnline,
    maxAge: clear ? 0 : OAUTH_TX_TTL_SECONDS,
  };
}

function decodeJwtPayloadUnsafe(jwt: string): Record<string, unknown> | null {
  const parts = jwt.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const decoded = Buffer.from(parts[1], "base64url").toString("utf8");
    const parsed = JSON.parse(decoded);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function exchangeOAuthCodeAndResolveProfile(params: {
  provider: OAuthProviderId;
  code: string;
  codeVerifier: string;
  redirectUri: string;
  nowMs?: number;
}): Promise<{
  tokens: OAuthTokenBundle;
  email: string;
  displayName: string;
}> {
  const def = OAUTH_PROVIDERS[params.provider];
  const creds = readOAuthCredentials(params.provider);
  if (!creds.configured || !creds.clientId || !creds.clientSecret) {
    throw new Error(`${def.label} OAuth2 凭据未配置`);
  }

  const nowMs = params.nowMs ?? Date.now();
  const form = new URLSearchParams({
    client_id: creds.clientId,
    client_secret: creds.clientSecret,
    code: params.code,
    code_verifier: params.codeVerifier,
    redirect_uri: params.redirectUri,
    grant_type: "authorization_code",
  });

  const tokenRes = await fetch(def.tokenUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: form.toString(),
  });

  const tokenJson = (await tokenRes.json().catch(() => ({}))) as Record<string, unknown>;
  if (!tokenRes.ok || typeof tokenJson.access_token !== "string" || !tokenJson.access_token) {
    const errDesc =
      typeof tokenJson.error_description === "string"
        ? tokenJson.error_description
        : typeof tokenJson.error === "string"
          ? tokenJson.error
          : `HTTP ${tokenRes.status}`;
    throw new Error(`OAuth2 令牌交换失败：${errDesc}`);
  }

  const accessToken = tokenJson.access_token;
  const refreshToken = typeof tokenJson.refresh_token === "string" ? tokenJson.refresh_token : null;
  const tokenType = typeof tokenJson.token_type === "string" ? tokenJson.token_type : "Bearer";
  const scope = typeof tokenJson.scope === "string" ? tokenJson.scope : null;
  const expiresIn =
    typeof tokenJson.expires_in === "number" && Number.isFinite(tokenJson.expires_in)
      ? tokenJson.expires_in
      : null;
  const idToken = typeof tokenJson.id_token === "string" ? tokenJson.id_token : null;

  let email: string | null = null;
  let displayName: string | null = null;

  if (idToken) {
    const claims = decodeJwtPayloadUnsafe(idToken);
    if (claims) {
      const candidateEmail =
        (typeof claims.email === "string" && claims.email) ||
        (typeof claims.preferred_username === "string" && claims.preferred_username) ||
        (typeof claims.upn === "string" && claims.upn) ||
        null;
      if (candidateEmail && candidateEmail.includes("@")) {
        email = candidateEmail.trim().toLowerCase();
      }
      if (typeof claims.name === "string" && claims.name.trim()) {
        displayName = claims.name.trim();
      }
    }
  }

  if (!email) {
    const infoRes = await fetch(def.userInfoUrl, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
    });
    if (infoRes.ok) {
      const infoJson = (await infoRes.json().catch(() => ({}))) as Record<string, unknown>;
      const candidateEmail =
        (typeof infoJson.email === "string" && infoJson.email) ||
        (typeof infoJson.preferred_username === "string" && infoJson.preferred_username) ||
        null;
      if (candidateEmail && candidateEmail.includes("@")) {
        email = candidateEmail.trim().toLowerCase();
      }
      if (!displayName && typeof infoJson.name === "string" && infoJson.name.trim()) {
        displayName = infoJson.name.trim();
      }
    }
  }

  if (!email || /[\r\n\0]/.test(email)) {
    throw new Error("未能从 OAuth2 提供商获取有效的邮箱地址。");
  }

  const safeDisplayName = (displayName || email.split("@")[0] || email)
    .replace(/[\r\n\0]/g, "")
    .slice(0, 100);

  return {
    tokens: {
      provider: params.provider,
      accessToken,
      refreshToken,
      tokenType,
      scope,
      expiresAt: expiresIn !== null ? nowMs + expiresIn * 1000 : null,
      idTokenPresent: Boolean(idToken),
      updatedAt: nowMs,
    },
    email,
    displayName: safeDisplayName,
  };
}

export function encryptAccountOAuthTokens(accountId: string, tokens: OAuthTokenBundle): string {
  return encryptSecret(JSON.stringify(tokens), `account:${accountId}:oauth`);
}

export function decryptAccountOAuthTokens(accountId: string, envelope: string): OAuthTokenBundle {
  const plaintext = decryptSecret(envelope, `account:${accountId}:oauth`);
  return JSON.parse(plaintext) as OAuthTokenBundle;
}

export function saveOAuthAccountConnection(params: {
  provider: OAuthProviderId;
  email: string;
  displayName: string;
  tokens: OAuthTokenBundle;
  existingAccountId?: string | null;
  nowMs?: number;
}): { accountId: string; email: string; created: boolean } {
  const ctx = getDbContext();
  const nowMs = params.nowMs ?? Date.now();
  const normalizedEmail = params.email.trim().toLowerCase();
  const preset = MAIL_PROVIDER_PRESETS[params.provider];

  const existingById = params.existingAccountId
    ? ctx.db.select().from(accounts).where(eq(accounts.id, params.existingAccountId)).get()
    : undefined;
  const existingByEmail = ctx.db
    .select()
    .from(accounts)
    .where(eq(accounts.email, normalizedEmail))
    .get();
  const target = existingById ?? existingByEmail;

  if (target) {
    // Preserve existing refreshToken if provider omitted it during re-authorization
    let mergedTokens = params.tokens;
    if (!mergedTokens.refreshToken && target.encryptedOauthTokens) {
      try {
        const previous = decryptAccountOAuthTokens(target.id, target.encryptedOauthTokens);
        if (previous.refreshToken) {
          mergedTokens = { ...mergedTokens, refreshToken: previous.refreshToken };
        }
      } catch {
        // Ignore unreadable legacy token bundle
      }
    }

    const encryptedOauthTokens = encryptAccountOAuthTokens(target.id, mergedTokens);
    ctx.db
      .update(accounts)
      .set({
        displayName: params.displayName || target.displayName,
        authType: "oauth2",
        oauthProvider: params.provider,
        encryptedOauthTokens,
        updatedAt: nowMs,
      })
      .where(eq(accounts.id, target.id))
      .run();

    return { accountId: target.id, email: target.email, created: false };
  }

  const accountId = crypto.randomUUID();
  const encryptedOauthTokens = encryptAccountOAuthTokens(accountId, params.tokens);
  const placeholderSecret = encryptSecret(`oauth2:${params.provider}`, `account:${accountId}:secret`);

  ctx.db
    .insert(accounts)
    .values({
      id: accountId,
      email: normalizedEmail,
      displayName: params.displayName,
      provider: preset.id,
      imapHost: preset.imapHost,
      imapPort: preset.imapPort,
      imapSecurity: preset.imapSecurity,
      smtpHost: preset.smtpHost,
      smtpPort: preset.smtpPort,
      smtpSecurity: preset.smtpSecurity,
      username: normalizedEmail,
      encryptedSecret: placeholderSecret,
      badgeColor: preset.defaultColorKey,
      enabled: true,
      syncStatus: "idle",
      lastSyncedAt: null,
      lastError: null,
      syncWindowDays: 90,
      signatureHtml: "",
      signatureText: "",
      authType: "oauth2",
      oauthProvider: params.provider,
      encryptedOauthTokens,
      createdAt: nowMs,
      updatedAt: nowMs,
    })
    .run();

  return { accountId, email: normalizedEmail, created: true };
}
