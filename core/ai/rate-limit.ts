/* Rate limiting for AI endpoints — sliding window per key. Pure, in-memory,
   server-side. Callers choose the key (session sub, IP, or both). */

export class SlidingRateLimit {
  private hits = new Map<string, number[]>();

  constructor(
    private readonly windowMs: number,
    private readonly max: number
  ) {}

  consume(key: string): boolean {
    const now = Date.now();
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }

  /** Current outstanding count for a key (for telemetry/metrics). */
  count(key: string): number {
    const now = Date.now();
    return (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs).length;
  }

  reset(): void {
    this.hits.clear();
  }
}