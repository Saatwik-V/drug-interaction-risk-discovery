/**
 * A tiny fixed-window rate limiter kept in memory (one window per key). It is per server instance, which is
 * the right size for protecting a free-tier database from a public endpoint: it does not need to be exact.
 */
export interface RateDecision { allowed: boolean; retryAfterSeconds: number }

export class RateLimiter {
  private windows = new Map<string, { start: number; count: number }>();
  constructor(private readonly limit: number, private readonly windowMs: number, private readonly maxKeys = 5000) {}

  check(key: string, now = Date.now()): RateDecision {
    const w = this.windows.get(key);
    if (!w || now - w.start >= this.windowMs) {
      if (this.windows.size >= this.maxKeys) this.prune(now);
      this.windows.set(key, { start: now, count: 1 });
      return { allowed: true, retryAfterSeconds: 0 };
    }
    w.count += 1;
    if (w.count > this.limit) return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((w.start + this.windowMs - now) / 1000)) };
    return { allowed: true, retryAfterSeconds: 0 };
  }

  private prune(now: number) {
    for (const [k, w] of this.windows) if (now - w.start >= this.windowMs) this.windows.delete(k);
    if (this.windows.size >= this.maxKeys) this.windows.clear();
  }

  reset() {
    this.windows.clear();
  }
}
