/**
 * Shared v2.2.0 foundation contracts, constants, and pure validation helpers.
 * Consumed across W1-W4 feature tracks without UI coupling.
 */

export const GLASS_STYLES = ["solid", "liquid", "mica", "crystal"] as const;
export type GlassStyle = (typeof GLASS_STYLES)[number];
export const DEFAULT_GLASS_STYLE: GlassStyle = "liquid";

const GLASS_STYLE_SET: ReadonlySet<string> = new Set(GLASS_STYLES);

/**
 * Strictly validates a glass style value against GLASS_STYLES.
 * Falls back to DEFAULT_GLASS_STYLE ("liquid") for any invalid or non-string input.
 */
export function parseGlassStyle(raw: unknown): GlassStyle {
  if (typeof raw !== "string") {
    return DEFAULT_GLASS_STYLE;
  }
  const normalized = raw.trim().toLowerCase();
  if (GLASS_STYLE_SET.has(normalized)) {
    return normalized as GlassStyle;
  }
  return DEFAULT_GLASS_STYLE;
}

export const AMBIENT_BACKDROPS = ["aurora", "sky", "prism", "nebula"] as const;
export type AmbientBackdropId = (typeof AMBIENT_BACKDROPS)[number];
export const DEFAULT_AMBIENT_BACKDROP: AmbientBackdropId = "aurora";

const AMBIENT_BACKDROP_SET: ReadonlySet<string> = new Set(AMBIENT_BACKDROPS);

/**
 * Strictly validates an ambient backdrop preset against AMBIENT_BACKDROPS.
 * Uses a Set allowlist (prototype-chain safe) and falls back to DEFAULT_AMBIENT_BACKDROP ("aurora").
 */
export function parseAmbientBackdrop(raw: unknown): AmbientBackdropId {
  if (typeof raw !== "string") {
    return DEFAULT_AMBIENT_BACKDROP;
  }
  const normalized = raw.trim().toLowerCase();
  if (AMBIENT_BACKDROP_SET.has(normalized)) {
    return normalized as AmbientBackdropId;
  }
  return DEFAULT_AMBIENT_BACKDROP;
}

export const UNDO_SEND_OPTIONS = [0, 30, 60, 120] as const;
export type UndoSendSeconds = (typeof UNDO_SEND_OPTIONS)[number];
export const DEFAULT_UNDO_SEND_SECONDS: UndoSendSeconds = 30;

const UNDO_SEND_STRING_RE = /^(0|30|60|120)$/;

/**
 * Strictly validates an undo-send grace window (in seconds) against UNDO_SEND_OPTIONS
 * (0, 30, 60, 120). Rejects non-whitelisted numbers, floats, blank strings, booleans,
 * objects, and malformed strings, falling back to DEFAULT_UNDO_SEND_SECONDS (30).
 */
export function parseUndoSendSeconds(raw: unknown): UndoSendSeconds {
  if (typeof raw === "number") {
    if (Number.isSafeInteger(raw)) {
      if (raw === 0) return 0;
      if (raw === 30) return 30;
      if (raw === 60) return 60;
      if (raw === 120) return 120;
    }
    return DEFAULT_UNDO_SEND_SECONDS;
  }

  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (UNDO_SEND_STRING_RE.test(trimmed)) {
      return Number(trimmed) as UndoSendSeconds;
    }
    return DEFAULT_UNDO_SEND_SECONDS;
  }

  return DEFAULT_UNDO_SEND_SECONDS;
}

export const NOTIFICATION_PROVIDERS = [
  "bark",
  "telegram",
  "ntfy",
  "feishu",
  "wecom",
  "webhook",
] as const;
export type NotificationProvider = (typeof NOTIFICATION_PROVIDERS)[number];

const NOTIFICATION_PROVIDER_SET: ReadonlySet<string> = new Set(NOTIFICATION_PROVIDERS);

export function isNotificationProvider(raw: unknown): raw is NotificationProvider {
  return typeof raw === "string" && NOTIFICATION_PROVIDER_SET.has(raw);
}

export interface NotificationChannelFilters {
  accountIds?: string[];
  folderRoles?: string[];
  senderAllowlist?: string[];
  senderBlocklist?: string[];
  subjectKeywords?: string[];
  onlyStarred?: boolean;
  onlyUnread?: boolean;
  quietHours?: {
    enabled: boolean;
    start: string;
    end: string;
  };
}

/**
 * Public-safe DTO for a notification channel.
 * Security invariant: NEVER includes `encryptedConfig` or any plaintext secret,
 * bot token, webhook URL, signing key, or authorization credential.
 */
export interface NotificationChannelPublicDto {
  id: string;
  name: string;
  provider: NotificationProvider;
  enabled: boolean;
  hasConfig: boolean;
  endpointSummary?: string | null;
  filters: NotificationChannelFilters;
  lastStatus: string | null;
  lastError: string | null;
  lastNotifiedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export const SCHEDULED_SEND_KINDS = ["scheduled", "undo_grace"] as const;
export type ScheduledSendKind = (typeof SCHEDULED_SEND_KINDS)[number];

export function parseScheduledSendKind(raw: unknown): ScheduledSendKind {
  return raw === "undo_grace" ? "undo_grace" : "scheduled";
}

export interface InlineAttachmentMeta {
  cid: string;
  filename: string;
  mimeType: string;
  size: number;
  storageKey?: string;
}

export type RealtimeEventType = "sync" | "send" | "unread" | "notification";

/**
 * Lightweight, strictly PII-free realtime event payload for SSE/event streams.
 * Must NEVER include email subjects, snippets, bodies, addresses, or credentials.
 */
export interface RealtimeEventPayload {
  type: RealtimeEventType;
  accountId?: string;
  messageId?: string;
  delta?: number;
  ts: number;
}

export interface RemoteFolderMeta {
  path: string;
  name: string;
  role: string | null;
  delimiter?: string;
}

export interface ParsedSearchQuery {
  text: string;
  from?: string;
  to?: string;
  hasAttachment?: boolean;
  isUnread?: boolean;
  isStarred?: boolean;
  after?: number;
  before?: number;
  inFolder?: string;
}
