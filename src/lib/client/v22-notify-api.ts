"use client";

import { ApiRequestError, apiRequest } from "@/lib/client/api";
import type {
  NotificationChannelFilters,
  NotificationChannelPublicDto,
  NotificationProvider,
  RealtimeEventPayload,
} from "@/lib/v22-types";

export interface NotificationChannelFiltersInput extends NotificationChannelFilters {
  cooldownSeconds?: number;
}

export interface CreateNotificationChannelPayload {
  name: string;
  provider: NotificationProvider;
  enabled?: boolean;
  config: Record<string, unknown>;
  filters?: NotificationChannelFiltersInput;
}

export interface UpdateNotificationChannelPayload {
  name?: string;
  provider?: NotificationProvider;
  enabled?: boolean;
  config?: Record<string, unknown>;
  filters?: NotificationChannelFiltersInput;
}

export interface RealtimeNotificationPreferences {
  browserNotificationsEnabled: boolean;
  sseEnabled: boolean;
  imapIdleEnabled: boolean;
}

export const DEFAULT_REALTIME_NOTIFICATION_PREFERENCES: RealtimeNotificationPreferences = {
  browserNotificationsEnabled: false,
  sseEnabled: true,
  imapIdleEnabled: false,
};

const LOCAL_PREFS_STORAGE_KEY = "maildock_v22_notify_prefs";
export const NOTIFY_PREFS_CHANGE_EVENT = "maildock-notify-prefs-change";

function readLocalNotifyPrefs(): RealtimeNotificationPreferences {
  if (typeof window === "undefined") {
    return { ...DEFAULT_REALTIME_NOTIFICATION_PREFERENCES };
  }
  try {
    const raw = window.localStorage.getItem(LOCAL_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_REALTIME_NOTIFICATION_PREFERENCES };
    const parsed = JSON.parse(raw) as Partial<RealtimeNotificationPreferences>;
    return {
      browserNotificationsEnabled: Boolean(parsed.browserNotificationsEnabled),
      sseEnabled:
        typeof parsed.sseEnabled === "boolean"
          ? parsed.sseEnabled
          : DEFAULT_REALTIME_NOTIFICATION_PREFERENCES.sseEnabled,
      imapIdleEnabled: Boolean(parsed.imapIdleEnabled),
    };
  } catch {
    return { ...DEFAULT_REALTIME_NOTIFICATION_PREFERENCES };
  }
}

function writeLocalNotifyPrefs(prefs: RealtimeNotificationPreferences): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LOCAL_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore localStorage quota/privacy errors
  }
  window.dispatchEvent(new CustomEvent(NOTIFY_PREFS_CHANGE_EVENT, { detail: prefs }));
}

function normalizeServerPrefsResponse(
  raw: unknown,
  fallback: RealtimeNotificationPreferences
): RealtimeNotificationPreferences {
  if (!raw || typeof raw !== "object") return fallback;
  const root = raw as Record<string, unknown>;
  const source =
    root.preferences && typeof root.preferences === "object"
      ? (root.preferences as Record<string, unknown>)
      : root;

  const browserEnabled =
    typeof source.browserNotificationsEnabled === "boolean"
      ? source.browserNotificationsEnabled
      : typeof source.browser_notifications_enabled === "boolean"
        ? source.browser_notifications_enabled
        : fallback.browserNotificationsEnabled;

  const sseEnabled =
    typeof source.sseEnabled === "boolean"
      ? source.sseEnabled
      : typeof source.realtimeEnabled === "boolean"
        ? source.realtimeEnabled
        : typeof source.sse_enabled === "boolean"
          ? source.sse_enabled
          : fallback.sseEnabled;

  const imapIdleEnabled =
    typeof source.imapIdleEnabled === "boolean"
      ? source.imapIdleEnabled
      : typeof source.imap_idle_enabled === "boolean"
        ? source.imap_idle_enabled
        : fallback.imapIdleEnabled;

  return {
    browserNotificationsEnabled: browserEnabled,
    sseEnabled,
    imapIdleEnabled,
  };
}

export async function fetchNotificationChannelsApi(): Promise<NotificationChannelPublicDto[]> {
  const data = await apiRequest<{ channels: NotificationChannelPublicDto[] }>(
    "/api/notifications/channels"
  );
  return Array.isArray(data.channels) ? data.channels : [];
}

