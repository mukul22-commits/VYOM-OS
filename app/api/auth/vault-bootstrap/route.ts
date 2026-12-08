import { NextResponse } from "next/server";
import { issueSession, cookieOptions, sessionCookieNameFor, auditServer } from "../../_lib/session";
import { getRateLimitProvider } from "../../_lib/rate-limit";
import { clientBucket } from "../../_lib/client-ip";
import { effectiveRequestHost, isLoopbackHost, verifySameOrigin } from "../../_lib/origin";
import { allCredentials } from "../../_lib/credentials";
import { isValidVaultClaimFormat, verifyOrPinRemoteVaultClaim } from "../../_lib/vault-claim";

export const runtime = "nodejs";

const bootstrapRateLimit = getRateLimitProvider(60_000, 10);

/**
 * POST /api/auth/vault-bootstrap — mint a scoped session ONLY after proving a
 * local vault unlock (`vaultClaim`).
 * Security rules:
 * - Same-origin CSRF verification + rate limiting.
 * - Requires a cryptographic 64-hex `vaultClaim` proof derived client-side upon
 *   vault unlock (never accepts unauthenticated empty POSTs).
 * - On non-loopback (remote) hosts:
 *   * If ANY WebAuthn passkey is registered OR VYOM_REQUIRE_PASSKEY=true, denies
 *     bootstrap (403 passkey_required) so passkey auth cannot be bypassed.
 *   * Otherwise atomically pins the first operator's salted scrypt claim and
 *     rejects mismatched remote callers (403 vault_claim_mismatch).
 */
export async function POST(req: Request) {
  const csrf = verifySameOrigin(req);
  if (csrf) {
    auditServer("auth", "vault-bootstrap-csrf-denied", { ok: false });
    return csrf;
  }

  if (!bootstrapRateLimit.consume(clientBucket(req)).allowed) {
    auditServer("auth", "vault-bootstrap-rate-limited", { ok: false });
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  const host = effectiveRequestHost(req);
  const loopback = isLoopbackHost(host);
  const hasPasskey = allCredentials().length > 0;
  const strictPasskey = process.env.VYOM_REQUIRE_PASSKEY === "true";

  if (!loopback && (strictPasskey || hasPasskey)) {
    auditServer("auth", "vault-bootstrap-denied", { ok: false, detail: `host=${host}` });
    return NextResponse.json({ error: "passkey_required" }, { status: 403 });
  }

  const body = (await req.json().catch(() => null)) as { vaultClaim?: unknown } | null;
  const claim = body?.vaultClaim ?? req.headers.get("x-vyom-vault-claim");
  if (!isValidVaultClaimFormat(claim)) {
    auditServer("auth", "vault-bootstrap-proof-missing", { ok: false });
    return NextResponse.json({ error: "vault_proof_required" }, { status: 401 });
  }

  if (!loopback) {
    const check = verifyOrPinRemoteVaultClaim(claim);
    if (!check.ok) {
      auditServer("auth", "vault-bootstrap-claim-mismatch", { ok: false, detail: `host=${host}` });
      return NextResponse.json({ error: "vault_claim_mismatch" }, { status: 403 });
    }
  }

  const token = await issueSession("local-operator", ["ai", "voice", "comms", "files"]);
  const res = NextResponse.json({ bootstrapped: true, scope: "local-operator" });
  res.cookies.set(sessionCookieNameFor(req), token, cookieOptions(token, req));
  auditServer("auth", "vault-bootstrap", { ok: true, detail: loopback ? "loopback" : "remote-vault-verified" });
  return res;
}
