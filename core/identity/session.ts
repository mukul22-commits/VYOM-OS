/* Session security — authenticated sessions with TTL, MFA enforcement,
   device binding, revocation, and privilege elevation. Privileged enterprise
   operations require an ELEVATED session (recent re-authentication). */

import { audit } from "../security/audit-log";
import { verifyPassword, getUser, findUserByEmail, markHardwareIdentityUsed, verifyMfaCode } from "./identity";

export interface Session {
  token: string;
  tenantId: string;
  userId: string;
  createdAt: number;
  expiresAt: number;
  deviceBinding: string | null;
  elevatedAt: number | null;
  revoked: boolean;
}

const sessions = new Map<string, Session>();

let seq = 0;

export const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8h
export const ELEVATION_TTL_MS = 15 * 60 * 1000; // privileged window

export class SessionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SessionError";
  }
}

export interface LoginContext {
  mfaCode?: string;
  deviceBinding?: string;
  hardwareCredentialId?: string;
}

/**
 * Authenticate a user. Enforces (in order): user exists + active, password,
   hardware identity when enrolled, MFA when enrolled. Returns a session.
 */
export async function login(tenantId: string, email: string, password: string, ctx: LoginContext = {}): Promise<Session> {
  const found = findUserByEmail(tenantId, email);
  if (!found || found.status !== "active") {
    audit("enterprise", "login:denied", { ok: false, detail: `${email}@${tenantId}` });
    throw new SessionError("invalid credentials or inactive account");
  }
  if (!(await verifyPassword(found.id, password))) {
    audit("enterprise", "login:bad-password", { ok: false, detail: `${email}@${tenantId}` });
    throw new SessionError("invalid credentials");
  }
  if (found.hardwareIdentity) {
    if (!ctx.hardwareCredentialId || ctx.hardwareCredentialId !== found.hardwareIdentity.credentialId) {
      audit("enterprise", "login:hw-required", { ok: false, detail: found.id });
      throw new SessionError("hardware identity required — present your security key");
    }
    markHardwareIdentityUsed(found.id);
  }
  if (found.mfaEnrolled) {
    // Real TOTP / recovery-code verification (P3): a length check is not MFA.
    if (!ctx.mfaCode || !(await verifyMfaCode(found.id, ctx.mfaCode))) {
      audit("enterprise", "login:mfa-required", { ok: false, detail: found.id });
      throw new SessionError("MFA code required");
    }
  }
  const now = Date.now();
  const session: Session = {
    token: await sessionToken(),
    tenantId,
    userId: found.id,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
    deviceBinding: ctx.deviceBinding ?? null,
    elevatedAt: null,
    revoked: false,
  };
  sessions.set(session.token, session);
  audit("enterprise", "login:success", { ok: true, detail: `${found.id} @ ${tenantId}` });
  return session;
}

async function sessionToken(): Promise<string> {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("") + `-${++seq}`;
}

export function validateSession(token: string): Session | null {
  const s = sessions.get(token);
  if (!s || s.revoked || s.expiresAt <= Date.now()) return null;
  const user = getUser(s.userId);
  if (!user || user.status !== "active") return null;
  return s;
}

/** Require an elevated (recently re-authenticated) session for privileged ops. */
export function requireElevated(token: string): Session {
  const s = validateSession(token);
  if (!s) throw new SessionError("no valid session");
  if (!s.elevatedAt || Date.now() - s.elevatedAt > ELEVATION_TTL_MS) {
    audit("enterprise", "session:elevation-required", { ok: false, detail: s.userId });
    throw new SessionError("privilege elevation required — re-authenticate");
  }
  return s;
}

export async function elevateSession(token: string, password: string): Promise<Session> {
  const s = validateSession(token);
  if (!s) throw new SessionError("no valid session");
  if (!(await verifyPassword(s.userId, password))) {
    audit("enterprise", "session:elevation-denied", { ok: false, detail: s.userId });
    throw new SessionError("elevation failed — bad credentials");
  }
  const updated = { ...s, elevatedAt: Date.now() };
  sessions.set(token, updated);
  audit("enterprise", "session:elevated", { ok: true, detail: s.userId });
  return updated;
}

export function revokeSession(token: string): boolean {
  const s = sessions.get(token);
  if (!s) return false;
  sessions.set(token, { ...s, revoked: true });
  audit("enterprise", "session:revoked", { ok: true, detail: s.userId });
  return true;
}

export function revokeAllForUser(userId: string): number {
  let n = 0;
  for (const [token, s] of sessions) {
    if (s.userId === userId && !s.revoked) {
      sessions.set(token, { ...s, revoked: true });
      n += 1;
    }
  }
  if (n > 0) audit("enterprise", "session:revoke-all", { ok: true, detail: `${userId} ×${n}` });
  return n;
}