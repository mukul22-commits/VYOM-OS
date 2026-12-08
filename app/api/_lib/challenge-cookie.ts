/* Server-side challenge cookies — WebAuthn ceremony state travels in a signed
   HttpOnly cookie so registration/authentication works across instances. */

import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { getSessionSecretBytes, isHttpsRequest } from "./origin";

const SECURE_COOKIE = "__Host-vyom_challenge";
const PLAIN_COOKIE = "vyom_challenge";
const TTL = 5 * 60;

export async function setChallenge(challenge: unknown, req?: Request): Promise<void> {
  const token = await new SignJWT({ challenge })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer("vyom-os")
    .setAudience("vyom-webauthn-challenge")
    .setExpirationTime(Math.floor(Date.now() / 1000) + TTL)
    .sign(getSessionSecretBytes());
  const store = await cookies();
  const secure = isHttpsRequest(req);
  store.set(secure ? SECURE_COOKIE : PLAIN_COOKIE, token, {
    httpOnly: true,
    sameSite: secure ? "none" : "lax",
    secure,
    ...(secure ? { partitioned: true } : {}),
    path: "/",
    maxAge: TTL,
  });
}

export async function getChallenge<T>(): Promise<T | null> {
  const store = await cookies();
  const token = store.get(SECURE_COOKIE)?.value ?? store.get(PLAIN_COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, getSessionSecretBytes(), {
      algorithms: ["HS256"],
      issuer: "vyom-os",
      audience: "vyom-webauthn-challenge",
    });
    return (payload as unknown as { challenge: T }).challenge;
  } catch {
    return null;
  }
}

export async function clearChallenge(): Promise<void> {
  const store = await cookies();
  store.delete(SECURE_COOKIE);
  store.delete(PLAIN_COOKIE);
}
