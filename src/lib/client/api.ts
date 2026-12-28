"use client";

import type { AccountBadgeColorKey, MailProviderId, MailProviderPreset, SecurityMode } from "@/lib/presets";
import type {
  AccountStorageBreakdown,
  BillCategory,
  ContactRecord,
  IcsEventSummary,
  MailRuleAction,
  MailRuleCondition,
  MailRuleRecord,
  OAuthProviderId,
  ScheduledSendRecord,
  SecurityCenterStatus,
  ThreadSummary,
} from "@/lib/v2-types";
import type { RemoteFolderMeta } from "@/lib/v22-types";

export interface ClientAccount {
  id: string;
  email: string;
  displayName: string;
  provider: MailProviderId;
  badgeColor: AccountBadgeColorKey;
  imapHost: string;
  imapPort: number;
  imapSecurity: SecurityMode;
  smtpHost: string;
  smtpPort: number;
  smtpSecurity: SecurityMode;
  username: string;
  hasSecret: boolean;
  enabled: boolean;
  syncStatus: string;
  lastSyncedAt: number | null;
  lastError: string | null;
  syncWindowDays: number;
  signatureText: string;
  signatureHtml: string;
  remoteFolders?: RemoteFolderMeta[];
  unreadCount: number;
}

export interface EmailAddr {
  name: string;
  address: string;
}

export interface ClientMessageSummary {
  id: string;
  accountId: string;
  accountEmail: string;
  accountDisplayName: string;
  accountProvider: string;
  accountBadgeColor: AccountBadgeColorKey;
  folderRole: string;
  remoteFolder: string;
  threadId?: string | null;
  hasIcs?: boolean;
  threadCount?: number;
  threadUnreadCount?: number;
  subject: string;
  fromName: string;
  fromAddress: string;
  to: EmailAddr[];
  snippet: string;
  isRead: boolean;
  isStarred: boolean;
  isArchived: boolean;
  hasAttachments: boolean;
  snoozedUntil: number | null;
  customFolder: string | null;
  listUnsubscribeUrl: string | null;
  dateMs: number;
}

export interface ClientAttachment {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  contentId?: string | null;
  isInline: boolean;
  isBlocked: boolean;
  blockReason: string | null;
  isCached?: boolean;
}

export interface ClientMessageDetail extends ClientMessageSummary {
  messageId: string | null;
  inReplyTo: string | null;
  referencesHeader: string | null;
  cc: EmailAddr[];
  textBody: string;
  sanitizedHtml: string;
  sandboxedHtml: string;
  blockedRemoteCount: number;
  allowRemoteImages: boolean;
  ics?: IcsEventSummary | null;
  icsAttachmentId?: string | null;
  attachments: ClientAttachment[];
}

export interface ClientThreadDetail {
  thread: ThreadSummary;
  messages: ClientMessageDetail[];
}

export interface FolderCounts {
  inboxUnread: number;
  starred: number;
  drafts: number;
  sent: number;
  archive: number;
  junk?: number;
  trash: number;
  snoozed: number;
}

export interface CustomFolderSummary {
  name: string;
  count: number;
}

export interface ClientStorageStats {
  quotaGb: number;
  quotaBytes: number;
  usedBytes: number;
  dbBytes: number;
  mainDbBytes: number;
  walBytes: number;
  shmBytes: number;
  attachmentsBytes: number;
  cachedAttachmentsBytes: number;
  cachedAttachmentsCount: number;
  purgeableCacheBytes: number;
  purgeableCacheCount: number;
  localRetainedBytes: number;
  localRetainedCount: number;
  inlineCachedBytes: number;
  nonInlineCachedBytes: number;
  lruThresholdBytes: number;
  usageRatio: number;
  isOverQuota: boolean;
  alertLevel: "normal" | "warning" | "critical";
  totalMessages: number;
  totalAttachments: number;
  accounts: AccountStorageBreakdown[];
  computedAt: number;
}

export interface ClientPurgeCacheResult {
  ok: true;
  scope: "non_inline" | "all";
  purgedCount: number;
  freedBytes: number;
  stats: ClientStorageStats;
}

export interface ClientSyncSettingsStatus {
  syncIntervalMinutes: 0 | 1 | 3 | 5 | 10;
  enabled: boolean;
  running: boolean;
  isTicking: boolean;
  consecutiveFailures: number;
  nextRunAt: number | null;
  lastRunAt: number | null;
  lastSuccessAt: number | null;
  lastError: string | null;
  backoffMs: number;
  allowedIntervals: ReadonlyArray<number>;
}