export async function createNotificationChannelApi(
  payload: CreateNotificationChannelPayload
): Promise<NotificationChannelPublicDto> {
  const data = await apiRequest<{ channel: NotificationChannelPublicDto }>(
    "/api/notifications/channels",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  return data.channel;
}

export async function updateNotificationChannelApi(
  id: string,
  payload: UpdateNotificationChannelPayload
): Promise<NotificationChannelPublicDto> {
  const data = await apiRequest<{ channel: NotificationChannelPublicDto }>(
    `/api/notifications/channels/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  return data.channel;
}

export async function deleteNotificationChannelApi(id: string): Promise<void> {
  await apiRequest(`/api/notifications/channels/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function testNotificationChannelApi(id: string): Promise<{
  ok: boolean;
  channel?: NotificationChannelPublicDto | null;
  error?: string;
}> {
  return apiRequest(`/api/notifications/channels/${encodeURIComponent(id)}/test`, {
    method: "POST",
  });
}

/**
 * Loads realtime & notification toggle preferences from `/api/settings/preferences`
 * with a clean localStorage fallback if the endpoint is unavailable.
 */
export async function fetchRealtimeNotificationPreferencesApi(): Promise<RealtimeNotificationPreferences> {
  const localFallback = readLocalNotifyPrefs();
  try {
    const raw = await apiRequest<Record<string, unknown>>("/api/settings/preferences");
    const merged = normalizeServerPrefsResponse(raw, localFallback);
    writeLocalNotifyPrefs(merged);
    return merged;
  } catch (err) {
    if (err instanceof ApiRequestError && (err.status === 404 || err.status === 405)) {
      return localFallback;
    }
    return localFallback;
  }
}

/**
 * Persists realtime & notification toggle preferences to `/api/settings/preferences`
 * first; only writes to localStorage and broadcasts NOTIFY_PREFS_CHANGE_EVENT after
 * the server accepts the change (or when endpoint is 404/405). On Demo 403 or network
 * errors, rethrows without mutating localStorage or broadcasting split state.
 */
export async function updateRealtimeNotificationPreferencesApi(
  patch: Partial<RealtimeNotificationPreferences>
): Promise<RealtimeNotificationPreferences> {
  const current = readLocalNotifyPrefs();
  const next: RealtimeNotificationPreferences = {
    ...current,
    ...patch,
  };

  try {
    const raw = await apiRequest<Record<string, unknown>>("/api/settings/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        browserNotificationsEnabled: next.browserNotificationsEnabled,
        sseEnabled: next.sseEnabled,
        imapIdleEnabled: next.imapIdleEnabled,
      }),
    });
    const merged = normalizeServerPrefsResponse(raw, next);
    writeLocalNotifyPrefs(merged);
    return merged;
  } catch (err) {
    if (err instanceof ApiRequestError && (err.status === 404 || err.status === 405)) {
      writeLocalNotifyPrefs(next);
      return next;
    }
    throw err;
  }
}

export interface RealtimeEventSubscriptionHandlers {
  onEvent: (event: RealtimeEventPayload) => void;
  onError?: (err: Event) => void;
  onOpen?: () => void;
}

/**
 * Connects to `GET /api/events` SSE stream in the browser.
 * Returns an idempotent close function for cleanup on unmount.
 */
export function subscribeMaildockRealtimeEvents(
  handlers: RealtimeEventSubscriptionHandlers
): () => void {
  if (typeof window === "undefined" || typeof EventSource === "undefined") {
    return () => undefined;
  }

  const es = new EventSource("/api/events", { withCredentials: true });
  const handleTypedEvent = (evt: MessageEvent) => {
    try {
      const parsed = JSON.parse(String(evt.data)) as RealtimeEventPayload;
      if (parsed && typeof parsed.type === "string" && typeof parsed.ts === "number") {
        handlers.onEvent(parsed);
      }
    } catch {
      // Ignore malformed frames
    }
  };

  es.addEventListener("sync", handleTypedEvent as EventListener);
  es.addEventListener("send", handleTypedEvent as EventListener);
  es.addEventListener("unread", handleTypedEvent as EventListener);
  es.addEventListener("notification", handleTypedEvent as EventListener);

  if (handlers.onOpen) {
    es.onopen = () => handlers.onOpen?.();
  }
  if (handlers.onError) {
    es.onerror = (e) => handlers.onError?.(e);
  }

  let closed = false;
  return () => {
    if (closed) return;
    closed = true;
    es.removeEventListener("sync", handleTypedEvent as EventListener);
    es.removeEventListener("send", handleTypedEvent as EventListener);
    es.removeEventListener("unread", handleTypedEvent as EventListener);
    es.removeEventListener("notification", handleTypedEvent as EventListener);
    es.close();
  };
}
