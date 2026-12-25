export const LOGIN_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_RATE_LIMIT_MAX_FAILURES = 5;
export const LOGIN_RATE_LIMIT_MAX_ENTRIES = 10_000;

interface RateLimitBucket {
  failures: number[];
}

const ipBuckets = new Map<string, RateLimitBucket>();
const userBuckets = new Map<string, RateLimitBucket>();

function pruneBucket(
  store: Map<string, RateLimitBucket>,
  key: string,
  nowMs: number
): RateLimitBucket | null {
  const existing = store.get(key);
  if (!existing) return null;

  const cutoff = nowMs - LOGIN_RATE_LIMIT_WINDOW_MS;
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

function evictIfAtCapacity(store: Map<string, RateLimitBucket>, nowMs: number): void {
  if (store.size < LOGIN_RATE_LIMIT_MAX_ENTRIES) return;

  const cutoff = nowMs - LOGIN_RATE_LIMIT_WINDOW_MS;
  for (const [k, bucket] of store.entries()) {
    const fresh = bucket.failures.filter((ts) => ts > cutoff);
    if (fresh.length === 0) {
      store.delete(k);
    } else {
      bucket.failures = fresh;
    }
    if (store.size < LOGIN_RATE_LIMIT_MAX_ENTRIES) return;
  }

  while (store.size >= LOGIN_RATE_LIMIT_MAX_ENTRIES) {
    const oldestKey = store.keys().next().value;
    if (oldestKey === undefined) break;
    store.delete(oldestKey);
  }
}

function normalizeIpKey(clientIp: string): string | null {
  const normalized = clientIp.trim().toLowerCase();
  return normalized ? normalized : null;
}

function normalizeUserKey(username: string): string | null {
  const normalized = username.trim().toLowerCase().slice(0, 128);
  return normalized ? normalized : null;
}

function recordInStore(
  store: Map<string, RateLimitBucket>,
  key: string | null,
  nowMs: number
): void {
  if (!key) return;
  const existing = pruneBucket(store, key, nowMs);
  if (existing) {
    existing.failures.push(nowMs);
    if (existing.failures.length > LOGIN_RATE_LIMIT_MAX_FAILURES) {
      existing.failures = existing.failures.slice(-LOGIN_RATE_LIMIT_MAX_FAILURES);
    }
    store.delete(key);
    store.set(key, existing);
  } else {
    evictIfAtCapacity(store, nowMs);
    store.set(key, { failures: [nowMs] });
  }
}

export function checkLoginRateLimit(
  clientIp: string,
  username: string,
  nowMs: number = Date.now()
): { allowed: true } | { allowed: false; retryAfterSeconds: number } {
  let maxRetryAfterSeconds = 0;

  const checks: Array<[Map<string, RateLimitBucket>, string | null]> = [
    [ipBuckets, normalizeIpKey(clientIp)],
    [userBuckets, normalizeUserKey(username)],
  ];

  for (const [store, key] of checks) {
    if (!key) continue;
    const bucket = pruneBucket(store, key, nowMs);
    if (bucket && bucket.failures.length >= LOGIN_RATE_LIMIT_MAX_FAILURES) {
      const oldest = bucket.failures[0]!;
      const retryMs = Math.max(1000, oldest + LOGIN_RATE_LIMIT_WINDOW_MS - nowMs);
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
}

export function recordFailedLoginAttempt(
  clientIp: string,
  username: string,
  nowMs: number = Date.now()
): void {
  recordInStore(ipBuckets, normalizeIpKey(clientIp), nowMs);
  recordInStore(userBuckets, normalizeUserKey(username), nowMs);
}

export function clearLoginRateLimit(clientIp: string, username: string): void {
  const ipKey = normalizeIpKey(clientIp);
  if (ipKey) ipBuckets.delete(ipKey);
  const userKey = normalizeUserKey(username);
  if (userKey) userBuckets.delete(userKey);
}

export function resetLoginRateLimiter(): void {
  ipBuckets.clear();
  userBuckets.clear();
}

export function getLoginRateLimiterSizes(): { ip: number; user: number } {
  return { ip: ipBuckets.size, user: userBuckets.size };
}
