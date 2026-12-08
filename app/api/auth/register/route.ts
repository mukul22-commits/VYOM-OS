import { generateRegistrationOptions, verifyRegistrationResponse } from "@simplewebauthn/server";
import { NextResponse } from "next/server";
import { rpConfig } from "../../_lib/rp";
import { saveCredential } from "../../_lib/credentials";
import { setChallenge, clearChallenge, getChallenge } from "../../_lib/challenge-cookie";
import { auditServer, cookieOptions, issueSession, sessionCookieNameFor } from "../../_lib/session";
import { getRateLimitProvider } from "../../_lib/rate-limit";
import { clientBucket } from "../../_lib/client-ip";
import { effectiveRequestHost, verifySameOrigin } from "../../_lib/origin";

export const runtime = "nodejs";

const regRateLimit = getRateLimitProvider(60_000, 10); // 10 registration attempts / min / client bucket

export async function POST(req: Request) {
  const csrf = verifySameOrigin(req);
  if (csrf) return csrf;

  if (!regRateLimit.consume(clientBucket(req)).allowed) {
    auditServer("auth", "register-rate-limited", { ok: false });
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }
  const host = effectiveRequestHost(req);
  const rp = rpConfig(host, req.headers.get("origin"), req.headers.get("x-forwarded-proto"));

  const step = new URL(req.url).searchParams.get("step");
  const body = await req.json().catch(() => ({}));

  const sanitizeUsername = (raw: unknown): string =>
    typeof raw === "string"
      ? raw.replace(/[\u0000-\u001f\u007f]/g, "").trim()
      : "";

  if (step === "start") {
    const username = sanitizeUsername(body?.username ?? "user") || "user";
    if (!username || username.length > 64) {
      return NextResponse.json({ error: "invalid_username" }, { status: 400 });
    }
    const options = await generateRegistrationOptions({
      rpName: rp.rpName,
      rpID: rp.rpId,
      userName: username,
      attestationType: "none",
      authenticatorSelection: { residentKey: "preferred", userVerification: "preferred" },
    });
    await setChallenge({
      type: "registration",
      challenge: options.challenge,
      username,
    }, req);
    return NextResponse.json(options);
  }

  if (step === "verify") {
    const expected = await getChallenge<{
      type: string;
      challenge: string;
      username?: string;
    }>();
    if (!expected || expected.type !== "registration") {
      return NextResponse.json({ error: "no_challenge" }, { status: 400 });
    }
    const username = sanitizeUsername(body?.username ?? "user") || "user";
    if (!username || username !== expected.username) {
      auditServer("auth", "register-username-mismatch", { ok: false });
      return NextResponse.json({ error: "username_mismatch" }, { status: 400 });
    }
    try {
      const verification = await verifyRegistrationResponse({
        response: body,
        expectedChallenge: expected.challenge,
        expectedOrigin: rp.rpOrigin,
        expectedRPID: rp.rpId,
      });
      if (!verification.verified || !verification.registrationInfo) {
        throw new Error("registration not verified");
      }
      const { credential } = verification.registrationInfo;
      saveCredential(credential.id, {
        id: credential.id,
        publicKey: credential.publicKey,
        counter: credential.counter,
        transports: Array.isArray(body?.transports) ? body.transports : [],
        userId: "vyom-user",
        username,
      });
      await clearChallenge();
      const token = await issueSession("vyom-user", ["session", "ai", "voice", "comms", "files"]);
      const res = NextResponse.json({ verified: true, username });
      res.cookies.set(sessionCookieNameFor(req), token, cookieOptions(token, req));
      auditServer("auth", "passkey-registered", { ok: true, detail: credential.id });
      return res;
    } catch (err) {
      auditServer("auth", "passkey-register-failed", { ok: false, detail: err instanceof Error ? err.name : "error" });
      return NextResponse.json({ verified: false, error: "registration_failed" }, { status: 400 });
    }
  }

  return NextResponse.json({ error: "bad_step" }, { status: 400 });
}
