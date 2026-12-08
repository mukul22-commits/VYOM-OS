/* Server-only session helpers — Section 1.3.
   Short-lived (15 min) JWTs in HttpOnly cookies with silent refresh.
   Supports both HTTP localhost (SameSite=Lax) and HTTPS/iframe environments
   (SameSite=None; Secure; Partitioned paired with CSRF origin checks). */

import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { auditLogFile } from "./audit-file";
import { getSessionSecretBytes, isHttpsRequest } from "./origin";

const SECURE_COOKIE = "__Host-vyom_session";
const PLAIN_COOKIE = "vyom_session";
const SESSION_TTL = 15 * 60; // 15 minutes
const REFRESH_SLACK = 5 * 60; // allow refresh within last 5 minutes

export interface SessionPayload {
  sub: string; // userId
  role: "user";
  scopes: string[]; // least-privilege per-module scopes
  iat: number;
  exp: number;
}

export function sessionCookieNameFor(req?: Request): string {
  return isHttpsRequest(req) ? SECURE_COOKIE : PLAIN_COOKIE;
}

export const sessionCookieName =
  process.env.NODE_ENV === "production" ? SECURE_COOKIE : PLAIN_COOKIE;

export async function issueSession(
  userId: string,
  scopes: string[]
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ role: "user", scopes })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer("vyom-os")
    .setAudience("vyom-session")
    .setSubject(userId)
    .setIssuedAt(now)
    .setExpirationTime(now + SESSION_TTL)
    .sign(getSessionSecretBytes());
}

export async function verifySession(
  token: string
): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getSessionSecretBytes(), {
      algorithms: ["HS256"],
      issuer: "vyom-os",
      audience: "vyom-session",
    });
    if (typeof payload.sub !== "string" || !Array.isArray(payload.scopes)) {
      return null;
    }
    return payload as unknown as SessionPayload;
  } catch {
    return null;
  }
}

export async function getSession(): Promise<SessionPayload | null> {
  const store = await cookies();
  const token = store.get(SECURE_COOKIE)?.value ?? store.get(PLAIN_COOKIE)?.value;
  if (!token) return null;
  return verifySession(token);
}

export async function getOrRefreshSession(req?: Request): Promise<SessionPayload | null> {
  const store = await cookies();
  const token = store.get(SECURE_COOKIE)?.value ?? store.get(PLAIN_COOKIE)?.value;
  if (!token) return null;
  const session = await verifySession(token);
  if (!session) return null;
  const now = Math.floor(Date.now() / 1000);
  if (session.exp - now < REFRESH_SLACK) {
    const fresh = await issueSession(session.sub, session.scopes);
    const cookieName = store.has(SECURE_COOKIE) ? SECURE_COOKIE : sessionCookieNameFor(req);
    store.set(cookieName, fresh, cookieOptions(fresh, req));
  }
  return session;
}

export function cookieOptions(_token: string, req?: Request): {
  httpOnly: boolean;
  sameSite: "lax" | "none";
  secure: boolean;
  partitioned?: boolean;
  path: string;
  maxAge: number;
} {
  const secure = isHttpsRequest(req);
  return {
    httpOnly: true,
    sameSite: secure ? "none" : "lax",
    secure,
    ...(secure ? { partitioned: true } : {}),
    path: "/",
    maxAge: SESSION_TTL,
  };
}

export async function clearSessionCookie(): Promise<void> {
  const store = await cookies();
  store.delete(SECURE_COOKIE);
  store.delete(PLAIN_COOKIE);
}

export function auditServer(
  source: string,
  action: string,
  opts: { ok?: boolean; detail?: string } = {}
): void {
  auditLogFile(source, action, opts);
}
