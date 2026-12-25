export const LOGIN_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_RATE_LIMIT_MAX_FAILURES = 5;
export const LOGIN_RATE_LIMIT_MAX_ENTRIES = 10_000;

interface RateLimitBucket {
  failures: number[];
}

function pruneBucket(
  store: Map<string, RateLimitBucket>,
  key: string,
  nowMs: number,
  windowMs: number
): RateLimitBucket | null {
  const existing = store.get(key);
  if (!existing) return null;

  const cutoff = nowMs - windowMs;
  const fresh = existing.failures.filter((ts) => ts > cutoff);
  if (fresh.length === 0) {
    store.delete(key);
    return null;
  }
  existing.failures = fresh;
  // Refresh insertion order for LRU eviction behavior
  store.delete(key);
  store.set(key, existing);
  return existing;
}

function evictIfAtCapacity(
  store: Map<string, RateLimitBucket>,
  nowMs: number,
  windowMs: number,
  maxEntries: number
): void {
  if (store.size < maxEntries) return;

  const cutoff = nowMs - windowMs;
  for (const [k, bucket] of store.entries()) {
    const fresh = bucket.failures.filter((ts) => ts > cutoff);
    if (fresh.length === 0) {
      store.delete(k);
    } else {
      bucket.failures = fresh;
    }
    if (store.size < maxEntries) return;
  }

  while (store.size >= maxEntries) {
    const oldestKey = store.keys().next().value;
    if (oldestKey === undefined) break;
    store.delete(oldestKey);
  }
}

function recordInStore(
  store: Map<string, RateLimitBucket>,
  key: string | null,
  nowMs: number,
  windowMs: number,
  maxFailures: number,
  maxEntries: number
): void {
  if (!key) return;
  const existing = pruneBucket(store, key, nowMs, windowMs);
  if (existing) {
    existing.failures.push(nowMs);
    if (existing.failures.length > maxFailures) {
      existing.failures = existing.failures.slice(-maxFailures);
    }
    store.delete(key);
    store.set(key, existing);
  } else {
    evictIfAtCapacity(store, nowMs, windowMs, maxEntries);
    store.set(key, { failures: [nowMs] });
  }
}

function normalizeIpKey(clientIp: string): string | null {
  const normalized = clientIp.trim().toLowerCase();
  return normalized ? normalized : null;
}

function normalizeEntityKey(value: string): string | null {
  const normalized = value.trim().toLowerCase().slice(0, 128);
  return normalized ? normalized : null;
}

function createDualBucketLimiter(
  windowMs = LOGIN_RATE_LIMIT_WINDOW_MS,
  maxFailures = LOGIN_RATE_LIMIT_MAX_FAILURES,
  maxEntries = LOGIN_RATE_LIMIT_MAX_ENTRIES
) {
  const primaryBuckets = new Map<string, RateLimitBucket>();
  const secondaryBuckets = new Map<string, RateLimitBucket>();

  return {
    check(
      clientIp: string,
      entityId: string,
      nowMs: number = Date.now()
    ): { allowed: true } | { allowed: false; retryAfterSeconds: number } {
      let maxRetryAfterSeconds = 0;

      const checks: Array<[Map<string, RateLimitBucket>, string | null]> = [
        [primaryBuckets, normalizeIpKey(clientIp)],
        [secondaryBuckets, normalizeEntityKey(entityId)],
      ];

      for (const [store, key] of checks) {
        if (!key) continue;
        const bucket = pruneBucket(store, key, nowMs, windowMs);
        if (bucket && bucket.failures.length >= maxFailures) {
          const oldest = bucket.failures[0]!;
          const retryMs = Math.max(1000, oldest + windowMs - nowMs);
          const retrySec = Math.ceil(retryMs / 1000);
          if (retrySec > maxRetryAfterSeconds) {
            maxRetryAfterSeconds = retrySec;
          }
        }
      }

      if (maxRetryAfterSeconds > 0) {
        return { allowed: false, retryAfterSeconds: maxRetryAfterSeconds };
      }
      return { allowed: true };
    },

    recordFailure(clientIp: string, entityId: string, nowMs: number = Date.now()): void {
      recordInStore(
        primaryBuckets,
        normalizeIpKey(clientIp),
        nowMs,
        windowMs,
        maxFailures,
        maxEntries
      );
      recordInStore(
        secondaryBuckets,
        normalizeEntityKey(entityId),
        nowMs,
        windowMs,
        maxFailures,
        maxEntries
      );
    },

    clear(clientIp: string, entityId: string): void {
      const ipKey = normalizeIpKey(clientIp);
      if (ipKey) primaryBuckets.delete(ipKey);
      const entityKey = normalizeEntityKey(entityId);
      if (entityKey) secondaryBuckets.delete(entityKey);
    },

    reset(): void {
      primaryBuckets.clear();
      secondaryBuckets.clear();
    },

    sizes(): { ip: number; user: number } {
      return { ip: primaryBuckets.size, user: secondaryBuckets.size };
    },
  };
}

const loginLimiter = createDualBucketLimiter();
const sensitiveAuthLimiter = createDualBucketLimiter();

export function checkLoginRateLimit(
  clientIp: string,
  username: string,
  nowMs: number = Date.now()
): { allowed: true } | { allowed: false; retryAfterSeconds: number } {
  return loginLimiter.check(clientIp, username, nowMs);
}

export function recordFailedLoginAttempt(
  clientIp: string,
  username: string,
  nowMs: number = Date.now()
): void {
  loginLimiter.recordFailure(clientIp, username, nowMs);
}

export function clearLoginRateLimit(clientIp: string, username: string): void {
  loginLimiter.clear(clientIp, username);
}

export function resetLoginRateLimiter(): void {
  loginLimiter.reset();
  sensitiveAuthLimiter.reset();
}

export function getLoginRateLimiterSizes(): { ip: number; user: number } {
  return loginLimiter.sizes();
}

export function checkSensitiveAuthRateLimit(
  clientIp: string,
  sessionId: string,
  nowMs: number = Date.now()
): { allowed: true } | { allowed: false; retryAfterSeconds: number } {
  return sensitiveAuthLimiter.check(clientIp, sessionId, nowMs);
}

export function recordFailedSensitiveAuthAttempt(
  clientIp: string,
  sessionId: string,
  nowMs: number = Date.now()
): void {
  sensitiveAuthLimiter.recordFailure(clientIp, sessionId, nowMs);
}

export function clearSensitiveAuthRateLimit(clientIp: string, sessionId: string): void {
  sensitiveAuthLimiter.clear(clientIp, sessionId);
}

export function resetSensitiveAuthRateLimiter(): void {
  sensitiveAuthLimiter.reset();
}
