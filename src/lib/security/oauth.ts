import crypto from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDbContext } from "@/db";
import { accounts, type AccountRow } from "@/db/schema";
import { MAIL_PROVIDER_PRESETS } from "@/lib/presets";
import type { OAuthProviderId } from "@/lib/v2-types";
import { decryptSecret, encryptSecret } from "./crypto";
import { isAllowedLocalHostHeader } from "./local-request";
import type { RuntimeSecurityConfig } from "./runtime-config";

export const OAUTH_TX_COOKIE_NAME = "maildock_oauth_tx";
export const OAUTH_TX_TTL_SECONDS = 10 * 60;
export const OAUTH_FETCH_TIMEOUT_MS = 15_000;
export const OAUTH_ACCESS_TOKEN_REFRESH_BUFFER_MS = 60_000;
const OAUTH_TX_AAD = "oauth-tx:v1";

export class OAuthError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(message: string, status = 400, code = "OAUTH_ERROR") {
    super(message);
    this.name = "OAuthError";
    this.status = status;
    this.code = code;
  }
}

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

export interface ValidOAuthAccessTokenResult {
  accountId: string;
  email: string;
  provider: OAuthProviderId;
  accessToken: string;
  tokenType: string;
  expiresAt: number | null;
  refreshed: boolean;
}

const strictEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email()
  .max(254)
  .refine((v) => !/[\r\n\0]/.test(v));

const oauthTxSchema = z.object({
  v: z.literal(1),
  provider: z.enum(["gmail", "outlook"]),
  state: z.string().min(16),
  codeVerifier: z.string().min(32),
  redirectUri: z.string().url(),
  accountId: z.string().nullable(),
  sessionHash: z.string().nullable().default(null),
  createdAt: z.number(),
  expiresAt: z.number(),
});

export type OAuthTransactionPayload = z.infer<typeof oauthTxSchema>;

const inFlightTokenRefreshes = new Map<string, Promise<ValidOAuthAccessTokenResult>>();

export function parseOAuthProvider(raw: string): OAuthProviderId | null {
  const normalized = raw.trim().toLowerCase();
  if (normalized === "gmail" || normalized === "outlook") {
    return normalized;
  }
  return null;
}

