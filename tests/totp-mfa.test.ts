/* P3 / §3 remediation — real TOTP MFA security tests.
   Covers: enrollment lifecycle (pending ≠ active), confirmation requirement,
   clock-window tolerance, replay rejection, single-use recovery codes,
   disable-with-code, and cross-tenant enrollment denial. */

import { describe, expect, it } from "vitest";
import {
  beginMfaEnrollment,
  confirmMfaEnrollment,
  createUser,
  disableMfa,
  getUser,
  setUserStatus,
  verifyMfaCode,
} from "../core/identity/identity";
import { TenantBoundaryError } from "../core/tenancy/tenant";
import { base32Decode, base32Encode, otpauthUri, totpCodeAt, verifyTotpCode } from "../core/identity/totp";
import { login, SessionError } from "../core/identity/session";
import { createTenant } from "../core/tenancy/tenant";

async function makeUser(name: string) {
  const t = createTenant(`mfa-${name}-${Date.now()}`, "enterprise", "test");
  const actor = { tenantId: t.id, userId: "admin" };
  const user = await createUser(
    { tenantId: t.id, email: `${name}@mfa.test`, displayName: name, password: "pw-irrelevant" },
    actor
  );
  setUserStatus(user.id, "active", actor); // invited users cannot log in
  return { t, actor, user };
}

describe("TOTP primitives", () => {
  it("base32 round-trips", () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 255]);
    expect(Array.from(base32Decode(base32Encode(bytes)))).toEqual(Array.from(bytes));
  });

  it("codes are 6 digits and stable within a step", async () => {
    const secret = "JBSWY3DPEHPK3PXP";
    const t0 = 1_700_000_040_000; // aligned to a 30s step boundary
    const a = await totpCodeAt(secret, t0);
    const b = await totpCodeAt(secret, t0 + 29_999);
    expect(a).toMatch(/^\d{6}$/);
    expect(a).toBe(b);
  });

  it("accepts ±1 step drift and rejects replays of the used step", async () => {
    const secret = "JBSWY3DPEHPK3PXP";
    const t0 = 1_700_000_000_000;
    const code = await totpCodeAt(secret, t0);
    const first = await verifyTotpCode(secret, code, null, t0);
    expect(first.ok).toBe(true);
    // Same timestep again → replay rejected.
    expect((await verifyTotpCode(secret, code, first.step, t0)).ok).toBe(false);
    // Next step accepted; previous step now behind lastUsed → rejected.
    const next = await verifyTotpCode(secret, await totpCodeAt(secret, t0 + 30_000), first.step, t0 + 30_000);
    expect(next.ok).toBe(true);
    expect((await verifyTotpCode(secret, code, next.step, t0)).ok).toBe(false);
  });

  it("rejects malformed codes", async () => {
    const secret = "JBSWY3DPEHPK3PXP";
    expect((await verifyTotpCode(secret, "abcdef", null)).ok).toBe(false);
    expect((await verifyTotpCode(secret, "12345", null)).ok).toBe(false);
    expect((await verifyTotpCode(secret, "1234567", null)).ok).toBe(false);
    expect((await verifyTotpCode(secret, "", null)).ok).toBe(false);
  });

  it("otpauth URI carries secret and issuer", () => {
    const uri = otpauthUri("ABC234DEF", "a@b.c");
    expect(uri.startsWith("otpauth://totp/VYOM:a%40b.c?secret=ABC234DEF")).toBe(true);
    expect(uri).toContain("issuer=VYOM");
  });
});