export class ApiRequestError extends Error {
  public readonly status: number;
  public readonly retryAfterSeconds?: number;

  constructor(message: string, status: number, retryAfterSeconds?: number) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

let cachedCsrfToken: string | null = null;

async function ensureCsrfToken(forceRefresh = false): Promise<string> {
  if (cachedCsrfToken && !forceRefresh) return cachedCsrfToken;
  const res = await fetch("/api/csrf", { credentials: "same-origin" });
  if (!res.ok) {
    throw new Error("获取 CSRF 安全令牌失败");
  }
  const data = (await res.json()) as { csrfToken: string };
  cachedCsrfToken = data.csrfToken;
  return cachedCsrfToken;
}

export async function apiRequest<T>(url: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? "GET").toUpperCase();
  const isMutating = method !== "GET" && method !== "HEAD" && method !== "OPTIONS";

  const makeHeaders = async (refreshToken = false): Promise<Headers> => {
    const headers = new Headers(init.headers);
    if (isMutating) {
      const token = await ensureCsrfToken(refreshToken);
      headers.set("X-Maildock-CSRF", token);
    }
    return headers;
  };

  let res = await fetch(url, {
    ...init,
    credentials: "same-origin",
    headers: await makeHeaders(false),
  });

  if (res.status === 403 && isMutating) {
    res = await fetch(url, {
      ...init,
      credentials: "same-origin",
      headers: await makeHeaders(true),
    });
  }

  const data = (await res.json().catch(() => ({}))) as T & {
    error?: string;
    retryAfterSeconds?: number;
  };
  if (!res.ok) {
    if (res.status === 401 && url !== "/api/auth/login" && typeof window !== "undefined") {
      if (window.location.pathname !== "/login") {
        window.dispatchEvent(new Event("maildock-unauthorized"));
      }
    }
    const retryHeader = res.headers.get("retry-after");
    const retrySec =
      typeof data.retryAfterSeconds === "number"
        ? data.retryAfterSeconds
        : retryHeader && /^\d+$/.test(retryHeader)
          ? Number(retryHeader)
          : undefined;
    throw new ApiRequestError(data.error || `请求失败 (${res.status})`, res.status, retrySec);
  }
  return data;
}

export type LoginResponse =
  | {
      ok: true;
      user: { username: string };
      requiresTotp?: false;
      usedRecoveryCode?: boolean;
      remainingRecoveryCodes?: number;
    }
  | {
      ok?: false;
      requiresTotp: true;
      challengeToken: string;
    };

export interface ClientSecurityCenterStatus extends SecurityCenterStatus {
  totpEnabled: boolean;
  recoveryCodesRemaining: number;
  hasPasswordOverride: boolean;
}

export interface ClientOAuthProviderStatus {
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

export interface ClientConnectedOAuthAccount {
  id: string;
  email: string;
  displayName: string;
  provider: string;
  oauthProvider: OAuthProviderId | null;
  hasOauthTokens: boolean;
  updatedAt: number;
}

export interface ClientOAuthStatusResponse {
  providers: ClientOAuthProviderStatus[];
  connectedAccounts: ClientConnectedOAuthAccount[];
}

export async function loginApi(username: string, password: string): Promise<LoginResponse> {
  return apiRequest("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
}

export async function verifyLoginTotpApi(
  challengeToken: string,
  code: string
): Promise<LoginResponse> {
  return apiRequest("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ challengeToken, code }),
  });
}

export async function changePasswordApi(
  currentPassword: string,
  newPassword: string
): Promise<{ ok: boolean; revokedOtherSessions: number }> {
  return apiRequest("/api/auth/password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ currentPassword, newPassword }),
  });
}

export async function setupTotpApi(): Promise<{
  ok: boolean;
  secret: string;
  otpauthUri: string;
  qrSvg: string;
}> {
  return apiRequest("/api/auth/totp/setup", {
    method: "POST",
  });
}

export async function verifyTotpSetupApi(code: string): Promise<{
  ok: boolean;
  totpEnabled: boolean;
  recoveryCodes: string[];
}> {
  return apiRequest("/api/auth/totp/verify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code }),
  });
}

