import { generateAuthenticationOptions, verifyAuthenticationResponse } from "@simplewebauthn/server";
import { NextResponse } from "next/server";
import { rpConfig } from "../../_lib/rp";
import { allCredentials, getCredential, updateCounter } from "../../_lib/credentials";
import { setChallenge, clearChallenge, getChallenge } from "../../_lib/challenge-cookie";
import { auditServer, cookieOptions, issueSession, sessionCookieNameFor } from "../../_lib/session";
import { getRateLimitProvider } from "../../_lib/rate-limit";
import { clientBucket } from "../../_lib/client-ip";
import { effectiveRequestHost, verifySameOrigin } from "../../_lib/origin";

export const runtime = "nodejs";

const authRateLimit = getRateLimitProvider(60_000, 10); // 10 auth attempts / min / client bucket

export async function POST(req: Request) {
  const csrf = verifySameOrigin(req);
  if (csrf) return csrf;

  if (!authRateLimit.consume(clientBucket(req)).allowed) {
    auditServer("auth", "rate-limited", { ok: false });
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }
  const host = effectiveRequestHost(req);
  const rp = rpConfig(host, req.headers.get("origin"), req.headers.get("x-forwarded-proto"));

  const step = new URL(req.url).searchParams.get("step");
  const body = await req.json().catch(() => ({}));

  if (step === "start") {
    const registered = allCredentials();
    if (registered.length === 0) {
      return NextResponse.json({ error: "no_passkey_registered" }, { status: 404 });
    }
    const options = await generateAuthenticationOptions({
      rpID: rp.rpId,
      allowCredentials: registered.map((c) => ({
        id: c.id,
        transports: c.transports,
      })),
      userVerification: "preferred",
    });
    await setChallenge({ type: "authentication", challenge: options.challenge }, req);
    return NextResponse.json(options);
  }

  if (step === "verify") {
    const expected = await getChallenge<{ type: string; challenge: string }>();
    if (!expected || expected.type !== "authentication") {
      return NextResponse.json({ error: "no_challenge" }, { status: 400 });
    }
    const credentialId = typeof body?.id === "string" ? body.id.trim() : "";
    if (!credentialId || credentialId.length > 256) {
      return NextResponse.json({ verified: false, error: "invalid_credential_id" }, { status: 400 });
    }
    const credential = getCredential(credentialId);
    if (!credential) {
      auditServer("auth", "login-unknown-credential", { ok: false });
      return NextResponse.json({ verified: false, error: "unknown_credential" }, { status: 400 });
    }
    try {
      const verification = await verifyAuthenticationResponse({
        response: body,
        expectedChallenge: expected.challenge,
        expectedOrigin: rp.rpOrigin,
        expectedRPID: rp.rpId,
        credential: {
          id: credential.id,
          publicKey: new Uint8Array(Object.values(credential.publicKey as unknown as Record<string, number>)),
          counter: credential.counter,
          transports: credential.transports,
        },
      });
      if (!verification.verified) throw new Error("assertion not verified");
      updateCounter(credential.id, verification.authenticationInfo.newCounter);

      const token = await issueSession(credential.userId, ["session", "ai", "voice", "comms", "files"]);
      const res = NextResponse.json({ verified: true, username: credential.username });
      res.cookies.set(sessionCookieNameFor(req), token, cookieOptions(token, req));
      await clearChallenge();
      auditServer("auth", "passkey-authenticated", { ok: true, detail: credential.userId });
      return res;
    } catch (err) {
      auditServer("auth", "login-failed", { ok: false, detail: err instanceof Error ? err.name : "error" });
      return NextResponse.json({ verified: false, error: "authentication_failed" }, { status: 400 });
    }
  }

  return NextResponse.json({ error: "bad_step" }, { status: 400 });
}
