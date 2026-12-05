/* Organization identity — users, roles, and hardware-backed identity
   architecture. Honesty note: the WebAuthn/hardware-identity records here
   model the credential lifecycle (registration, attestation level, last
   use); the actual browser/platform ceremony is performed by the platform
   authenticator and is documented in HIGH_SECURITY_ARCHITECTURE.md. */

import { audit } from "../security/audit-log";
import { sha256Hex } from "../security/vault";
import { enforceSameTenant, assertTenantActive, type DeploymentProfileName } from "../tenancy/tenant";
import { hashPassword, verifyPasswordHash } from "./password";
import { generateTotpSecret, otpauthUri, verifyTotpCode } from "./totp";

function persist(): void {
  void import("../enterprise/persistence").then((m) => m.schedulePersist());
}

export interface HardwareIdentityRecord {
  credentialId: string;
  algorithm: "ES256" | "RS256";
  attestation: "basic" | "none" | "enterprise";
  registeredAt: number;
  lastUsedAt: number | null;
}

export interface OrgUser {
  id: string;
  tenantId: string;
  email: string;
  displayName: string;
  status: "invited" | "active" | "suspended";
  roleIds: string[];
  passwordSalt: string;
  passwordHash: string;
  mfaEnrolled: boolean;
  /** Active TOTP secret (base32). Null until enrollment is confirmed. */
  mfaSecret: string | null;
  /** Secret awaiting confirmation by a valid code; not yet trusted. */
  pendingMfaSecret: string | null;
  /** SHA-256 hashes of unused single-use recovery codes. */
  recoveryCodes: string[];
  /** Most recent accepted TOTP timestep — replay rejection. */
  lastMfaStep: number | null;
  hardwareIdentity: HardwareIdentityRecord | null;
  isSuperAdmin: boolean;
  createdAt: number;
}

const users = new Map<string, OrgUser>();

let seq = 0;

export class ForbiddenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ForbiddenError";
  }
}

export async function createUser(
  input: { tenantId: string; email: string; displayName: string; password: string },
  actor: { tenantId: string; userId: string; user?: unknown }
): Promise<OrgUser> {
  enforceSameTenant(actor.tenantId, input.tenantId, "user:create");
  assertTenantActive(input.tenantId);
  if ([...users.values()].some((u) => u.tenantId === input.tenantId && u.email === input.email)) {
    throw new ForbiddenError(`email already exists in this organization`);
  }
  const { hash, saltHex } = await hashPassword(input.password);
  const user: OrgUser = {
    id: `usr-${Date.now().toString(36)}-${++seq}`,
    tenantId: input.tenantId,
    email: input.email,
    displayName: input.displayName,
    status: "invited",
    roleIds: [],
    passwordSalt: saltHex,
    passwordHash: hash,
    mfaEnrolled: false,
    mfaSecret: null,
    pendingMfaSecret: null,
    recoveryCodes: [],
    lastMfaStep: null,
    hardwareIdentity: null,
    isSuperAdmin: false,
    createdAt: Date.now(),
  };
  users.set(user.id, user);
  persist();
  audit("enterprise", "user:create", { ok: true, detail: `${input.email} in ${input.tenantId} by ${actor.userId}` });
  return user;
}

export async function verifyPassword(userId: string, password: string): Promise<boolean> {
  const user = users.get(userId);
  if (!user) return false;
  const { ok, needsRehash } = await verifyPasswordHash(password, user.passwordHash, user.passwordSalt);
  if (ok && needsRehash) {
    // Transparent upgrade: legacy salted-SHA-256 â†’ PBKDF2 on successful verify.
    const { hash, saltHex } = await hashPassword(password);
    users.set(userId, { ...user, passwordHash: hash, passwordSalt: saltHex });
  persist();
    audit("enterprise", "user:password-rehashed", { ok: true, detail: `${userId} legacyâ†’pbkdf2` });
  }
  return ok;
}

/** Change a password: requires the current one. Caller should revoke sessions. */
export async function changePassword(
  userId: string,
  currentPassword: string,
  newPassword: string,
  actor: { tenantId: string; userId: string; user?: unknown }
): Promise<boolean> {
  const user = users.get(userId);
  if (!user) return false;
  enforceSameTenant(actor.tenantId, user.tenantId, "user:password-change");
  const { ok } = await verifyPasswordHash(currentPassword, user.passwordHash, user.passwordSalt);
  if (!ok) {
    audit("enterprise", "user:password-change-denied", { ok: false, detail: `${userId} by ${actor.userId}` });
    return false;
  }
  const { hash, saltHex } = await hashPassword(newPassword);
  users.set(userId, { ...user, passwordHash: hash, passwordSalt: saltHex });
  persist();
  audit("enterprise", "user:password-changed", { ok: true, detail: `${userId} by ${actor.userId}` });
  return true;
}

