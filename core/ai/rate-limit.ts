/* Rate limiting for AI endpoints — sliding window per key. Pure, in-memory,
   server-side. Callers choose the key (session sub, IP, or both). */

const DEFAULT_MAX_KEYS = 4096;

export class SlidingRateLimit {
  private hits = new Map<string, number[]>();

  constructor(
    private readonly windowMs: number,
    private readonly max: number,
    private readonly maxKeys = DEFAULT_MAX_KEYS
  ) {}

  private pruneExpired(now: number): void {
    for (const [k, timestamps] of this.hits) {
      const fresh = timestamps.filter((t) => now - t < this.windowMs);
      if (fresh.length === 0) {
        this.hits.delete(k);
      } else {
        this.hits.set(k, fresh);
      }
    }
    while (this.hits.size >= this.maxKeys) {
      const oldestKey = this.hits.keys().next().value;
      if (oldestKey === undefined) break;
      this.hits.delete(oldestKey);
    }
  }

  consume(key: string): boolean {
    const now = Date.now();
    const existing = this.hits.get(key);
    if (!existing && this.hits.size >= this.maxKeys) {
      this.pruneExpired(now);
    }
    const recent = (existing ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.max) {
      this.hits.delete(key);
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.delete(key);
    this.hits.set(key, recent);
    return true;
  }

  /** Current outstanding count for a key (for telemetry/metrics). */
  count(key: string): number {
    const now = Date.now();
    return (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs).length;
  }

  get size(): number {
    return this.hits.size;
  }

  reset(): void {
    this.hits.clear();
  }
}