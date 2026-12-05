/* Usage metrics — in-memory counters for AI activity. Server-side only.
   Feeds audit events and (optionally) an operator endpoint. No PII. */

interface Bucket {
  requests: number;
  promptTokens: number;
  completionTokens: number;
  failures: number;
  redactions: number;
  totalMs: number;
}

const buckets = new Map<string, Bucket>();

function bucket(key: string): Bucket {
  let b = buckets.get(key);
  if (!b) {
    b = { requests: 0, promptTokens: 0, completionTokens: 0, failures: 0, redactions: 0, totalMs: 0 };
    buckets.set(key, b);
  }
  return b;
}

export interface UsageReport {
  requests: number;
  promptTokens: number;
  completionTokens: number;
  failures: number;
  redactions: number;
  avgMs: number;
}

export function recordRequest(
  key: string,
  opts: { promptTokens: number; completionTokens: number; durationMs: number }
): void {
  const b = bucket(key);
  b.requests += 1;
  b.promptTokens += opts.promptTokens;
  b.completionTokens += opts.completionTokens;
  b.totalMs += opts.durationMs;
}

export function recordFailure(key: string): void {
  bucket(key).failures += 1;
}

export function recordRedaction(key: string, count: number): void {
  bucket(key).redactions += count;
}

export function report(key: string): UsageReport {
  const b = bucket(key);
  return {
    requests: b.requests,
    promptTokens: b.promptTokens,
    completionTokens: b.completionTokens,
    failures: b.failures,
    redactions: b.redactions,
    avgMs: b.requests > 0 ? Math.round(b.totalMs / b.requests) : 0,
  };
}

export function totalReport(): UsageReport & { keys: number } {
  let r: UsageReport = {
    requests: 0,
    promptTokens: 0,
    completionTokens: 0,
    failures: 0,
    redactions: 0,
    avgMs: 0,
  };
  for (const b of buckets.values()) {
    r.requests += b.requests;
    r.promptTokens += b.promptTokens;
    r.completionTokens += b.completionTokens;
    r.failures += b.failures;
    r.redactions += b.redactions;
    r.avgMs += b.totalMs;
  }
  r.avgMs = r.requests > 0 ? Math.round(r.avgMs / r.requests) : 0;
  return { ...r, keys: buckets.size };
}

export function resetMetrics(): void {
  buckets.clear();
}