/** Token bucket per key, bounded in memory. */
export class RateLimit {
  private buckets = new Map<string, { tokens: number; at: number }>();
  private burst: number;
  private perSecond: number;
  private maxKeys: number;

  constructor(burst: number, perSecond: number, maxKeys = 10_000) {
    this.burst = burst;
    this.perSecond = perSecond;
    this.maxKeys = maxKeys;
  }

  take(key: string, now = Date.now()): boolean {
    let b = this.buckets.get(key);
    if (!b) {
      if (this.buckets.size >= this.maxKeys) this.buckets.delete(this.buckets.keys().next().value!);
      this.buckets.set(key, (b = { tokens: this.burst, at: now }));
    }
    b.tokens = Math.min(this.burst, b.tokens + ((now - b.at) / 1000) * this.perSecond);
    b.at = now;
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  }
}

/** Caps gas spend per UTC day so abuse cannot drain the funded account. */
export class Budget {
  private day = "";
  private spent = 0n;
  private perDay: bigint;

  constructor(perDay: bigint) {
    this.perDay = perDay;
  }

  private roll(now: Date) {
    const day = now.toISOString().slice(0, 10);
    if (day !== this.day) { this.day = day; this.spent = 0n; }
  }

  allows(cost: bigint, now = new Date()): boolean {
    this.roll(now);
    return this.spent + cost <= this.perDay;
  }

  record(cost: bigint, now = new Date()) {
    this.roll(now);
    this.spent += cost;
  }
}
