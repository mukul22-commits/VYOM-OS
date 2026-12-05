/* Rate-limit provider abstraction — P9 / §23 remediation.
   The in-process sliding window is only ONE implementation. Deployment-grade
   setups (multi-instance) plug a shared store via VYOM_RATE_LIMIT_PROVIDER.
   Unknown provider names REFUSE TO BOOT; provider failures FAIL CLOSED
   (deny) and are audited — an outage of the limiter must never open the gate.

   Provider contract: consume(key) is called once per protected request and
   returns an allow/deny decision with optional retry guidance. */

import { auditServer } from "./session";

export interface RateLimitDecision {
  allowed: boolean;
  retryAfterMs: number | null;
}

export interface RateLimitProvider {
  readonly kind: string;
  consume(key: string): RateLimitDecision;
}

/* ---------------- in-memory provider (single instance default) ------------- */

export class InMemoryRateLimitProvider implements RateLimitProvider {
  readonly kind = "memory";
  private hits = new Map<string, number[]>();
  private lastPrune = Date.now();

  constructor(
    private readonly windowMs: number,
    private readonly max: number,
    private readonly maxTrackedKeys = 10_000
  ) {}

  consume(key: string): RateLimitDecision {
    const now = Date.now();
    // Periodic prune bounds the key map under spoofed-key floods.
    if (now - this.lastPrune > this.windowMs) {
      this.lastPrune = now;
      for (const [k, ts] of this.hits) {
        const alive = ts.filter((t) => now - t < this.windowMs);
        if (alive.length === 0) this.hits.delete(k);
        else this.hits.set(k, alive);
      }
    }
    let recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.max) {
      const oldest = recent[0];
      this.hits.set(key, recent);
      return { allowed: false, retryAfterMs: Math.max(1, this.windowMs - (now - oldest)) };
    }
    if (this.hits.size >= this.maxTrackedKeys && !this.hits.has(key)) {
      // Refuse to track unbounded new keys: treat as denied (fail closed).
      return { allowed: false, retryAfterMs: this.windowMs };
    }
    recent.push(now);
    this.hits.set(key, recent);
    void recent;
    return { allowed: true, retryAfterMs: null };
  }
}

/* ---------------- fail-closed wrapper + factory ---------------------------- */

class FailClosedRateLimitProvider implements RateLimitProvider {
  constructor(private readonly inner: RateLimitProvider) {}
  get kind(): string {
    return this.inner.kind;
  }
  consume(key: string): RateLimitDecision {
    try {
      return this.inner.consume(key);
    } catch (err) {
      auditServer("security", "rate-limit-provider-failed", { ok: false, detail: String(err).slice(0, 200) });
      return { allowed: false, retryAfterMs: 1000 }; // FAIL CLOSED
    }
  }
}

const cached = new Map<string, RateLimitProvider>();

/** Resolve the configured provider. Unknown names throw (refuse to serve). */
export function getRateLimitProvider(windowMs = 60_000, max = 60): RateLimitProvider {
  const kind = process.env.VYOM_RATE_LIMIT_PROVIDER ?? "memory";
  const cacheKey = `${kind}:${windowMs}:${max}`;
  const existing = cached.get(cacheKey);
  if (existing) return existing;
  let inner: RateLimitProvider;
  if (kind === "memory") {
    inner = new InMemoryRateLimitProvider(windowMs, max);
  } else if (kind === "redis" || kind === "postgres") {
    // Reserved names for deployment-specific adapters. Fail loudly rather
    // than silently degrading to per-process limiting.
    throw new Error(`VYOM_RATE_LIMIT_PROVIDER '${kind}' adapter not installed on this deployment`);
  } else {
    throw new Error(`refusing to start: unknown VYOM_RATE_LIMIT_PROVIDER '${kind}'`);
  }
  const wrapped = new FailClosedRateLimitProvider(inner);
  cached.set(cacheKey, wrapped);
  return wrapped;
}

/** Boot-time validation hook for instrumentation/startup checks. */
export function assertRateLimitConfigValid(): void {
  getRateLimitProvider();
}