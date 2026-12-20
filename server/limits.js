// Counting requests per person or address over a time window. Old counts are swept away every minute,
// so many distinct callers cannot make the server hold an ever-growing list.
export function makeLimits({sweepMs = 60000} = {}) {
  const seen = new Map();   // key -> {n, t (window start), w (window length)}
  const live = (key, now) => {const e = seen.get(key); return e && now - e.t <= e.w ? e : null};
  const timer = setInterval(() => {const now = Date.now(); for (const [k, e] of seen) if (now - e.t > e.w) seen.delete(k)}, sweepMs);
  timer.unref?.();
  return {
    // Counts one more and says whether the key is now over its limit.
    hit(key, max, windowMs) {const now = Date.now(); const e = live(key, now); if (!e) {seen.set(key, {n: 1, t: now, w: windowMs}); return 1 > max} return ++e.n > max},
    // Whether the key is already at its limit, without counting.
    full: (key, max) => (live(key, Date.now())?.n || 0) >= max,
    size: () => seen.size,
    close: () => clearInterval(timer)
  };
}
