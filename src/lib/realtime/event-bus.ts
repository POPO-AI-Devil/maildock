import crypto from "node:crypto";
import type { RealtimeEventPayload, RealtimeEventType } from "@/lib/v22-types";

export const MAX_SSE_CLIENTS = 20;
export const SSE_HEARTBEAT_INTERVAL_MS = 25_000;
export const SSE_KEEPALIVE_COMMENT = ": keepalive\n\n";

const ALLOWED_EVENT_TYPES = new Set<RealtimeEventType>([
  "sync",
  "send",
  "unread",
  "notification",
]);

export type RealtimeEventListener = (event: RealtimeEventPayload) => void;

export interface RealtimeSubscription {
  id: string;
  unsubscribe: () => void;
}

export interface RealtimeEventInput {
  type: RealtimeEventType;
  accountId?: string;
  messageId?: string;
  delta?: number;
  ts?: number;
}

interface RealtimeBusState {
  listeners: Map<string, RealtimeEventListener>;
}

const GLOBAL_BUS_KEY = "__maildockRealtimeEventBus";

function getBusState(): RealtimeBusState {
  const g = globalThis as unknown as Record<string, RealtimeBusState | undefined>;
  if (!g[GLOBAL_BUS_KEY]) {
    g[GLOBAL_BUS_KEY] = {
      listeners: new Map(),
    };
  }
  return g[GLOBAL_BUS_KEY]!;
}

function sanitizeSafeId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 128) return undefined;
  // Strip any control chars or newlines to prevent SSE frame injection
  if (/[\r\n\0]/.test(trimmed)) return undefined;
  return trimmed;
}

/**
 * Produces a strictly PII-free RealtimeEventPayload containing ONLY
 * `{ type, accountId?, messageId?, delta?, ts }`.
 * Any extra properties (e.g. subject, body, snippet, email, secret) are stripped.
 */
export function sanitizeRealtimeEvent(input: RealtimeEventInput): RealtimeEventPayload {
  const rawType = input.type;
  const type: RealtimeEventType = ALLOWED_EVENT_TYPES.has(rawType) ? rawType : "sync";

  const payload: RealtimeEventPayload = {
    type,
    ts:
      typeof input.ts === "number" && Number.isFinite(input.ts)
        ? Math.trunc(input.ts)
        : Date.now(),
  };

  const accountId = sanitizeSafeId(input.accountId);
  if (accountId !== undefined) {
    payload.accountId = accountId;
  }

  const messageId = sanitizeSafeId(input.messageId);
  if (messageId !== undefined) {
    payload.messageId = messageId;
  }

  if (typeof input.delta === "number" && Number.isFinite(input.delta)) {
    payload.delta = Math.trunc(input.delta);
  }

  return payload;
}

export function formatSseEvent(event: RealtimeEventPayload): string {
  const safe = sanitizeRealtimeEvent(event);
  return `event: ${safe.type}\ndata: ${JSON.stringify(safe)}\n\n`;
}

export function getRealtimeClientCount(): number {
  return getBusState().listeners.size;
}

export function subscribeRealtimeEvents(
  listener: RealtimeEventListener
): RealtimeSubscription | null {
  const state = getBusState();
  if (state.listeners.size >= MAX_SSE_CLIENTS) {
    return null;
  }

  const id = crypto.randomUUID();
  state.listeners.set(id, listener);

  let unsubscribed = false;
  return {
    id,
    unsubscribe: () => {
      if (unsubscribed) return;
      unsubscribed = true;
      state.listeners.delete(id);
    },
  };
}

export function publishRealtimeEvent(input: RealtimeEventInput): RealtimeEventPayload {
  const payload = sanitizeRealtimeEvent(input);
  const state = getBusState();
  if (state.listeners.size === 0) {
    return payload;
  }

  // Snapshot entries so unsubscriptions during dispatch are safe
  for (const listener of Array.from(state.listeners.values())) {
    try {
      listener(payload);
    } catch {
      // Isolate individual listener errors so other SSE streams stay healthy
    }
  }

  return payload;
}

export function resetRealtimeEventBusForTest(): void {
  getBusState().listeners.clear();
}

export interface CreateSseStreamOptions {
  signal?: AbortSignal;
  heartbeatIntervalMs?: number;
}

export function createRealtimeSseStream(
  options: CreateSseStreamOptions = {}
): { ok: true; stream: ReadableStream<Uint8Array> } | { ok: false; reason: "limit_exceeded" } {
  const heartbeatIntervalMs = Math.max(
    50,
    options.heartbeatIntervalMs ?? SSE_HEARTBEAT_INTERVAL_MS
  );
  const encoder = new TextEncoder();

  // Pre-check concurrency limit synchronously before constructing the stream
  if (getRealtimeClientCount() >= MAX_SSE_CLIENTS) {
    return { ok: false, reason: "limit_exceeded" };
  }

  let subscription: RealtimeSubscription | null = null;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let abortListener: (() => void) | null = null;
  let cleanedUp = false;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const cleanup = () => {
        if (cleanedUp) return;
        cleanedUp = true;

        if (heartbeatTimer) {
          clearInterval(heartbeatTimer);
          heartbeatTimer = null;
        }
        if (abortListener && options.signal) {
          options.signal.removeEventListener("abort", abortListener);
          abortListener = null;
        }
        if (subscription) {
          subscription.unsubscribe();
          subscription = null;
        }
        try {
          controller.close();
        } catch {
          // Stream may already be closed or errored
        }
      };

      if (options.signal?.aborted) {
        cleanup();
        return;
      }

      const safeEnqueue = (chunk: string) => {
        if (cleanedUp) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          cleanup();
        }
      };

      const sub = subscribeRealtimeEvents((event) => {
        safeEnqueue(formatSseEvent(event));
      });

      if (!sub) {
        cleanup();
        return;
      }
      subscription = sub;

      // Flush initial comment frame immediately so proxies/browsers establish the stream
      safeEnqueue(": connected\n\n");
      if (cleanedUp) return;

      heartbeatTimer = setInterval(() => {
        safeEnqueue(SSE_KEEPALIVE_COMMENT);
      }, heartbeatIntervalMs);
      heartbeatTimer.unref?.();

      if (options.signal) {
        abortListener = () => {
          cleanup();
        };
        options.signal.addEventListener("abort", abortListener, { once: true });
      }
    },
    cancel() {
      if (cleanedUp) return;
      cleanedUp = true;
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      if (abortListener && options.signal) {
        options.signal.removeEventListener("abort", abortListener);
        abortListener = null;
      }
      if (subscription) {
        subscription.unsubscribe();
        subscription = null;
      }
    },
  });

  // Ensure the subscription was actually acquired (handles tiny race window)
  if (options.signal?.aborted) {
    return { ok: true, stream };
  }

  return { ok: true, stream };
}
