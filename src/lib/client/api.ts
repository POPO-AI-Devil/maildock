"use client";

import type { AccountBadgeColorKey, MailProviderId, MailProviderPreset, SecurityMode } from "@/lib/presets";
import type {
  ContactRecord,
  MailRuleAction,
  MailRuleCondition,
  MailRuleRecord,
  ScheduledSendRecord,
} from "@/lib/v2-types";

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
  signatureText: string;
  signatureHtml: string;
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
  isInline: boolean;
  isBlocked: boolean;
  blockReason: string | null;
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
  attachments: ClientAttachment[];
}

export interface FolderCounts {
  inboxUnread: number;
  starred: number;
  drafts: number;
  sent: number;
  archive: number;
  trash: number;
  snoozed: number;
}

export interface CustomFolderSummary {
  name: string;
  count: number;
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

export async function loginApi(
  username: string,
  password: string
): Promise<{ ok: boolean; user: { username: string } }> {
  return apiRequest("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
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

export async function syncAccountApi(id: string): Promise<void> {
  await apiRequest(`/api/accounts/${id}/sync`, { method: "POST" });
}

export async function syncAllApi(): Promise<{
  results: Array<{ accountId: string; email: string; ok: boolean; error?: string }>;
}> {
  return apiRequest("/api/sync", { method: "POST" });
}

export async function fetchMessagesApi(params: {
  q?: string;
  accountId?: string;
  folder?: string;
  customFolder?: string;
  unreadOnly?: boolean;
  hasAttachments?: boolean;
}): Promise<{
  total: number;
  unreadInboxCount: number;
  folderCounts: FolderCounts;
  customFolders: CustomFolderSummary[];
  messages: ClientMessageSummary[];
}> {
  const qs = new URLSearchParams();
  if (params.q?.trim()) qs.set("q", params.q.trim());
  if (params.accountId) qs.set("accountId", params.accountId);
  if (params.folder) qs.set("folder", params.folder);
  if (params.customFolder) qs.set("customFolder", params.customFolder);
  if (params.unreadOnly) qs.set("unread", "1");
  if (params.hasAttachments) qs.set("attachments", "1");
  return apiRequest(`/api/messages?${qs.toString()}`);
}

export async function fetchMessageDetailApi(
  id: string,
  allowRemote = false
): Promise<ClientMessageDetail> {
  const qs = allowRemote ? "?allowRemote=1" : "";
  const data = await apiRequest<{ message: ClientMessageDetail }>(`/api/messages/${id}${qs}`);
  return data.message;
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

export async function batchMessagesApi(
  messageIds: string[],
  action: "markRead" | "markUnread" | "archive" | "moveToTrash" | "star" | "unstar"
): Promise<void> {
  await apiRequest("/api/messages/batch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messageIds, action }),
  });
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
