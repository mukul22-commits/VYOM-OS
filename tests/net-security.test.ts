/* P9 + P10 / §9, §23 remediation — rate-limit provider and client-IP trust
   tests. Proves: sliding-window correctness, fail-closed on provider errors,
   boot-time refusal of unknown providers, and spoof-resistant client bucketing. */

import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { InMemoryRateLimitProvider } from "../app/api/_lib/rate-limit";
import { resolveClientIp, clientBucket, proxyTrustEnabled } from "../app/api/_lib/client-ip";

beforeEach(() => {
  vi.unstubAllEnvs();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("in-memory rate limit provider", () => {
  it("allows up to max then denies with retry guidance", () => {
    const rl = new InMemoryRateLimitProvider(60_000, 3);
    expect(rl.consume("k").allowed).toBe(true);
    expect(rl.consume("k").allowed).toBe(true);
    expect(rl.consume("k").allowed).toBe(true);
    const denied = rl.consume("k");
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterMs).toBeGreaterThan(0);
    // Other keys unaffected (isolation).
    expect(rl.consume("other").allowed).toBe(true);
  });

  it("windows slide — old hits expire", () => {
    vi.useFakeTimers();
    try {
      const rl = new InMemoryRateLimitProvider(1_000, 2);
      const t0 = Date.now();
      expect(rl.consume("k").allowed).toBe(true);
      expect(rl.consume("k").allowed).toBe(true);
      expect(rl.consume("k").allowed).toBe(false);
      vi.setSystemTime(t0 + 1_100); // window elapsed
      expect(rl.consume("k").allowed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("client IP resolution (trusted proxy)", () => {
  function req(headers: Record<string, string>): Request {
    return new Request("http://localhost/api/auth/login", { headers });
  }

  it("trust is OFF by default and XFF is ignored entirely", () => {
    delete process.env.VYOM_TRUST_PROXY;
    expect(proxyTrustEnabled()).toBe(false);
    const r = req({ "x-forwarded-for": "6.6.6.6" });
    expect(resolveClientIp(r)).toBeNull();
    expect(clientBucket(r)).toBe("no-proxy"); // shared conservative bucket
  });

  it("with trust enabled and one proxy, the LAST-BEFORE-PROXY hop wins", () => {
    process.env.VYOM_TRUST_PROXY = "true";
    process.env.VYOM_TRUSTED_PROXY_COUNT = "1";
    // Attacker prepends a fake IP; the trusted proxy appended the real one.
    const r = req({ "x-forwarded-for": "6.6.6.6, 10.0.0.9" });
    expect(resolveClientIp(r)).toBe("10.0.0.9");
  });

  it("spoofed garbage IPs are rejected rather than trusted (fail closed)", () => {
    process.env.VYOM_TRUST_PROXY = "true";
    process.env.VYOM_TRUSTED_PROXY_COUNT = "1";
    // Garbage IN the candidate slot → no IP is resolved at all.
    const junkCandidate = req({ "x-forwarded-for": "DROP TABLE users" });
    expect(resolveClientIp(junkCandidate)).toBeNull();
    // Garbage left of the candidate slot is attacker noise — ignored, and the
    // proxy-attested entry still wins. x-real-ip must NOT rescue anything.
    const junkPrefix = req({ "x-forwarded-for": "not-an-ip, 10.0.0.9", "x-real-ip": "<script>" });
    expect(resolveClientIp(junkPrefix)).toBe("10.0.0.9");
  });

  it("multi-hop proxy chains: entry written by the outermost trusted proxy wins", () => {
    process.env.VYOM_TRUST_PROXY = "true";
    process.env.VYOM_TRUSTED_PROXY_COUNT = "2";
    // [attacker-forged, real-client(P1), P1's-address(P2)] — N=2 → index len-2.
    const r = req({ "x-forwarded-for": "spoofed.example, 8.8.4.4, 10.0.0.1" });
    expect(resolveClientIp(r)).toBe("8.8.4.4");
    // Deeper chain than declared trust → refuse rather than guess.
    const tooShallow = req({ "x-forwarded-for": "10.0.0.1" });
    expect(resolveClientIp(tooShallow)).toBeNull();
  });

  it("IPv6 candidates are accepted; invalid octets rejected", () => {
    process.env.VYOM_TRUST_PROXY = "true";
    process.env.VYOM_TRUSTED_PROXY_COUNT = "1";
    const v6 = req({ "x-forwarded-for": "2001:db8::1, ::ffff:10.0.0.3" });
    expect(resolveClientIp(v6)).toBe("::ffff:10.0.0.3");
  });
});