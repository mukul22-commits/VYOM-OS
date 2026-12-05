/* Client IP resolution behind reverse proxies — P10 / §9 remediation.
   x-forwarded-for is client-controlled UNLESS the request traversed a trusted
   proxy chain. Trust is OPT-IN via env:

     VYOM_TRUST_PROXY=1|true          enable proxy awareness (default OFF)
     VYOM_TRUSTED_PROXY_COUNT=N       how many proxies to skip from the RIGHT
                                      of the XFF list (default 1)

   - Trust disabled → returns null. Callers must bucket such clients into a
     shared conservative key (rate limits then degrade gracefully instead of
     being bypassable by header spoofing).
   - Trust enabled → walks the XFF list right-to-left, skipping the N trusted
     hops, and validates the candidate as an IP literal. Garbage → null.
*/

export function proxyTrustEnabled(): boolean {
  const v = (process.env.VYOM_TRUST_PROXY ?? "").toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

export function trustedProxyCount(): number {
  const n = Number(process.env.VYOM_TRUSTED_PROXY_COUNT ?? 1);
  return Number.isFinite(n) ? Math.max(0, Math.min(16, Math.floor(n))) : 1;
}

function looksLikeIp(value: string): boolean {
  // IPv4, or IPv6 literal including IPv4-mapped forms (::ffff:10.0.0.3).
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(value)) {
    return value.split(".").every((o) => Number(o) <= 255);
  }
  return /^(?:[0-9a-f]{0,4}:)+(?:\d{1,3}(?:\.\d{1,3}){3})?$/i.test(value);
}

/**
 * Resolve the effective client IP for rate limiting / audit.
 * Model: each proxy appends the address it received from. With N trusted
 * proxies, the entry at index (len - N) was written by the OUTERMOST trusted
 * proxy and carries the true connecting client address. Entries to its left
 * are attacker-controllable and ignored; entries to its right are internal
 * hops. Returns null when the candidate is missing/invalid (fail closed).
 */
export function resolveClientIp(req: Request): string | null {
  if (!proxyTrustEnabled()) return null;
  const xff = req.headers.get("x-forwarded-for");
  const n = trustedProxyCount();
  if (!xff) {
    const direct = req.headers.get("x-vyom-direct-ip");
    return direct && looksLikeIp(direct) ? direct : null;
  }
  const parts = xff.split(",").map((s) => s.trim()).filter((s) => s.length > 0);
  const idx = parts.length - n;
  if (idx < 0) return null; // fewer entries than the declared trust depth
  const candidate = parts[idx];
  return looksLikeIp(candidate) ? candidate : null;
}

/** Rate-limit bucket key for an unauthenticated request (spoof-resistant). */
export function clientBucket(req: Request): string {
  const ip = resolveClientIp(req);
  return ip ?? "no-proxy"; // shared conservative bucket when trust is off
}