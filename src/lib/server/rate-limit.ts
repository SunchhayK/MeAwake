/**
 * In-memory sliding-window rate limiter for auth endpoints.
 * Keeps bounded state with periodic expiry pruning so the Map cannot grow unboundedly.
 */

export const DEFAULT_MAX_ATTEMPTS = 8;
export const DEFAULT_WINDOW_MS = 15 * 60 * 1000;

const PRUNE_INTERVAL_MS = 5 * 60 * 1000;
const PRUNE_SIZE_THRESHOLD = 512;
const MAX_TRACKED_KEYS = 10_000;
const MIN_PER_KEY_HISTORY = 64;

export interface RateLimitOptions {
  maxAttempts?: number;
  windowMs?: number;
  now?: number;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
  remaining: number;
}

interface RateLimitBucket {
  timestamps: number[];
  expiresAt: number;
}

const attemptsByKey = new Map<string, RateLimitBucket>();
let lastPruneAt = 0;

function resolveOptions(opts?: RateLimitOptions) {
  const maxAttempts = opts?.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const windowMs = Math.max(1, opts?.windowMs ?? DEFAULT_WINDOW_MS);
  const now = opts?.now ?? Date.now();
  return { maxAttempts, windowMs, now };
}

function pruneExpired(now: number): void {
  for (const [key, bucket] of attemptsByKey) {
    if (bucket.expiresAt <= now || bucket.timestamps.length === 0) {
      attemptsByKey.delete(key);
    }
  }
  if (attemptsByKey.size > MAX_TRACKED_KEYS) {
    const excess = attemptsByKey.size - MAX_TRACKED_KEYS;
    let removed = 0;
    for (const key of attemptsByKey.keys()) {
      attemptsByKey.delete(key);
      removed += 1;
      if (removed >= excess) break;
    }
  }
  lastPruneAt = now;
}

function maybePrune(now: number): void {
  if (now - lastPruneAt >= PRUNE_INTERVAL_MS || attemptsByKey.size >= PRUNE_SIZE_THRESHOLD) {
    pruneExpired(now);
  }
}

function activeTimestamps(bucket: RateLimitBucket, cutoff: number): number[] {
  const active = bucket.timestamps.filter((ts) => ts > cutoff);
  return active;
}

function evaluate(timestamps: number[], maxAttempts: number, windowMs: number, now: number): RateLimitResult {
  if (maxAttempts <= 0) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil(windowMs / 1000)),
    };
  }
  if (timestamps.length < maxAttempts) {
    return {
      allowed: true,
      remaining: maxAttempts - timestamps.length,
      retryAfterSeconds: 0,
    };
  }
  const releaseIndex = timestamps.length - maxAttempts;
  const oldestBlocking = timestamps[releaseIndex] ?? now;
  const releaseAt = oldestBlocking + windowMs;
  const retryAfterSeconds = Math.max(1, Math.ceil((releaseAt - now) / 1000));
  return {
    allowed: false,
    remaining: 0,
    retryAfterSeconds,
  };
}

export function checkRateLimit(key: string, opts?: RateLimitOptions): RateLimitResult {
  const { maxAttempts, windowMs, now } = resolveOptions(opts);
  maybePrune(now);

  const bucket = attemptsByKey.get(key);
  if (!bucket) {
    return evaluate([], maxAttempts, windowMs, now);
  }

  const active = activeTimestamps(bucket, now - windowMs);
  if (active.length === 0) {
    if (bucket.expiresAt <= now) attemptsByKey.delete(key);
    return evaluate([], maxAttempts, windowMs, now);
  }

  if (active.length !== bucket.timestamps.length && bucket.expiresAt <= now + windowMs) {
    bucket.timestamps = active;
  }
  return evaluate(active, maxAttempts, windowMs, now);
}

export function recordFailedAttempt(key: string, opts?: RateLimitOptions): RateLimitResult {
  const { maxAttempts, windowMs, now } = resolveOptions(opts);
  maybePrune(now);

  const existing = attemptsByKey.get(key);
  const cutoff = now - windowMs;
  const next = existing ? activeTimestamps(existing, cutoff) : [];

  if (next.length === 0 || (next[next.length - 1] ?? -Infinity) <= now) {
    next.push(now);
  } else {
    const insertAt = next.findIndex((ts) => ts > now);
    if (insertAt === -1) next.push(now);
    else next.splice(insertAt, 0, now);
  }

  const perKeyCap = Math.max(maxAttempts, MIN_PER_KEY_HISTORY);
  const trimmed = next.length > perKeyCap ? next.slice(next.length - perKeyCap) : next;
  const newest = trimmed[trimmed.length - 1] ?? now;
  const expiresAt = Math.max(existing?.expiresAt ?? 0, newest + windowMs);

  attemptsByKey.set(key, { timestamps: trimmed, expiresAt });
  if (attemptsByKey.size > MAX_TRACKED_KEYS) {
    pruneExpired(now);
  }

  return evaluate(trimmed, maxAttempts, windowMs, now);
}

export function clearRateLimit(key: string): void {
  attemptsByKey.delete(key);
}

export function resetAllRateLimits(): void {
  attemptsByKey.clear();
  lastPruneAt = 0;
}

function sanitizeIpToken(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) return null;

  // Bracketed IPv6 with optional port: [2001:db8::1]:443
  const bracketed = /^\[([0-9a-fA-F:.]+)\](?::\d{1,5})?$/.exec(trimmed);
  if (bracketed?.[1]) return bracketed[1];

  // IPv4 with optional port: 203.0.113.10:8080
  const ipv4WithPort = /^(\d{1,3}(?:\.\d{1,3}){3}):\d{1,5}$/.exec(trimmed);
  if (ipv4WithPort?.[1]) return ipv4WithPort[1];

  // Plain IPv4 or IPv6 address
  if (/^[0-9a-fA-F.:]+$/.test(trimmed)) return trimmed;
  return null;
}

/**
 * Extracts the client IP safely. Only trusts `x-forwarded-for` and `x-real-ip`
 * when `process.env.TRUST_PROXY === "1"` so untrusted clients cannot rotate
 * proxy headers to bypass IP rate limits.
 */
export function clientIpFromHeaders(headers: Headers): string {
  if (process.env.TRUST_PROXY !== "1") {
    return "local";
  }

  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const firstHop = forwarded.split(",")[0] ?? "";
    const parsed = sanitizeIpToken(firstHop);
    if (parsed) return parsed;
  }

  const realIp = headers.get("x-real-ip");
  if (realIp) {
    const parsed = sanitizeIpToken(realIp);
    if (parsed) return parsed;
  }

  return "local";
}