export async function disableTotpApi(
  currentPassword: string,
  code: string
): Promise<{ ok: boolean; totpEnabled: boolean }> {
  return apiRequest("/api/auth/totp/disable", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ currentPassword, code }),
  });
}

export async function fetchSecurityCenterStatusApi(): Promise<ClientSecurityCenterStatus> {
  return apiRequest("/api/auth/sessions");
}

export async function revokeSessionApi(
  sessionId: string
): Promise<{ ok: boolean; revokedCount: number }> {
  return apiRequest(`/api/auth/sessions/${encodeURIComponent(sessionId)}`, {
    method: "DELETE",
  });
}

export async function fetchOAuthStatusApi(): Promise<ClientOAuthStatusResponse> {
  return apiRequest("/api/oauth/status");
}

export async function logoutApi(): Promise<void> {
  await apiRequest("/api/auth/logout", { method: "POST" });
  cachedCsrfToken = null;
}

export async function fetchSessionApi(): Promise<{
  mode: "local" | "online";
  authenticated: boolean;
  username: string | null;
}> {
  return apiRequest("/api/auth/session");
}

export async function fetchPresets(): Promise<MailProviderPreset[]> {
  const data = await apiRequest<{ presets: MailProviderPreset[] }>("/api/presets");
  return data.presets;
}

export async function fetchAccounts(): Promise<ClientAccount[]> {
  const data = await apiRequest<{ accounts: ClientAccount[] }>("/api/accounts");
  return data.accounts;
}

