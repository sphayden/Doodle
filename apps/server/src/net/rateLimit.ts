/** Classic token bucket. `take` returns false when the bucket is empty. */
export class TokenBucket {
  private tokens: number;
  private last: number;

  constructor(
    readonly capacity: number,
    readonly refillPerSec: number,
    private readonly now: () => number = Date.now,
  ) {
    this.tokens = capacity;
    this.last = now();
  }

  take(cost = 1): boolean {
    this.refill();
    if (this.tokens >= cost) {
      this.tokens -= cost;
      return true;
    }
    return false;
  }

  get available(): number {
    return this.tokensAt(this.now());
  }

  private refill(): void {
    const t = this.now();
    this.tokens = this.tokensAt(t);
    this.last = Math.max(t, this.last);
  }

  private tokensAt(time: number): number {
    const elapsed = Math.max(0, time - this.last) / 1000;
    return Math.min(this.capacity, this.tokens + elapsed * this.refillPerSec);
  }
}

/** Buckets keyed by string (e.g. IP address), with lazy cleanup of full, idle buckets. */
export class KeyedRateLimiter {
  private readonly buckets = new Map<string, TokenBucket>();

  constructor(
    private readonly capacity: number,
    private readonly refillPerSec: number,
    private readonly now: () => number = Date.now,
    private readonly maxKeys = 10_000,
  ) {}

  hasToken(key: string): boolean {
    return (this.buckets.get(key)?.available ?? this.capacity) >= 1;
  }

  take(key: string, cost = 1): boolean {
    let b = this.buckets.get(key);
    if (!b) {
      if (this.buckets.size >= this.maxKeys) this.prune();
      if (this.buckets.size >= this.maxKeys) return false;
      b = new TokenBucket(this.capacity, this.refillPerSec, this.now);
      this.buckets.set(key, b);
    }
    return b.take(cost);
  }

  private prune(): void {
    for (const [k, b] of this.buckets) if (b.available >= b.capacity) this.buckets.delete(k);
  }
}