export function getUser(userId: string): OrgUser | undefined {
  return users.get(userId);
}

/** Restore a persisted user record (persistence layer / migration import).
    Overwrites an existing record with the same id; caller owns validation. */
export function importUserRecord(user: OrgUser): void {
  users.set(user.id, user);
}

export function findUserByEmail(tenantId: string, email: string): OrgUser | undefined {
  return [...users.values()].find((u) => u.tenantId === tenantId && u.email === email);
}

export function listUsers(tenantId: string, actor: { tenantId: string; userId: string; user?: unknown }): OrgUser[] {
  enforceSameTenant(actor.tenantId, tenantId, "user:list");
  return [...users.values()].filter((u) => u.tenantId === tenantId).sort((a, b) => a.createdAt - b.createdAt);
}

/** All users across tenants — persistence-layer serialization only. */
export function listAllUsers(): OrgUser[] {
  return [...users.values()];
}

export function setUserStatus(userId: string, status: OrgUser["status"], actor: { tenantId: string; userId: string; user?: unknown }): OrgUser | null {
  const user = users.get(userId);
  if (!user) return null;
  enforceSameTenant(actor.tenantId, user.tenantId, "user:status");
  const updated = { ...user, status };
  users.set(userId, updated);
  persist();
  audit("enterprise", `user:${status}`, { ok: true, detail: `${userId} by ${actor.userId}` });
  return updated;
}

/* ---------------- MFA: real TOTP enrollment + verification (Â§3) ------------- */

export interface MfaEnrollment {
  /** base32 secret to enter into an authenticator app. */
  secret: string;
  /** otpauth:// URI for QR provisioning. */
  otpauth: string;
}

/**
 * Begin TOTP enrollment: generates a secret held as PENDING until a valid
 * code from it is presented (confirmMfaEnrollment). A pending secret never
 * enables the MFA requirement.
 */
export function beginMfaEnrollment(
  userId: string,
  actor: { tenantId: string; userId: string; user?: unknown }
): MfaEnrollment | null {
  const user = users.get(userId);
  if (!user) return null;
  enforceSameTenant(actor.tenantId, user.tenantId, "user:mfa-enroll");
  const secret = generateTotpSecret();
  users.set(userId, { ...user, pendingMfaSecret: secret });
  persist();
  audit("enterprise", "user:mfa-enroll-started", { ok: true, detail: `${userId} by ${actor.userId}` });
  return { secret, otpauth: otpauthUri(secret, user.email) };
}

const RECOVERY_CODE_COUNT = 8;

/**
 * Confirm pending enrollment with a code generated by the authenticator.
 * On success: MFA becomes ACTIVE, and single-use recovery codes are
 * returned ONCE (only SHA-256 hashes are stored).
 */
export async function confirmMfaEnrollment(
  userId: string,
  code: string,
  actor: { tenantId: string; userId: string; user?: unknown }
): Promise<{ recoveryCodes: string[] } | null> {
  const user = users.get(userId);
  if (!user) return null;
  enforceSameTenant(actor.tenantId, user.tenantId, "user:mfa-confirm");
  if (!user.pendingMfaSecret) return null;
  const check = await verifyTotpCode(user.pendingMfaSecret, code.trim(), null);
  if (!check.ok) {
    audit("enterprise", "user:mfa-confirm-denied", { ok: false, detail: `${userId} invalid code` });
    return null;
  }
  const { plain, hashes } = await generateRecoveryCodesAsync();
  users.set(userId, {
    ...user,
    mfaSecret: user.pendingMfaSecret,
    pendingMfaSecret: null,
    mfaEnrolled: true,
    recoveryCodes: hashes,
    // Confirmation is provisioning, not a factor use — do not consume the step.
    lastMfaStep: null,
  });
  persist();
  audit("enterprise", "user:mfa-enrolled", { ok: true, detail: `${userId} totp+recovery-codes by ${actor.userId}` });
  return { recoveryCodes: plain };
}