export async function createAccountApi(payload: Record<string, unknown>): Promise<ClientAccount> {
  const data = await apiRequest<{ account: ClientAccount }>("/api/accounts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return data.account;
}

export async function updateAccountApi(id: string, payload: Record<string, unknown>): Promise<ClientAccount> {
  const data = await apiRequest<{ account: ClientAccount }>(`/api/accounts/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return data.account;
}

export async function deleteAccountApi(id: string): Promise<void> {
  await apiRequest(`/api/accounts/${id}`, { method: "DELETE" });
}

export async function testAccountApi(
  id: string,
  candidate?: Record<string, unknown>
): Promise<{ ok: boolean; imap?: { foldersCount?: number } }> {
  return apiRequest(`/api/accounts/${id}/test`, {
    method: "POST",
    ...(candidate
      ? {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(candidate),
        }
      : {}),
  });
}

export async function syncAccountApi(
  id: string,
  options?: {
    loadOlder?: boolean;
    olderWindowDays?: number;
    olderBatchSize?: number;
    syncWindowDays?: number;
  }
): Promise<{ ok: boolean; result?: { syncedMessages: number } }> {
  return apiRequest(`/api/accounts/${id}/sync`, {
    method: "POST",
    ...(options
      ? {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(options),
        }
      : {}),
  });
}

export async function syncAllApi(): Promise<{
  results: Array<{ accountId: string; email: string; ok: boolean; error?: string }>;
}> {
  return apiRequest("/api/sync", { method: "POST" });
}

export const DEFAULT_MESSAGES_PAGE_SIZE = 50;

/**
 * Appends incoming paginated messages onto existing items while deduplicating by `id`,
 * preserving stable display ordering even when new messages arrive between page fetches.
 */
export function mergePaginatedMessages<T extends { id: string }>(
  existing: T[],
  incoming: T[]
): T[] {
  if (incoming.length === 0) return existing;
  if (existing.length === 0) {
    const seen = new Set<string>();
    const result: T[] = [];
    for (const item of incoming) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        result.push(item);
      }
    }
    return result;
  }

  const seen = new Set(existing.map((item) => item.id));
  const merged = existing.slice();
  for (const item of incoming) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      merged.push(item);
    }
  }
  return merged;
}

export async function fetchDemoStatusApi(): Promise<{ demoMode: boolean }> {
  return apiRequest("/api/demo/status");
}

export async function fetchMessagesApi(
  params: {
    q?: string;
    accountId?: string;
    folder?: string;
    unreadOnly?: boolean;
    hasAttachments?: boolean;
    groupBy?: "message" | "thread";
    from?: string;
    dateFrom?: string | number;
    dateTo?: string | number;
    customFolder?: string;
    remoteFolder?: string;
    limit?: number;
    offset?: number;
  },
  options?: { signal?: AbortSignal }
): Promise<{
  total: number;
  unreadInboxCount: number;
  folderCounts: FolderCounts;
  customFolders: CustomFolderSummary[];
  groupBy?: "message" | "thread";
  messages: ClientMessageSummary[];
  threads?: ThreadSummary[];
}> {
  const qs = new URLSearchParams();
  if (params.q?.trim()) qs.set("q", params.q.trim());
  if (params.accountId) qs.set("accountId", params.accountId);
  if (params.folder) qs.set("folder", params.folder);
  if (params.unreadOnly) qs.set("unread", "1");
  if (params.hasAttachments) qs.set("attachments", "1");
  if (params.groupBy) qs.set("groupBy", params.groupBy);
  if (params.from?.trim()) qs.set("from", params.from.trim());
  if (params.dateFrom !== undefined && params.dateFrom !== "") qs.set("dateFrom", String(params.dateFrom));
  if (params.dateTo !== undefined && params.dateTo !== "") qs.set("dateTo", String(params.dateTo));
  if (params.customFolder?.trim()) qs.set("customFolder", params.customFolder.trim());
  if (params.remoteFolder?.trim()) qs.set("remoteFolder", params.remoteFolder.trim());
  const limit = Math.min(Math.max(Math.trunc(params.limit ?? DEFAULT_MESSAGES_PAGE_SIZE), 1), 100);
  const offset = Math.max(Math.trunc(params.offset ?? 0), 0);
  qs.set("limit", String(limit));
  qs.set("offset", String(offset));
  return apiRequest(`/api/messages?${qs.toString()}`, options?.signal ? { signal: options.signal } : {});
}

export async function fetchMessageDetailApi(
  id: string,
  allowRemote = false,
  theme?: string
): Promise<ClientMessageDetail> {
  const qs = new URLSearchParams();
  if (allowRemote) qs.set("allowRemote", "1");
  if (theme) qs.set("theme", theme);
  const query = qs.toString();
  const data = await apiRequest<{ message: ClientMessageDetail }>(
    `/api/messages/${encodeURIComponent(id)}${query ? `?${query}` : ""}`
  );
  return data.message;
}

export async function fetchThreadDetailApi(
  threadId: string,
  allowRemote = false,
  theme?: string
): Promise<ClientThreadDetail> {
  const qs = new URLSearchParams();
  if (allowRemote) qs.set("allowRemote", "1");
  if (theme) qs.set("theme", theme);
  const query = qs.toString();
  return apiRequest(`/api/threads/${encodeURIComponent(threadId)}${query ? `?${query}` : ""}`);
}

export async function fetchStorageStatsApi(): Promise<ClientStorageStats> {
  return apiRequest("/api/storage");
}

export async function purgeStorageCacheApi(
  scope: "non_inline" | "all" = "non_inline",
  accountId?: string
): Promise<ClientPurgeCacheResult> {
  return apiRequest("/api/storage/purge-cache", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ scope, ...(accountId ? { accountId } : {}) }),
  });
}

export async function fetchSyncSettingsApi(): Promise<ClientSyncSettingsStatus> {
  return apiRequest("/api/settings/sync");
}

export async function updateSyncSettingsApi(
  syncIntervalMinutes: 0 | 1 | 3 | 5 | 10
): Promise<ClientSyncSettingsStatus> {
  return apiRequest("/api/settings/sync", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ syncIntervalMinutes }),
  });
}

export async function patchMessageApi(
  id: string,
  body: { isRead?: boolean; isStarred?: boolean; archive?: boolean; moveToTrash?: boolean }
): Promise<void> {
  await apiRequest(`/api/messages/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function deleteMessageApi(id: string): Promise<void> {
  await apiRequest(`/api/messages/${id}`, { method: "DELETE" });
}

export interface BatchMessagesErrorItem {
  accountId?: string;
  remoteFolder?: string;
  messageIds: string[];
  error: string;
}

export interface BatchMessagesResult {
  ok: boolean;
  processed: number;
  updated: number;
  failed: number;
  errors: BatchMessagesErrorItem[];
}

export type BatchMessagesAction =
  | "markRead"
  | "markUnread"
  | "archive"
  | "moveToTrash"
  | "moveToJunk"
  | "star"
  | "unstar"
  | "markNotJunk"
  | "moveToInbox";

const BATCH_API_CHUNK_SIZE = 100;

export async function batchMessagesApi(
  messageIds: string[],
  action: BatchMessagesAction
): Promise<BatchMessagesResult> {
  const uniqueIds = Array.from(new Set(messageIds.map((id) => id.trim()).filter(Boolean)));
  if (uniqueIds.length === 0) {
    return { ok: true, processed: 0, updated: 0, failed: 0, errors: [] };
  }

  let updated = 0;
  let failed = 0;
  let ok = true;
  const errors: BatchMessagesErrorItem[] = [];

  for (let i = 0; i < uniqueIds.length; i += BATCH_API_CHUNK_SIZE) {
    const chunk = uniqueIds.slice(i, i + BATCH_API_CHUNK_SIZE);
    const res = await apiRequest<Partial<BatchMessagesResult>>("/api/messages/batch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messageIds: chunk, action }),
    });
    const chunkUpdated = typeof res.updated === "number" ? res.updated : res.processed ?? 0;
    const chunkFailed = typeof res.failed === "number" ? res.failed : 0;
    updated += chunkUpdated;
    failed += chunkFailed;
    if (res.ok === false || chunkFailed > 0) {
      ok = false;
    }
    if (Array.isArray(res.errors)) {
      errors.push(...res.errors);
    }
  }

  return {
    ok: ok && failed === 0,
    processed: updated,
    updated,
    failed,
    errors,
  };
}

export async function saveDraftApi(payload: {
  draftId?: string;
  accountId: string;
  to: string[];
  cc?: string[];
  subject: string;
  textBody: string;
  inReplyTo?: string;
  references?: string;
}): Promise<{ id: string; updatedAt: number }> {
  return apiRequest("/api/drafts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function sendMessageFormApi(formData: FormData): Promise<{ messageId: string }> {
  return apiRequest("/api/messages/send", {
    method: "POST",
    body: formData,
  });
}

export async function sendMessageJsonApi(payload: {
  accountId: string;
  draftId?: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  textBody: string;
  inReplyTo?: string;
  references?: string;
  forwardAttachments?: Array<{ messageId: string; attachmentId: string }>;
}): Promise<{ messageId: string }> {
  return apiRequest("/api/messages/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function searchContactsApi(
  query: string,
  limit = 15
): Promise<ContactRecord[]> {
  const qs = new URLSearchParams();
  if (query.trim()) qs.set("q", query.trim().slice(0, 200));
  qs.set("limit", String(limit));
  const data = await apiRequest<{ contacts: ContactRecord[] }>(`/api/contacts?${qs.toString()}`);
  return data.contacts;
}

export async function fetchScheduledSendsApi(status?: string): Promise<ScheduledSendRecord[]> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : "";
  const data = await apiRequest<{ scheduledSends: ScheduledSendRecord[] }>(
    `/api/scheduled-sends${qs}`
  );
  return data.scheduledSends;
}

export async function createScheduledSendFormApi(
  formData: FormData
): Promise<ScheduledSendRecord> {
  const data = await apiRequest<{ scheduledSend: ScheduledSendRecord }>("/api/scheduled-sends", {
    method: "POST",
    body: formData,
  });
  return data.scheduledSend;
}

export async function cancelScheduledSendApi(id: string): Promise<void> {
  await apiRequest(`/api/scheduled-sends?id=${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function processDueScheduledSendsApi(): Promise<{
  processed: number;
  sent: number;
  failed: number;
}> {
  return apiRequest("/api/scheduled-sends/process", { method: "POST" });
}

export async function snoozeMessageApi(id: string, snoozedUntil: number | null): Promise<void> {
  await apiRequest(`/api/messages/${encodeURIComponent(id)}/snooze`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ snoozedUntil }),
  });
}

export async function moveMessageFolderApi(
  id: string,
  customFolder: string | null
): Promise<{ ok: boolean; customFolder: string | null }> {
  return apiRequest(`/api/messages/${encodeURIComponent(id)}/move`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ customFolder }),
  });
}

export async function fetchCustomFoldersApi(): Promise<CustomFolderSummary[]> {
  const data = await apiRequest<{ folders: CustomFolderSummary[] }>("/api/folders/custom");
  return data.folders;
}

export async function createCustomFolderApi(name: string): Promise<CustomFolderSummary[]> {
  const data = await apiRequest<{ folders: CustomFolderSummary[] }>("/api/folders/custom", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  return data.folders;
}

export async function deleteCustomFolderApi(name: string): Promise<CustomFolderSummary[]> {
  const data = await apiRequest<{ folders: CustomFolderSummary[] }>(
    `/api/folders/custom?name=${encodeURIComponent(name)}`,
    { method: "DELETE" }
  );
  return data.folders;
}

export async function fetchRulesApi(): Promise<MailRuleRecord[]> {
  const data = await apiRequest<{ rules: MailRuleRecord[] }>("/api/rules");
  return data.rules;
}

export async function createRuleApi(payload: {
  name: string;
  enabled?: boolean;
  priority?: number;
  accountId?: string | null;
  matchMode?: "all" | "any";
  conditions: MailRuleCondition[];
  actions: MailRuleAction[];
}): Promise<MailRuleRecord> {
  const data = await apiRequest<{ rule: MailRuleRecord }>("/api/rules", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return data.rule;
}

export async function updateRuleApi(payload: {
  id: string;
  name?: string;
  enabled?: boolean;
  priority?: number;
  accountId?: string | null;
  matchMode?: "all" | "any";
  conditions?: MailRuleCondition[];
  actions?: MailRuleAction[];
}): Promise<MailRuleRecord> {
  const data = await apiRequest<{ rule: MailRuleRecord }>("/api/rules", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return data.rule;
}

export async function deleteRuleApi(id: string): Promise<void> {
  await apiRequest(`/api/rules?id=${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function applyRulesApi(payload?: {
  ruleId?: string;
  accountId?: string;
}): Promise<{ evaluated: number; matched: number; updated: number }> {
  return apiRequest("/api/rules/apply", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload ?? {}),
  });
}

export async function exportBackupApi(): Promise<{ blob: Blob; filename: string }> {
  const runRequest = async (refreshToken: boolean) => {
    const token = await ensureCsrfToken(refreshToken);
    return fetch("/api/backup/export", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "X-Maildock-CSRF": token,
      },
    });
  };

  let res = await runRequest(false);
  if (res.status === 403) {
    res = await runRequest(true);
  }
  if (!res.ok) {
    const errData = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ApiRequestError(errData.error || `备份导出失败 (${res.status})`, res.status);
  }

  const disposition = res.headers.get("content-disposition") ?? "";
  const match = disposition.match(/filename="([^"]+)"/i);
  const filename = match?.[1] || `maildock-backup-${new Date().toISOString().slice(0, 10)}.json`;
  const blob = await res.blob();
  return { blob, filename };
}

export type ClientBillingCycle = "monthly" | "yearly" | "quarterly" | "weekly" | "one_time" | null;

export interface ClientBillMetadata {
  isBill: boolean;
  category: BillCategory;
  vendor: string | null;
  merchant: string | null;
  amount: number | null;
  currency: string | null;
  formattedAmount: string | null;
  invoiceNumber: string | null;
  dueDateMs: number | null;
  billingDateMs: number | null;
  billingDate: string | null;
  orderId: string | null;
  isSubscription: boolean;
  billingCycle: ClientBillingCycle;
  confidence: number;
  extractedAt: number;
}

export interface ClientBillResponse {
  messageId: string;
  bill: ClientBillMetadata;
  financeTrackerConfigured: boolean;
  exports: {
    json: Record<string, unknown>;
    csv: string;
  };
}

export async function fetchMessageBillApi(messageId: string): Promise<ClientBillResponse> {
  return apiRequest(`/api/messages/${encodeURIComponent(messageId)}/bill`);
}

export async function pushBillToFinanceTrackerApi(payload: {
  messageId: string;
  confirm: true;
}): Promise<{ ok: boolean; pushed: boolean; messageId: string }> {
  return apiRequest("/api/integrations/finance-tracker/push", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export interface ParsedOAuthCallbackSearch {
  hasParams: boolean;
  status: string | null;
  error: string | null;
  provider: "gmail" | "outlook" | null;
}

/**
 * Extracts OAuth2 callback status parameters from URL search query without logging or storing secrets.
 */
export function parseOAuthCallbackSearch(search: string): ParsedOAuthCallbackSearch {
  const params = new URLSearchParams(search);
  const status = params.get("oauth")?.trim() || null;
  const rawError = params.get("oauthError")?.trim() || null;
  const rawProvider = params.get("provider")?.trim().toLowerCase() || null;
  const provider = rawProvider === "gmail" || rawProvider === "outlook" ? rawProvider : null;
  const error = rawError ? rawError.slice(0, 200) : null;
  return {
    hasParams: Boolean(status || error),
    status,
    error,
    provider,
  };
}
