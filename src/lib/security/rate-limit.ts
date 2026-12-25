export const LOGIN_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_RATE_LIMIT_MAX_FAILURES = 5;
export const LOGIN_RATE_LIMIT_MAX_ENTRIES = 10_000;

interface RateLimitBucket {
  failures: number[];
}

const buckets = new Map<string, RateLimitBucket>();

function pruneBucket(key: string, nowMs: number): RateLimitBucket | null {
  const existing = buckets.get(key);
  if (!existing) return null;

  const cutoff = nowMs - LOGIN_RATE_LIMIT_WINDOW_MS;
  const fresh = existing.failures.filter((ts) => ts > cutoff);
  if (fresh.length === 0) {
    buckets.delete(key);
    return null;
  }
  existing.failures = fresh;
  // Refresh insertion order for LRU eviction behavior
  buckets.delete(key);
  buckets.set(key, existing);
  return existing;
}

function evictIfAtCapacity(nowMs: number): void {
  if (buckets.size < LOGIN_RATE_LIMIT_MAX_ENTRIES) return;

  const cutoff = nowMs - LOGIN_RATE_LIMIT_WINDOW_MS;
  for (const [k, bucket] of buckets.entries()) {
    const fresh = bucket.failures.filter((ts) => ts > cutoff);
    if (fresh.length === 0) {
      buckets.delete(k);
    } else {
      bucket.failures = fresh;
    }
    if (buckets.size < LOGIN_RATE_LIMIT_MAX_ENTRIES) return;
  }

  // Still at capacity: evict oldest entries until below limit
  while (buckets.size >= LOGIN_RATE_LIMIT_MAX_ENTRIES) {
    const oldestKey = buckets.keys().next().value;
    if (oldestKey === undefined) break;
    buckets.delete(oldestKey);
  }
}

function buildRateKeys(clientIp: string, username: string): string[] {
  const keys: string[] = [];
  const normalizedIp = clientIp.trim().toLowerCase();
  if (normalizedIp) {
    keys.push(`ip:${normalizedIp}`);
  }
  const normalizedUser = username.trim().toLowerCase();
  if (normalizedUser) {
    keys.push(`user:${normalizedUser.slice(0, 128)}`);
  }
  return keys;
}

export function checkLoginRateLimit(
  clientIp: string,
  username: string,
  nowMs: number = Date.now()
): { allowed: true } | { allowed: false; retryAfterSeconds: number } {
  let maxRetryAfterSeconds = 0;

  for (const key of buildRateKeys(clientIp, username)) {
    const bucket = pruneBucket(key, nowMs);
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
  for (const key of buildRateKeys(clientIp, username)) {
    const existing = pruneBucket(key, nowMs);
    if (existing) {
      existing.failures.push(nowMs);
      if (existing.failures.length > LOGIN_RATE_LIMIT_MAX_FAILURES) {
        existing.failures = existing.failures.slice(-LOGIN_RATE_LIMIT_MAX_FAILURES);
      }
      buckets.delete(key);
      buckets.set(key, existing);
    } else {
      evictIfAtCapacity(nowMs);
      buckets.set(key, { failures: [nowMs] });
    }
  }
}

export function clearLoginRateLimit(clientIp: string, username: string): void {
  for (const key of buildRateKeys(clientIp, username)) {
    buckets.delete(key);
  }
}

export function resetLoginRateLimiter(): void {
  buckets.clear();
}

export function getLoginRateLimiterSize(): number {
  return buckets.size;
}
