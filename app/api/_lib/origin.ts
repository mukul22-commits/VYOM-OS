/* Shared request origin, HTTPS detection, CSRF validation, and runtime
   CSPRNG session-key helpers for API routes. */

import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";

const MIN_SECRET_BYTES = 32;
const GLOBAL_SECRET_KEY = "__vyom_ephemeral_session_secret__";

/** Resolve VYOM_SESSION_SECRET or fall back to an ephemeral process-scoped
 *  CSPRNG key stored on globalThis so all Next.js route bundles agree within
 *  this server process without hardcoding a static secret. */
export function getSessionSecretBytes(): Uint8Array {
  const configured = process.env.VYOM_SESSION_SECRET;
  if (configured && configured.length >= MIN_SECRET_BYTES) {
    return new TextEncoder().encode(configured);
  }
  if (process.env.VERCEL === "1") {
    throw new Error("VYOM_SESSION_SECRET (>= 32 chars) is required in Vercel deployments.");
  }
  const g = globalThis as Record<string, unknown>;
  let cached = g[GLOBAL_SECRET_KEY];
  if (!(cached instanceof Uint8Array) || cached.length < MIN_SECRET_BYTES) {
    cached = randomBytes(32);
    g[GLOBAL_SECRET_KEY] = cached;
  }
  return cached as Uint8Array;
}

/** Effective external host honoring reverse-proxy forwarded host when set. */
export function effectiveRequestHost(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-host");
  const raw = forwarded ? forwarded.split(",")[0].trim() : (req.headers.get("host") ?? "localhost");
  return raw.toLowerCase();
}

export function isLoopbackHost(host: string): boolean {
  const h = host.toLowerCase().split(":")[0];
  return h === "localhost" || h === "127.0.0.1" || h === "[::1]" || h === "::1";
}

export function isHttpsRequest(req?: Request): boolean {
  if (req) {
    const xfProto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
    if (xfProto === "https") return true;
    if (xfProto === "http") return false;
    if (req.url.startsWith("https://")) return true;
    const host = effectiveRequestHost(req);
    if (isLoopbackHost(host)) return false;
  }
  return process.env.NODE_ENV === "production";
}

function normalizeHostPort(host: string): string {
  return host.trim().toLowerCase().replace(/:(80|443)$/, "");
}

/** Same-origin / CSRF guard for mutating API routes.
 *  Allows requests from the same host (including when embedded in an HTTPS
 *  iframe where `Origin` is the app's own origin and `Sec-Fetch-Site` is
 *  `same-origin`), and blocks cross-site `Origin` or `Sec-Fetch-Site: cross-site`. */
export function verifySameOrigin(req: Request): NextResponse | null {
  const secFetchSite = req.headers.get("sec-fetch-site")?.toLowerCase();
  if (secFetchSite === "cross-site") {
    return NextResponse.json({ error: "csrf_cross_site" }, { status: 403 });
  }

  const origin = req.headers.get("origin");
  if (origin) {
    if (origin === "null") {
      return NextResponse.json({ error: "csrf_null_origin" }, { status: 403 });
    }
    try {
      const originHost = normalizeHostPort(new URL(origin).host);
      const reqHost = normalizeHostPort(effectiveRequestHost(req));
      const rawHost = normalizeHostPort(req.headers.get("host") ?? "");
      if (originHost !== reqHost && originHost !== rawHost) {
        return NextResponse.json({ error: "csrf_origin_mismatch" }, { status: 403 });
      }
    } catch {
      return NextResponse.json({ error: "csrf_invalid_origin" }, { status: 403 });
    }
  }
  return null;
}
