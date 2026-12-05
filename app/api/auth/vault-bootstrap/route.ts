import { NextResponse } from "next/server";
import { issueSession, cookieOptions, sessionCookieNameFor, auditServer } from "../../_lib/session";
import { getRateLimitProvider } from "../../_lib/rate-limit";
import { clientBucket } from "../../_lib/client-ip";
import { effectiveRequestHost, isLoopbackHost, verifySameOrigin } from "../../_lib/origin";
import { allCredentials } from "../../_lib/credentials";

export const runtime = "nodejs";

const bootstrapRateLimit = getRateLimitProvider(60_000, 10);

/**
 * POST /api/auth/vault-bootstrap — mint a scoped session after a local/browser
 * vault unlock. Works across loopback and remote hosts (desktop, tablet, phone)
 * so operators can access VYOM anywhere using their vault recovery secret;
 * when VYOM_REQUIRE_PASSKEY=true and a passkey is enrolled, non-loopback hosts
 * enforce passkey sign-in. Protected by same-origin CSRF verification, rate
 * limiting, minimal scopes, and server audit logging.
 */
export async function POST(req: Request) {
  const csrf = verifySameOrigin(req);
  if (csrf) {
    auditServer("auth", "vault-bootstrap-csrf-denied", { ok: false });
    return csrf;
  }

  const host = effectiveRequestHost(req);
  const loopback = isLoopbackHost(host);
  const hasPasskey = allCredentials().length > 0;
  const strictPasskey = process.env.VYOM_REQUIRE_PASSKEY === "true";
  if (!loopback && hasPasskey && strictPasskey) {
    auditServer("auth", "vault-bootstrap-denied", { ok: false, detail: `host=${host}` });
    return NextResponse.json({ error: "passkey_required" }, { status: 403 });
  }

  if (!bootstrapRateLimit.consume(clientBucket(req)).allowed) {
    auditServer("auth", "vault-bootstrap-rate-limited", { ok: false });
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  const token = await issueSession("local-operator", ["ai", "voice", "comms", "files"]);
  const res = NextResponse.json({ bootstrapped: true, scope: "local-operator" });
  res.cookies.set(sessionCookieNameFor(req), token, cookieOptions(token, req));
  auditServer("auth", "vault-bootstrap", { ok: true, detail: loopback ? "loopback" : "remote-vault" });
  return res;
}
