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

/** Caps how often each key may do something per UTC day. */
export class DailyCap {
  private day = "";
  private used = new Map<string, number>();
  private max: number;
  private maxKeys: number;

  constructor(max: number, maxKeys = 50_000) {
    this.max = max;
    this.maxKeys = maxKeys;
  }

  take(key: string, now = new Date()): boolean {
    const day = now.toISOString().slice(0, 10);
    if (day !== this.day) { this.day = day; this.used.clear(); }
    const n = this.used.get(key);
    // A full table refuses newcomers: forgetting old keys would hand them a fresh allowance.
    if (n === undefined ? this.used.size >= this.maxKeys : n >= this.max) return false;
    this.used.set(key, (n ?? 0) + 1);
    return true;
  }
}

/** One client, one key: an IPv6 subscriber holds a whole /64, so only that prefix counts. */
export function networkKey(ip: string): string {
  const v4 = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip);
  if (v4 || !ip.includes(":")) return v4?.[1] ?? ip;
  const [head, tail = ""] = ip.split("%")[0]!.split("::");
  const groups = head ? head.split(":") : [];
  const rest = tail ? tail.split(":") : [];
  while (ip.includes("::") && groups.length + rest.length < 8) groups.push("0");
  return [...groups, ...rest].slice(0, 4).map((g) => parseInt(g || "0", 16).toString(16)).join(":") + "::/64";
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
