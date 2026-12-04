/**
 * Fixed-window counter. The SQL function bump_rate_limit follows the same rule:
 * when the window has expired, the next hit starts a fresh window at 1.
 */
export function applyRateLimit(store, bucket, limit, windowSec, nowMs) {
  const windowMs = windowSec * 1000;
  const row = store.get(bucket);
  if (!row || nowMs - row.windowStartMs >= windowMs) {
    store.set(bucket, { hits: 1, windowStartMs: nowMs });
    return { allowed: true, hits: 1, retryAfterSec: 0 };
  }
  if (row.hits >= limit) {
    const retryAfterSec = Math.max(1, Math.ceil((row.windowStartMs + windowMs - nowMs) / 1000));
    return { allowed: false, hits: row.hits, retryAfterSec };
  }
  row.hits += 1;
  return { allowed: true, hits: row.hits, retryAfterSec: 0 };
}