export function hashOAuthSessionId(sessionId: string): string {
  return crypto.createHash("sha256").update(sessionId, "utf8").digest("hex");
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
 * Validates that an existing target account requested for re-authorization exists
 * and matches the requested OAuth provider.
 */
export function validateOAuthTargetAccount(
  accountId: string,
  provider: OAuthProviderId
): AccountRow {
  const ctx = getDbContext();
  const target = ctx.db.select().from(accounts).where(eq(accounts.id, accountId)).get();
  if (!target) {
    throw new OAuthError("目标邮箱账号不存在，无法重新授权。", 404, "OAUTH_TARGET_NOT_FOUND");
  }
  if (target.provider !== provider) {
    throw new OAuthError(
      "目标邮箱账号的服务商与所选 OAuth2 提供商不匹配，已拒绝重新授权。",
      409,
      "OAUTH_PROVIDER_CONFLICT"
    );
  }
  return target;
}

/**
 * Creates an encrypted OAuth2 PKCE + CSRF state transaction cookie and authorization URL.
 */
export function startOAuthAuthorization(params: {
  provider: OAuthProviderId;
  baseOrigin: string;
  accountId?: string | null;
  sessionId?: string | null;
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
    throw new OAuthError(
      `${def.label} OAuth2 尚未配置，请先设置环境变量 ${def.clientIdEnv} 与 ${def.clientSecretEnv}。`,
      400,
      "OAUTH_NOT_CONFIGURED"
    );
  }

  if (params.accountId) {
    validateOAuthTargetAccount(params.accountId, params.provider);
  }

  const nowMs = params.nowMs ?? Date.now();
  const state = crypto.randomBytes(24).toString("base64url");
  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = computePkceCodeChallenge(codeVerifier);
  const redirectUri = buildOAuthCallbackUrl(params.provider, params.baseOrigin);
  const sessionHash = params.sessionId ? hashOAuthSessionId(params.sessionId) : null;

  const txPayload: OAuthTransactionPayload = {
    v: 1,
    provider: params.provider,
    state,
    codeVerifier,
    redirectUri,
    accountId: params.accountId ?? null,
    sessionHash,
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
 * Strictly decrypts the OAuth2 transaction cookie and verifies state, expiry,
 * provider, and online session binding against CSRF or cross-session replay.
 */
export function verifyOAuthCallbackState(params: {
  rawCookie: string | null | undefined;
  expectedProvider: OAuthProviderId;
  returnedState: string | null | undefined;
  currentSessionId?: string | null;
  isOnline?: boolean;
  nowMs?: number;
}):
  | { ok: true; tx: OAuthTransactionPayload }
  | {
      ok: false;
      reason:
        | "missing_cookie"
        | "invalid_cookie"
        | "provider_mismatch"
        | "session_mismatch"
        | "expired"
        | "state_mismatch";
    } {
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

  if (params.isOnline) {
    if (!tx.sessionHash || !params.currentSessionId) {
      return { ok: false, reason: "session_mismatch" };
    }
    const actualSessionHash = hashOAuthSessionId(params.currentSessionId);
    if (!timingSafeCompareStrings(tx.sessionHash, actualSessionHash)) {
      return { ok: false, reason: "session_mismatch" };
    }
  } else if (tx.sessionHash) {
    // Reject online-bound transaction cookie if replayed in local mode
    return { ok: false, reason: "session_mismatch" };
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

async function fetchOAuthWithTimeout(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(OAUTH_FETCH_TIMEOUT_MS),
    });
  } catch (err) {
    if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
      throw new OAuthError("连接 OAuth2 授权服务器超时，请稍后重试。", 504, "OAUTH_UPSTREAM_TIMEOUT");
    }
    throw err;
  }
}

function parseStrictEmailCandidate(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const res = strictEmailSchema.safeParse(raw);
  return res.success ? res.data : null;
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
    throw new OAuthError(`${def.label} OAuth2 凭据未配置`, 400, "OAUTH_NOT_CONFIGURED");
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

  const tokenRes = await fetchOAuthWithTimeout(def.tokenUrl, {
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
    throw new OAuthError(`OAuth2 令牌交换失败：${errDesc}`, 400, "OAUTH_TOKEN_EXCHANGE_FAILED");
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
  let idTokenVerifiedEmail: string | null = null;

  if (idToken) {
    const claims = decodeJwtPayloadUnsafe(idToken);
    if (claims) {
      if (claims.email_verified === false) {
        throw new OAuthError(
          "OAuth2 账户邮箱尚未通过提供商验证（email_verified=false），已拒绝绑定。",
          403,
          "OAUTH_EMAIL_UNVERIFIED"
        );
      }
      if (typeof claims.name === "string" && claims.name.trim()) {
        displayName = claims.name.trim();
      }
      if (claims.email_verified === true) {
        idTokenVerifiedEmail = parseStrictEmailCandidate(
          claims.email ?? claims.preferred_username ?? claims.upn
        );
      }
    }
  }

  // Prefer verifying profile via authoritative HTTPS userInfoUrl when id_token lacked email_verified=true
  if (idTokenVerifiedEmail) {
    email = idTokenVerifiedEmail;
  } else {
    const infoRes = await fetchOAuthWithTimeout(def.userInfoUrl, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
    });
    if (!infoRes.ok) {
      throw new OAuthError(
        `获取 OAuth2 用户邮箱信息失败（HTTP ${infoRes.status}）。`,
        400,
        "OAUTH_USERINFO_FAILED"
      );
    }

    const infoJson = (await infoRes.json().catch(() => ({}))) as Record<string, unknown>;
    if (infoJson.email_verified === false) {
      throw new OAuthError(
        "OAuth2 账户邮箱尚未通过提供商验证（email_verified=false），已拒绝绑定。",
        403,
        "OAUTH_EMAIL_UNVERIFIED"
      );
    }
    if (params.provider === "gmail" && infoJson.email_verified !== true) {
      throw new OAuthError(
        "Google OAuth2 用户信息未确认邮箱已验证（email_verified !== true），已拒绝绑定。",
        403,
        "OAUTH_EMAIL_UNVERIFIED"
      );
    }

    email = parseStrictEmailCandidate(infoJson.email ?? infoJson.preferred_username);
    if (!displayName && typeof infoJson.name === "string" && infoJson.name.trim()) {
      displayName = infoJson.name.trim();
    }
  }

  if (!email) {
    throw new OAuthError("未能从 OAuth2 提供商获取合法且已验证的邮箱地址。", 400, "OAUTH_INVALID_EMAIL");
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
  const parsedEmail = strictEmailSchema.safeParse(params.email);
  if (!parsedEmail.success) {
    throw new OAuthError("无效的 OAuth2 邮箱地址格式。", 400, "OAUTH_INVALID_EMAIL");
  }
  const normalizedEmail = parsedEmail.data;
  const preset = MAIL_PROVIDER_PRESETS[params.provider];

  let target: AccountRow | undefined;
  if (params.existingAccountId) {
    const byId = validateOAuthTargetAccount(params.existingAccountId, params.provider);
    if (byId.email.trim().toLowerCase() !== normalizedEmail) {
      throw new OAuthError(
        "授权回调的邮箱地址与待重新授权的原账号邮箱不一致，已拒绝覆盖。",
        409,
        "OAUTH_EMAIL_CONFLICT"
      );
    }
    target = byId;
  } else {
    const byEmail = ctx.db
      .select()
      .from(accounts)
      .where(eq(accounts.email, normalizedEmail))
      .get();
    if (byEmail) {
      if (byEmail.provider !== params.provider) {
        throw new OAuthError(
          "该邮箱在本地已绑定为其他服务商配置，请勿通过不匹配的 OAuth2 提供商覆盖。",
          409,
          "OAUTH_PROVIDER_CONFLICT"
        );
      }
      target = byEmail;
    }
  }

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

/**
 * Retrieves a valid OAuth2 access token for `accountId`, decrypting `encrypted_oauth_tokens`
 * and automatically refreshing via `refresh_token` if within 60 seconds of expiry.
 * Ready for direct integration into IMAP/SMTP XOAUTH2 transport after PR #12 merges.
 */
export async function getValidOAuthAccessToken(
  accountId: string,
  options: { nowMs?: number } = {}
): Promise<ValidOAuthAccessTokenResult> {
  const ctx = getDbContext();
  const account = ctx.db.select().from(accounts).where(eq(accounts.id, accountId)).get();
  if (!account) {
    throw new OAuthError("邮箱账号不存在。", 404, "ACCOUNT_NOT_FOUND");
  }
  if (account.authType !== "oauth2" || !account.oauthProvider || !account.encryptedOauthTokens) {
    throw new OAuthError("该邮箱账号未绑定 OAuth2 授权令牌。", 400, "OAUTH_NOT_BOUND");
  }

  const provider = parseOAuthProvider(account.oauthProvider);
  if (!provider) {
    throw new OAuthError("账号关联了不受支持的 OAuth2 提供商。", 400, "OAUTH_UNSUPPORTED_PROVIDER");
  }

  const bundle = decryptAccountOAuthTokens(account.id, account.encryptedOauthTokens);
  const nowMs = options.nowMs ?? Date.now();
  const needsRefresh =
    !bundle.accessToken ||
    (bundle.expiresAt !== null && bundle.expiresAt - nowMs <= OAUTH_ACCESS_TOKEN_REFRESH_BUFFER_MS);

  if (!needsRefresh) {
    return {
      accountId: account.id,
      email: account.email,
      provider,
      accessToken: bundle.accessToken,
      tokenType: bundle.tokenType,
      expiresAt: bundle.expiresAt,
      refreshed: false,
    };
  }

  const existingFlight = inFlightTokenRefreshes.get(account.id);
  if (existingFlight) {
    return existingFlight;
  }

  const refreshPromise = (async (): Promise<ValidOAuthAccessTokenResult> => {
    if (!bundle.refreshToken) {
      throw new OAuthError(
        "OAuth2 访问令牌已过期且缺少 refresh_token，请重新完成 OAuth2 授权。",
        401,
        "OAUTH_REFRESH_TOKEN_MISSING"
      );
    }

    const def = OAUTH_PROVIDERS[provider];
    const creds = readOAuthCredentials(provider);
    if (!creds.configured || !creds.clientId || !creds.clientSecret) {
      throw new OAuthError(
        `${def.label} OAuth2 凭据未配置，无法自动刷新访问令牌。`,
        400,
        "OAUTH_NOT_CONFIGURED"
      );
    }

    const form = new URLSearchParams({
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      refresh_token: bundle.refreshToken,
      grant_type: "refresh_token",
    });

    const tokenRes = await fetchOAuthWithTimeout(def.tokenUrl, {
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
      throw new OAuthError(`OAuth2 刷新访问令牌失败：${errDesc}`, 401, "OAUTH_REFRESH_FAILED");
    }

    const nextExpiresIn =
      typeof tokenJson.expires_in === "number" && Number.isFinite(tokenJson.expires_in)
        ? tokenJson.expires_in
        : null;
    const refreshTimeMs = options.nowMs ?? Date.now();

    const updatedBundle: OAuthTokenBundle = {
      provider,
      accessToken: tokenJson.access_token,
      refreshToken:
        typeof tokenJson.refresh_token === "string" && tokenJson.refresh_token
          ? tokenJson.refresh_token
          : bundle.refreshToken,
      tokenType: typeof tokenJson.token_type === "string" ? tokenJson.token_type : bundle.tokenType,
      scope: typeof tokenJson.scope === "string" ? tokenJson.scope : bundle.scope,
      expiresAt: nextExpiresIn !== null ? refreshTimeMs + nextExpiresIn * 1000 : null,
      idTokenPresent: bundle.idTokenPresent,
      updatedAt: refreshTimeMs,
    };

    const reEncrypted = encryptAccountOAuthTokens(account.id, updatedBundle);
    ctx.db
      .update(accounts)
      .set({
        encryptedOauthTokens: reEncrypted,
        updatedAt: refreshTimeMs,
      })
      .where(eq(accounts.id, account.id))
      .run();

    return {
      accountId: account.id,
      email: account.email,
      provider,
      accessToken: updatedBundle.accessToken,
      tokenType: updatedBundle.tokenType,
      expiresAt: updatedBundle.expiresAt,
      refreshed: true,
    };
  })();

  inFlightTokenRefreshes.set(account.id, refreshPromise);
  try {
    return await refreshPromise;
  } finally {
    inFlightTokenRefreshes.delete(account.id);
  }
}
