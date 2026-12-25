// Per-IP sliding-window limiter. Defaults match the spec: 5 calls per IP per
// minute across every /v1 endpoint, host API-key calls included.

export const DEFAULT_LIMIT = 5;
export const DEFAULT_WINDOW_MS = 60_000;

export function createRateLimiter({ limit = DEFAULT_LIMIT, windowMs = DEFAULT_WINDOW_MS, now = () => Date.now() } = {}) {
  const hits = new Map();

  function prune(t) {
    for (const [key, arr] of hits) {
      if (!arr.length || t - arr[arr.length - 1] >= windowMs) hits.delete(key);
    }
  }

  function check(key) {
    const t = now();
    if (hits.size > 5000) prune(t);
    const arr = (hits.get(key) || []).filter((ts) => t - ts < windowMs);
    if (arr.length >= limit) {
      hits.set(key, arr);
      const resetAt = arr[0] + windowMs;
      return {
        allowed: false,
        limit,
        remaining: 0,
        resetAt,
        retryAfterSeconds: Math.max(1, Math.ceil((resetAt - t) / 1000)),
      };
    }
    arr.push(t);
    hits.set(key, arr);
    return {
      allowed: true,
      limit,
      remaining: limit - arr.length,
      resetAt: arr[0] + windowMs,
      retryAfterSeconds: 0,
    };
  }

  return { check, reset: () => hits.clear(), limit, windowMs };
}
