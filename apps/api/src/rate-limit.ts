/**
 * Fixed-window rate limiting behind a small async interface so the public
 * RSVP endpoint can be limited across multiple API instances (Redis) while
 * tests and local dev use a bounded in-process store.
 */
export interface RateLimitStore {
  /** Record a hit for `key` and return the count within the current window. */
  hit(key: string, windowMs: number): Promise<number>;
  close?(): Promise<void>;
}

const MAX_MEMORY_KEYS = 10_000;

export class MemoryRateLimitStore implements RateLimitStore {
  private readonly hits = new Map<string, { count: number; reset: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  async hit(key: string, windowMs: number): Promise<number> {
    const now = this.now();
    if (this.hits.size >= MAX_MEMORY_KEYS) this.sweep(now);
    const h = this.hits.get(key);
    if (!h || h.reset <= now) {
      this.hits.set(key, { count: 1, reset: now + windowMs });
      return 1;
    }
    h.count += 1;
    return h.count;
  }

  private sweep(now: number): void {
    for (const [k, v] of this.hits) if (v.reset <= now) this.hits.delete(k);
    // Still full of live keys (attack): evict oldest insertions to stay bounded.
    while (this.hits.size >= MAX_MEMORY_KEYS) {
      const first = this.hits.keys().next();
      if (first.done) break;
      this.hits.delete(first.value);
    }
  }
}

/** Minimal surface of ioredis that we use (keeps tests free of a real Redis). */
export interface RedisLike {
  incr(key: string): Promise<number>;
  pexpire(key: string, ms: number): Promise<number>;
  quit(): Promise<unknown>;
}

export class RedisRateLimitStore implements RateLimitStore {
  constructor(private readonly redis: RedisLike, private readonly prefix = "vv:rl:") {}

  async hit(key: string, windowMs: number): Promise<number> {
    const k = this.prefix + key;
    const count = await this.redis.incr(k);
    if (count === 1) await this.redis.pexpire(k, windowMs);
    return count;
  }

  async close(): Promise<void> {
    await this.redis.quit();
  }
}

/**
 * Wraps a store so backend failures never take the public endpoint down.
 * On error it falls back to a local memory store (fail-soft but still limited
 * per-process) and reports the failure through `onError`.
 */
export class FallbackRateLimitStore implements RateLimitStore {
  private readonly local = new MemoryRateLimitStore();

  constructor(
    private readonly primary: RateLimitStore,
    private readonly onError: (err: unknown) => void = () => {},
  ) {}

  async hit(key: string, windowMs: number): Promise<number> {
    try {
      return await this.primary.hit(key, windowMs);
    } catch (err) {
      this.onError(err);
      return this.local.hit(key, windowMs);
    }
  }

  async close(): Promise<void> {
    await this.primary.close?.();
  }
}
