/**
 * Login throttling: slows down password guessing.
 *
 * Two independent counters are kept, because they stop different attacks:
 *   - per username: someone hammering one account from many addresses
 *   - per IP:       someone trying many usernames from one address
 *
 * After `maxFailures` failed attempts inside `windowMs` the key is locked for
 * `lockMs`. A successful login clears that username's counter.
 *
 * Limitations (documented in docs/security.md): state lives in this server
 * process's memory, so it resets on restart and is not shared between several
 * instances. For a multi-instance deployment this would move to Redis or a
 * database table. The class takes the clock as an argument so tests are exact.
 */

export interface ThrottleOptions {
  maxFailures: number;
  windowMs: number;
  lockMs: number;
  maxKeys: number;
}

export interface ThrottleDecision {
  allowed: boolean;
  retryAfterSeconds: number;
}

interface Entry {
  failures: number[]; // timestamps (ms) of recent failures
  lockedUntil: number;
}

export class LoginThrottle {
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly options: ThrottleOptions) {}

  check(key: string, now: number): ThrottleDecision {
    const entry = this.entries.get(key);
    if (entry && entry.lockedUntil > now) {
      return { allowed: false, retryAfterSeconds: Math.ceil((entry.lockedUntil - now) / 1000) };
    }
    return { allowed: true, retryAfterSeconds: 0 };
  }

  recordFailure(key: string, now: number): void {
    this.prune(now);
    const entry = this.entries.get(key) ?? { failures: [], lockedUntil: 0 };
    entry.failures = entry.failures.filter((t) => now - t < this.options.windowMs);
    entry.failures.push(now);
    if (entry.failures.length >= this.options.maxFailures) {
      entry.lockedUntil = now + this.options.lockMs;
      entry.failures = [];
    }
    this.entries.set(key, entry);
  }

  recordSuccess(key: string): void {
    this.entries.delete(key);
  }

  /** Drop expired entries; if still too big, drop the oldest so memory stays bounded. */
  private prune(now: number): void {
    if (this.entries.size < this.options.maxKeys) return;
    for (const [key, entry] of this.entries) {
      const recent = entry.failures.some((t) => now - t < this.options.windowMs);
      if (!recent && entry.lockedUntil <= now) this.entries.delete(key);
    }
    while (this.entries.size >= this.options.maxKeys) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }
}

const FIFTEEN_MIN = 15 * 60 * 1000;

/** Shared instances used by /api/auth/login. */
export const usernameThrottle = new LoginThrottle({ maxFailures: 5, windowMs: FIFTEEN_MIN, lockMs: FIFTEEN_MIN, maxKeys: 5000 });
export const ipThrottle = new LoginThrottle({ maxFailures: 20, windowMs: FIFTEEN_MIN, lockMs: FIFTEEN_MIN, maxKeys: 5000 });