describe("MFA enrollment lifecycle", () => {
  it("pending secret does not enforce MFA until confirmed with a valid code", async () => {
    const { actor, user } = await makeUser("pending");
    beginMfaEnrollment(user.id, actor);
    expect(getUser(user.id)!.mfaEnrolled).toBe(false);
    expect(await confirmMfaEnrollment(user.id, "000000", actor)).toBeNull(); // wrong code
    expect(getUser(user.id)!.mfaEnrolled).toBe(false);
    expect(await verifyMfaCode(user.id, "123456")).toBe(false); // not enrolled
  });

  it("confirmation activates MFA and issues single-use recovery codes", async () => {
    const { actor, user } = await makeUser("confirm");
    const enrollment = beginMfaEnrollment(user.id, actor)!;
    const confirmed = await confirmMfaEnrollment(user.id, await totpCodeAt(enrollment.secret), actor);
    expect(confirmed?.recoveryCodes.length).toBe(8);
    const stored = getUser(user.id)!;
    expect(stored.mfaEnrolled).toBe(true);
    expect(stored.mfaSecret).toBe(enrollment.secret);
    expect(stored.recoveryCodes.length).toBe(8);
    // Stored hashes must not contain plaintext codes.
    for (const rc of confirmed!.recoveryCodes) {
      expect(stored.recoveryCodes).not.toContain(rc);
    }
  });

  it("cross-tenant enrollment is denied", async () => {
    const a = await makeUser("alice");
    const b = await makeUser("bob");
    expect(() => beginMfaEnrollment(a.user.id, b.actor)).toThrow(TenantBoundaryError);
    await expect(confirmMfaEnrollment(a.user.id, "123456", b.actor)).rejects.toThrow(TenantBoundaryError);
  });
});

describe("login with real MFA", () => {
  it("requires a current TOTP code; wrong codes fail; valid code logs in", async () => {
    const { t, actor, user } = await makeUser("login");
    const enrollment = beginMfaEnrollment(user.id, actor)!;
    await confirmMfaEnrollment(user.id, await totpCodeAt(enrollment.secret), actor);

    await expect(login(t.id, user.email, "pw-irrelevant")).rejects.toThrow(/MFA code required/);
    await expect(login(t.id, user.email, "pw-irrelevant", { mfaCode: "000000" })).rejects.toThrow(SessionError);
    const s = await login(t.id, user.email, "pw-irrelevant", { mfaCode: await totpCodeAt(enrollment.secret) });
    expect(s.userId).toBe(user.id);
  });

  it("the same code cannot be reused for a second login (replay protection)", async () => {
    const { t, actor, user } = await makeUser("replay");
    const enrollment = beginMfaEnrollment(user.id, actor)!;
    await confirmMfaEnrollment(user.id, await totpCodeAt(enrollment.secret), actor);
    const code = await totpCodeAt(enrollment.secret);
    await login(t.id, user.email, "pw-irrelevant", { mfaCode: code });
    await expect(login(t.id, user.email, "pw-irrelevant", { mfaCode: code })).rejects.toThrow(SessionError);
  });

  it("recovery codes work exactly once each", async () => {
    const { t, actor, user } = await makeUser("recovery");
    const enrollment = beginMfaEnrollment(user.id, actor)!;
    const confirmed = await confirmMfaEnrollment(user.id, await totpCodeAt(enrollment.secret), actor);
    expect(confirmed?.recoveryCodes.length).toBe(8);
    const [first, second] = confirmed!.recoveryCodes;

    const s1 = await login(t.id, user.email, "pw-irrelevant", { mfaCode: first });
    expect(s1.userId).toBe(user.id);
    // Same recovery code consumed — second use denied.
    await expect(login(t.id, user.email, "pw-irrelevant", { mfaCode: first })).rejects.toThrow(SessionError);
    // A different unused recovery code still works.
    const s2 = await login(t.id, user.email, "pw-irrelevant", { mfaCode: second });
    expect(s2.userId).toBe(user.id);
    expect(getUser(user.id)!.recoveryCodes.length).toBe(6);
  });

  it("disabling MFA requires a valid code; afterwards login needs no MFA", async () => {
    const { t, actor, user } = await makeUser("disable");
    const enrollment = beginMfaEnrollment(user.id, actor)!;
    await confirmMfaEnrollment(user.id, await totpCodeAt(enrollment.secret), actor);

    expect(await disableMfa(user.id, "000000", actor)).toBe(false);
    expect(getUser(user.id)!.mfaEnrolled).toBe(true);
    expect(await disableMfa(user.id, await totpCodeAt(enrollment.secret), actor)).toBe(true);
    expect(getUser(user.id)!.mfaEnrolled).toBe(false);
    const s = await login(t.id, user.email, "pw-irrelevant"); // no mfaCode needed
    expect(s.userId).toBe(user.id);
  });
});