async function generateRecoveryCodesAsync(): Promise<{ plain: string[]; hashes: string[] }> {
  const plain: string[] = [];
  const hashes: string[] = [];
  for (let i = 0; i < RECOVERY_CODE_COUNT; i++) {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    const code = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    plain.push(code);
    hashes.push(await sha256Hex(normalizeMfaCode(code)));
  }
  return { plain, hashes };
}

/** Shared normalization so generation and verification hash identically. */
function normalizeMfaCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[\s-]/g, "");
}

/** Disable MFA — requires a currently valid TOTP or recovery code. */
export async function disableMfa(
  userId: string,
  code: string,
  actor: { tenantId: string; userId: string; user?: unknown }
): Promise<boolean> {
  const user = users.get(userId);
  if (!user) return false;
  enforceSameTenant(actor.tenantId, user.tenantId, "user:mfa-disable");
  if (!(await verifyMfaCode(userId, code))) {
    audit("enterprise", "user:mfa-disable-denied", { ok: false, detail: `${userId} invalid code` });
    return false;
  }
  users.set(userId, {
    ...user,
    mfaEnrolled: false,
    mfaSecret: null,
    pendingMfaSecret: null,
    recoveryCodes: [],
    lastMfaStep: null,
  });
  persist();
  audit("enterprise", "user:mfa-disabled", { ok: true, detail: `${userId} by ${actor.userId}` });
  return true;
}

/**
 * Verify an MFA factor during login/elevation. Accepts either a current
 * TOTP code (Â±1 step, replay-protected) or an unused recovery code
 * (single-use — consumed on success). Normalizes input defensively.
 */
export async function verifyMfaCode(userId: string, rawCode: string): Promise<boolean> {
  const user = users.get(userId);
  if (!user || !user.mfaEnrolled) return false;
  const code = normalizeMfaCode(rawCode);
  if (!code) return false;
  if (/^\d{6}$/.test(code)) {
    if (!user.mfaSecret) return false;
    const check = await verifyTotpCode(user.mfaSecret, code, user.lastMfaStep);
    if (!check.ok) return false;
    users.set(userId, { ...user, lastMfaStep: check.step });
  persist();
    return true;
  }
  // Recovery code path (single-use)
  if (user.recoveryCodes.length === 0) return false;
  const hash = await sha256Hex(code);
  if (!user.recoveryCodes.includes(hash)) return false;
  users.set(userId, { ...user, recoveryCodes: user.recoveryCodes.filter((h) => h !== hash) });
  persist();
  audit("enterprise", "login:mfa-recovery-code-used", { ok: true, detail: `${userId} remaining=${user.recoveryCodes.length - 1}` });
  return true;
}

/**
 * Register a hardware-backed identity credential (security key / platform
 * authenticator). The ceremony itself runs on the platform; VYOM stores the
 * verified result. High-security profiles can REQUIRE this for login.
 */
export function registerHardwareIdentity(
  userId: string,
  record: { credentialId: string; algorithm: HardwareIdentityRecord["algorithm"]; attestation: HardwareIdentityRecord["attestation"] },
  actor: { tenantId: string; userId: string; user?: unknown }
): OrgUser | null {
  const user = users.get(userId);
  if (!user) return null;
  enforceSameTenant(actor.tenantId, user.tenantId, "user:hw-register");
  const updated: OrgUser = {
    ...user,
    hardwareIdentity: { ...record, registeredAt: Date.now(), lastUsedAt: null },
  };
  users.set(userId, updated);
  persist();
  audit("enterprise", "user:hw-identity-registered", { ok: true, detail: `${userId} ${record.algorithm}/${record.attestation} by ${actor.userId}` });
  return updated;
}

export function markHardwareIdentityUsed(userId: string): void {
  const user = users.get(userId);
  if (user?.hardwareIdentity) {
    users.set(userId, { ...user, hardwareIdentity: { ...user.hardwareIdentity, lastUsedAt: Date.now() } });
  }
}

export function setSuperAdmin(userId: string, value: boolean, by: string): OrgUser | null {
  const user = users.get(userId);
  if (!user) return null;
  const updated = { ...user, isSuperAdmin: value };
  users.set(userId, updated);
  persist();
  audit("enterprise", value ? "user:super-admin-granted" : "user:super-admin-revoked", { ok: true, detail: `${userId} by ${by}` });
  return updated;
}

export type { DeploymentProfileName };
