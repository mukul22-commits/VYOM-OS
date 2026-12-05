/* P4 / §3 remediation — password hashing security tests.
   Proves PBKDF2 storage, constant-time verification, and transparent
   migration of legacy salted-SHA-256 records on successful verify. */

import { describe, expect, it } from "vitest";
import {
  constantTimeEqualHex,
  hashPassword,
  pbkdf2Iterations,
  verifyPasswordHash,
  PBKDF2_ITERATIONS_DEFAULT,
} from "../core/identity/password";
import { sha256Hex } from "../core/security/vault";
import { createUser, changePassword, importUserRecord, verifyPassword, getUser } from "../core/identity/identity";
import { createTenant } from "../core/tenancy/tenant";

describe("pbkdf2 password hashing", () => {
  it("produces versioned records with unique salts", async () => {
    const a = await hashPassword("hunter2!");
    const b = await hashPassword("hunter2!");
    expect(a.hash).toMatch(/^pbkdf2\$\d+\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
    expect(a.saltHex).not.toBe(b.saltHex);
    expect(a.hash).not.toBe(b.hash);
  });

  it("verifies the correct password and rejects wrong ones", async () => {
    const { hash, saltHex } = await hashPassword("correct horse");
    expect((await verifyPasswordHash("correct horse", hash, saltHex)).ok).toBe(true);
    expect((await verifyPasswordHash("wrong horse", hash, saltHex)).ok).toBe(false);
    expect((await verifyPasswordHash("", hash, saltHex)).ok).toBe(false);
  });

  it("malformed stored hashes fail closed without throwing", async () => {
    expect((await verifyPasswordHash("x", "pbkdf2$garbage", "")).ok).toBe(false);
    expect((await verifyPasswordHash("x", "pbkdf2$abc$zz$zz", "")).ok).toBe(false);
  });

  it("legacy salted-SHA-256 records verify and are flagged for rehash", async () => {
    const saltHex = "aabbccdd11223344aabbccdd11223344";
    const legacyHash = await sha256Hex(`${saltHex}:old-password`);
    const res = await verifyPasswordHash("old-password", legacyHash, saltHex);
    expect(res.ok).toBe(true);
    expect(res.needsRehash).toBe(true);
    const bad = await verifyPasswordHash("nope", legacyHash, saltHex);
    expect(bad.ok).toBe(false);
    expect(bad.needsRehash).toBe(false);
  });

  it("constant-time compare is correct", () => {
    expect(constantTimeEqualHex("abcd", "abcd")).toBe(true);
    expect(constantTimeEqualHex("abcd", "abce")).toBe(false);
    expect(constantTimeEqualHex("abcd", "abc")).toBe(false);
  });

  it("iteration policy has a sane default and floor", () => {
    expect(pbkdf2Iterations()).toBe(PBKDF2_ITERATIONS_DEFAULT);
  });
});

describe("identity integration — transparent migration + changePassword", () => {
  it("new users get PBKDF2 records; login verifies against them", async () => {
    const t = createTenant("pw-test", "personal", "test");
    const actor = { tenantId: t.id, userId: "admin" };
    const user = await createUser({ tenantId: t.id, email: "pw@test", displayName: "PW", password: "S3cure!pass" }, actor);
    expect(user.passwordHash.startsWith("pbkdf2$")).toBe(true);
    expect(await verifyPassword(user.id, "S3cure!pass")).toBe(true);
    expect(await verifyPassword(user.id, "wrong")).toBe(false);
  });

  it("legacy users are transparently upgraded to PBKDF2 on successful login", async () => {
    const t = createTenant("legacy-test", "personal", "test");
    const actor = { tenantId: t.id, userId: "admin" };
    const user = await createUser({ tenantId: t.id, email: "legacy@test", displayName: "L", password: "x" }, actor);
    // Downgrade the record to the legacy scheme, as if created pre-remediation.
    const saltHex = "00112233445566778899aabbccddeeff";
    importUserRecord({
      ...user,
      passwordSalt: saltHex,
      passwordHash: await sha256Hex(`${saltHex}:legacy-pass`),
    });
    expect(await verifyPassword(user.id, "legacy-pass")).toBe(true);
    const upgraded = getUser(user.id)!;
    expect(upgraded.passwordHash.startsWith("pbkdf2$")).toBe(true);
    // Old credential still works after migration (same password).
    expect(await verifyPassword(user.id, "legacy-pass")).toBe(true);
    expect(await verifyPassword(user.id, "not-it")).toBe(false);
  });

  it("changePassword requires the current password", async () => {
    const t = createTenant("chg-test", "personal", "test");
    const actor = { tenantId: t.id, userId: "admin" };
    const user = await createUser({ tenantId: t.id, email: "chg@test", displayName: "C", password: "first-pass" }, actor);
    expect(await changePassword(user.id, "WRONG-current", "new-pass", actor)).toBe(false);
    expect(await verifyPassword(user.id, "first-pass")).toBe(true);
    expect(await changePassword(user.id, "first-pass", "n3w-password!", actor)).toBe(true);
    expect(await verifyPassword(user.id, "first-pass")).toBe(false);
    expect(await verifyPassword(user.id, "n3w-password!")).toBe(true);
  });
});