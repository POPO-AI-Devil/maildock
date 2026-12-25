export const DEFAULT_STORAGE_QUOTA_GB = 20;
export const BYTES_PER_GB = 1024 * 1024 * 1024;
export const DEFAULT_STORAGE_QUOTA_BYTES = DEFAULT_STORAGE_QUOTA_GB * BYTES_PER_GB;

/**
 * Parses a storage quota value in GB, falling back to DEFAULT_STORAGE_QUOTA_GB (20)
 * when omitted, blank, non-numeric, non-positive, non-finite, or overflowing safe integer bytes.
 */
export function parseStorageQuotaGb(rawValue?: string | null): number {
  if (rawValue === undefined || rawValue === null) {
    return DEFAULT_STORAGE_QUOTA_GB;
  }
  const trimmed = rawValue.trim();
  if (!trimmed) {
    return DEFAULT_STORAGE_QUOTA_GB;
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_STORAGE_QUOTA_GB;
  }
  if (parsed * BYTES_PER_GB > Number.MAX_SAFE_INTEGER) {
    return DEFAULT_STORAGE_QUOTA_GB;
  }
  return parsed;
}

/**
 * Resolves the active storage quota (in GB) from `process.env.MAILDOCK_STORAGE_QUOTA_GB`.
 */
export function getStorageQuotaGb(): number {
  const raw =
    typeof process !== "undefined" ? process.env.MAILDOCK_STORAGE_QUOTA_GB : undefined;
  return parseStorageQuotaGb(raw);
}

/**
 * Resolves the active storage quota in bytes.
 */
export function getStorageQuotaBytes(): number {
  return Math.floor(getStorageQuotaGb() * BYTES_PER_GB);
}

export type AccountAuthType = "password" | "oauth2";
export type OAuthProviderId = "gmail" | "outlook";

export interface AccountStorageBreakdown {
  accountId: string;
  email: string;
  displayName: string;
  provider: string;
  messageCount: number;
  attachmentCount: number;
  attachmentBytes: number;
  estimatedMessageBytes: number;
  totalBytes: number;
}

export interface StorageStats {
  quotaGb: number;
  quotaBytes: number;
  usedBytes: number;
  dbBytes: number;
  attachmentsBytes: number;
  usageRatio: number;
  isOverQuota: boolean;
  totalMessages: number;
  totalAttachments: number;
  accounts: AccountStorageBreakdown[];
  computedAt: number;
}

export interface ThreadParticipant {
  name: string;
  address: string;
}

export interface ThreadSummary {
  threadId: string;
  subject: string;
  messageCount: number;
  unreadCount: number;
  hasAttachments: boolean;
  isStarred: boolean;
  latestDateMs: number;
  earliestDateMs: number;
  participants: ThreadParticipant[];
  messageIds: string[];
  snippet: string;
}

export interface IcsAttendee {
  name: string | null;
  email: string;
  status?: string | null;
}

export interface IcsEventSummary {
  uid: string | null;
  summary: string;
  description: string | null;
  location: string | null;
  organizerName: string | null;
  organizerEmail: string | null;
  attendees: IcsAttendee[];
  startAtMs: number | null;
  endAtMs: number | null;
  startIso: string | null;
  endIso: string | null;
  allDay: boolean;
  method: string | null;
  status: string | null;
}

export type BillCategory =
  | "invoice"
  | "receipt"
  | "statement"
  | "order"
  | "subscription"
  | "utility"
  | "other";

export interface BillMetadata {
  isBill: boolean;
  category: BillCategory;
  vendor: string | null;
  amount: number | null;
  currency: string | null;
  formattedAmount: string | null;
  invoiceNumber: string | null;
  dueDateMs: number | null;
  billingDateMs: number | null;
  orderId: string | null;
  confidence: number;
  extractedAt: number;
}

export interface ContactRecord {
  id: string;
  email: string;
  displayName: string;
  accountId: string | null;
  hitCount: number;
  lastUsedAt: number;
  createdAt: number;
}

export type MailRuleConditionField =
  | "from"
  | "to"
  | "cc"
  | "subject"
  | "body"
  | "has_attachments"
  | "account";

export type MailRuleConditionOperator =
  | "contains"
  | "not_contains"
  | "equals"
  | "not_equals"
  | "starts_with"
  | "ends_with"
  | "matches_regex"
  | "is_true"
  | "is_false";

export interface MailRuleCondition {
  field: MailRuleConditionField;
  operator: MailRuleConditionOperator;
  value: string;
  caseSensitive?: boolean;
}

export type MailRuleActionType =
  | "mark_read"
  | "star"
  | "archive"
  | "move_folder"
  | "move_custom_folder"
  | "delete"
  | "mark_junk"
  | "snooze";

export interface MailRuleAction {
  type: MailRuleActionType;
  value?: string;
}

export interface MailRuleRecord {
  id: string;
  name: string;
  enabled: boolean;
  priority: number;
  accountId: string | null;
  matchMode?: "all" | "any";
  conditions: MailRuleCondition[];
  actions: MailRuleAction[];
  createdAt: number;
  updatedAt: number;
}

export type ScheduledSendStatus = "pending" | "sending" | "sent" | "failed" | "canceled";

export interface ScheduledSendAttachmentPayload {
  filename: string;
  mimeType: string;
  contentBase64?: string;
  storageKey?: string;
  size?: number;
}

export interface ScheduledSendPayload {
  accountId: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  textBody: string;
  htmlBody?: string;
  inReplyTo?: string;
  references?: string;
  draftMessageId?: string;
  attachments?: ScheduledSendAttachmentPayload[];
}

export interface ScheduledSendRecord {
  id: string;
  accountId: string;
  payload: ScheduledSendPayload;
  sendAt: number;
  status: ScheduledSendStatus;
  errorMessage: string | null;
  retryCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface SessionDeviceInfo {
  id: string;
  username: string;
  ip: string | null;
  userAgent: string | null;
  deviceLabel?: string;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
  isCurrent: boolean;
  revokedAt: number | null;
}

export type AuthAuditEventType =
  | "login_success"
  | "login_failure"
  | "login_rate_limited"
  | "logout"
  | "session_revoked"
  | "sessions_revoked_all"
  | "oauth_connected"
  | "oauth_disconnected"
  | (string & {});

export interface AuthAuditEntry {
  id: string;
  eventType: AuthAuditEventType;
  username: string | null;
  ip: string | null;
  userAgent: string | null;
  detail: string | null;
  createdAt: number;
}

export interface SecurityCenterStatus {
  mode: "local" | "online";
  authUsername: string | null;
  publicOrigin: string | null;
  trustProxy: boolean;
  activeSessionsCount: number;
  sessions: SessionDeviceInfo[];
  recentAuditLogs: AuthAuditEntry[];
  oauthAccountsCount?: number;
  lastLoginAt: number | null;
  failedLoginCount24h: number;
}
