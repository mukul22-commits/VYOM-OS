/* Phase 17 — enterprise. Tenant isolation (hard boundary), RBAC decisions,
   deployment profile gates, session security (TTL, MFA, hardware identity,
   elevation), device fleet lifecycle, tamper-evident audit chain, compliance
   export, and dashboard aggregation. */

import { describe, expect, it, beforeAll } from "vitest";
import { vault } from "../core/security/vault";
import { createTenant, enforceSameTenant, getTenant, listTenants, setTenantStatus, TenantBoundaryError } from "../core/tenancy/tenant";
import { assertProfileAllows, checkPermission, createRole, provisionTenantRoles, ProfileRestrictionError, PROFILES } from "../core/identity/policies";
import { createUser, beginMfaEnrollment, confirmMfaEnrollment, getUser, listUsers, registerHardwareIdentity, setSuperAdmin, setUserStatus, verifyPassword } from "../core/identity/identity";
import { totpCodeAt } from "../core/identity/totp";
import { elevateSession, login, requireElevated, revokeAllForUser, revokeSession, SessionError, validateSession } from "../core/identity/session";
import { appendChainEntry, buildComplianceBundle, dashboardStats, enrollDevice, listDevices, setDeviceStatus, setOrgConfig, verifyAuditChain, wipeDevice, withTenantMetadata, type Actor } from "../core/enterprise/dashboard";

const SECRET = "enterprise test secret 17";

beforeAll(async () => {
  await vault.wipe();
  await vault.create(SECRET);
});

async function makeOrg(name: string): Promise<{ tenantId: string; adminId: string; actor: Actor }> {
  const tenant = createTenant(name, "enterprise", "test");
  provisionTenantRoles(tenant.id);
  const email = `admin@${name.replace(/\s+/g, "")}.test`;
  const admin = await createUser({ tenantId: tenant.id, email, displayName: "Admin", password: SECRET }, { tenantId: tenant.id, userId: "bootstrap" });
  setSuperAdmin(admin.id, true, "bootstrap");
  setUserStatus(admin.id, "active", { tenantId: tenant.id, userId: admin.id, user: { roleIds: [], isSuperAdmin: true } });
  return { tenantId: tenant.id, adminId: admin.id, actor: { tenantId: tenant.id, userId: admin.id, user: { roleIds: [], isSuperAdmin: true } } };
}

describe("tenancy", () => {
  it("creates tenants and lists them in order", () => {
    const t = createTenant(`org-${Date.now()}`, "personal", "test");
    expect(getTenant(t.id)?.profile).toBe("personal");
    const ids = listTenants().map((x) => x.id);
    expect(ids.indexOf(t.id)).toBeGreaterThanOrEqual(0);
  });

  it("enforces the tenant boundary hard — mismatch throws AND is the only path", () => {
    expect(() => enforceSameTenant("tnt-a", "tnt-b", "op")).toThrow(TenantBoundaryError);
    expect(() => enforceSameTenant("tnt-a", "tnt-a", "op")).not.toThrow();
  });

  it("suspended tenants are rejected by assertTenantActive", async () => {
    const { tenantId } = await makeOrg(`susp-${Date.now()}`);
    setTenantStatus(tenantId, "suspended", "test");
    expect(() => enforceSameTenant(tenantId, tenantId, "op")).not.toThrow(); // boundary ok…
    // …but active-check is separate and fails
    const { assertTenantActive } = await import("../core/tenancy/tenant");
    expect(() => assertTenantActive(tenantId)).toThrow(/suspended/);
  });
});

describe("RBAC", () => {
  it("provisions built-in roles per tenant with correct permission sets", async () => {
    const roles = provisionTenantRoles(`rbac-${Date.now()}`);
    const admin = roles.find((r) => r.name === "Org Admin")!;
    const analyst = roles.find((r) => r.name === "Security Analyst")!;
    expect(admin.permissions).toContain("policy.write");
    expect(analyst.permissions).toContain("audit.read");
    expect(analyst.permissions).not.toContain("user.write");
  });

  it("super-admin passes everything; regular users need a role with the permission", async () => {
    const org = await makeOrg(`perm-${Date.now()}`);
    const admin = getUser(org.adminId)!;
    expect(() => checkPermission({ ...admin }, "config.write", org.tenantId)).not.toThrow();

    const analystRole = createRole("Viewer", ["audit.read"], org.actor);
    const viewer = await createUser({ tenantId: org.tenantId, email: `v${Date.now()}@x.test`, displayName: "V", password: SECRET }, org.actor);
    const updated = getUser(viewer.id)!;
    updated.roleIds.push(analystRole.id);
    expect(() => checkPermission({ tenantId: org.tenantId, roleIds: [analystRole.id], isSuperAdmin: false }, "audit.read", org.tenantId)).not.toThrow();
    expect(() => checkPermission({ tenantId: org.tenantId, roleIds: [analystRole.id], isSuperAdmin: false }, "user.write", org.tenantId)).toThrow(/missing permission 'user.write'/);
  });

  it("roles from another tenant never grant permissions", async () => {
    const orgA = await makeOrg(`ra-${Date.now()}`);
    const orgB = await makeOrg(`rb-${Date.now()}`);
    const roleB = createRole("Cross", ["config.write"], orgB.actor);
    expect(() => checkPermission({ tenantId: orgA.tenantId, roleIds: [roleB.id], isSuperAdmin: false }, "config.write", orgA.tenantId)).toThrow();
  });
});

describe("deployment profiles", () => {
  it("high-security forbids cloud providers, third-party apps, unsigned updates, telemetry", () => {
    expect(() => assertProfileAllows("high-security", "cloud-provider")).toThrow(ProfileRestrictionError);
    expect(() => assertProfileAllows("high-security", "third-party-app")).toThrow(ProfileRestrictionError);
    expect(() => assertProfileAllows("high-security", "unsigned-update")).toThrow(ProfileRestrictionError);
    expect(() => assertProfileAllows("high-security", "telemetry-export")).toThrow(ProfileRestrictionError);
  });

  it("personal allows everything; enterprise requires signed updates but allows cloud", () => {
    expect(() => assertProfileAllows("personal", "cloud-provider")).not.toThrow();
    expect(() => assertProfileAllows("personal", "unsigned-update")).not.toThrow();
    expect(() => assertProfileAllows("enterprise", "cloud-provider")).not.toThrow();
    expect(() => assertProfileAllows("enterprise", "unsigned-update")).toThrow(ProfileRestrictionError);
    expect(PROFILES["high-security"].requireHardwareIdentity).toBe(true);
  });
});

describe("identity & sessions", () => {
  it("passwords are salted+hashed; verification works and fails closed", async () => {
    const org = await makeOrg(`sess-${Date.now()}`);
    const u = getUser(org.adminId)!;
    expect(u.passwordHash).not.toContain(SECRET);
    expect(await verifyPassword(u.id, SECRET)).toBe(true);
    expect(await verifyPassword(u.id, "wrong")).toBe(false);
  });

  it("login enforces account status, then password, then MFA when enrolled", async () => {
    const org = await makeOrg(`login-${Date.now()}`);
    const admin = getUser(org.adminId)!;
    await expect(login(org.tenantId, admin.email, "wrong-password")).rejects.toThrow(SessionError);

    const enrollment = beginMfaEnrollment(admin.id, org.actor)!;
    // Pending secret does NOT yet enforce MFA...
    const preConfirm = await login(org.tenantId, admin.email, SECRET);
    expect(validateSession(preConfirm.token)?.userId).toBe(admin.id);
    revokeSession(preConfirm.token);
    // ...and confirmation requires a valid code from the secret.
    expect(await confirmMfaEnrollment(admin.id, "000000", org.actor)).toBeNull();
    const code = await totpCodeAt(enrollment.secret);
    const confirmed = await confirmMfaEnrollment(admin.id, code, org.actor);
    expect(confirmed?.recoveryCodes.length).toBe(8);

    await expect(login(org.tenantId, admin.email, SECRET)).rejects.toThrow(/MFA code required/);
    await expect(login(org.tenantId, admin.email, SECRET, { mfaCode: "000000" })).rejects.toThrow(SessionError);
    const s = await login(org.tenantId, admin.email, SECRET, { mfaCode: await totpCodeAt(enrollment.secret) });
    expect(validateSession(s.token)?.userId).toBe(admin.id);
  });

  it("hardware identity enrollment makes login require the credential", async () => {
    const org = await makeOrg(`hw-${Date.now()}`);
    const admin = getUser(org.adminId)!;
    registerHardwareIdentity(admin.id, { credentialId: "cred-xyz", algorithm: "ES256", attestation: "enterprise" }, org.actor);
    await expect(login(org.tenantId, admin.email, SECRET)).rejects.toThrow(/hardware identity required/);
    await expect(login(org.tenantId, admin.email, SECRET, { hardwareCredentialId: "cred-wrong" })).rejects.toThrow(SessionError);
    const s = await login(org.tenantId, admin.email, SECRET, { hardwareCredentialId: "cred-xyz" });
    expect(s.userId).toBe(admin.id);
  });

  it("privileged operations require elevation; elevation requires re-auth", async () => {
    const org = await makeOrg(`elev-${Date.now()}`);
    const admin = getUser(org.adminId)!;
    const s = await login(org.tenantId, admin.email, SECRET);
    expect(() => requireElevated(s.token)).toThrow(/elevation required/);
    await expect(elevateSession(s.token, "bad")).rejects.toThrow(SessionError);
    const elevated = await elevateSession(s.token, SECRET);
    expect(requireElevated(elevated.token).userId).toBe(admin.id);
  });

  it("revocation is immediate — single session and revoke-all", async () => {
    const org = await makeOrg(`revoke-${Date.now()}`);
    const admin = getUser(org.adminId)!;
    const s1 = await login(org.tenantId, admin.email, SECRET);
    const s2 = await login(org.tenantId, admin.email, SECRET);
    revokeSession(s1.token);
    expect(validateSession(s1.token)).toBeNull();
    expect(validateSession(s2.token)).not.toBeNull();
    expect(revokeAllForUser(admin.id)).toBe(1);
    expect(validateSession(s2.token)).toBeNull();
  });

  it("suspending a user invalidates their live sessions", async () => {
    const org = await makeOrg(`suspend-${Date.now()}`);
    const admin = getUser(org.adminId)!;
    const s = await login(org.tenantId, admin.email, SECRET);
    setUserStatus(admin.id, "suspended", org.actor);
    expect(validateSession(s.token)).toBeNull();
  });
});

describe("device fleet", () => {
  it("enrolls, blocks, and wipes devices within the tenant", async () => {
    const org = await makeOrg(`fleet-${Date.now()}`);
    const d = enrollDevice(org.tenantId, "Kiosk-1", "linux", org.actor);
    expect(listDevices(org.tenantId, org.actor).some((x) => x.id === d.id)).toBe(true);
    expect(setDeviceStatus(d.id, "blocked", org.actor)?.status).toBe("blocked");
    expect(wipeDevice(d.id, org.actor)?.status).toBe("wiped");
  });

  it("cross-tenant device operations are denied", async () => {
    const orgA = await makeOrg(`fa-${Date.now()}`);
    const orgB = await makeOrg(`fb-${Date.now()}`);
    const d = enrollDevice(orgA.tenantId, "A-device", "windows", orgA.actor);
    expect(() => setDeviceStatus(d.id, "blocked", orgB.actor)).toThrow(TenantBoundaryError);
  });
});

describe("tamper-evident audit chain", () => {
  it("verifies intact chains and detects any modification", async () => {
    const org = await makeOrg(`chain-${Date.now()}`);
    await appendChainEntry(org.tenantId, "e1", "first");
    await appendChainEntry(org.tenantId, "e2", "second");
    const good = await verifyAuditChain(org.tenantId);
    expect(good.intact).toBe(true);
    expect(good.length).toBe(2);

    // simulate tampering by rewriting history through the introspection accessor
    const mod = await import("../core/enterprise/dashboard");
    const chains = mod._chainsForIntrospection();
    const chain = chains.get(org.tenantId)!;
    chain[0].detail = "TAMPERED";
    const bad = await verifyAuditChain(org.tenantId);
    expect(bad.intact).toBe(false);
    expect(bad.brokenAtSeq).toBe(1);
  });
});

describe("compliance export & dashboard", () => {
  it("builds a complete bundle with real tenant metadata and policy", async () => {
    const org = await makeOrg(`exp-${Date.now()}`);
    enrollDevice(org.tenantId, "Laptop", "macos", org.actor);
    await appendChainEntry(org.tenantId, "export:test", "pre-export event");
    const raw = await buildComplianceBundle(org.tenantId, org.actor);
    const bundle = withTenantMetadata(raw, getTenant(org.tenantId)!);
    expect(bundle.format).toBe("vyom-compliance-export");
    expect(bundle.tenant.profile).toBe("enterprise");
    expect(bundle.profilePolicy.requireMfa).toBe(true);
    expect(bundle.users.some((u) => u.email.includes("@"))).toBe(true);
    expect(bundle.devices).toHaveLength(1);
    expect(bundle.auditChainIntact).toBe(true);
  });

  it("dashboard aggregates honest stats including MFA coverage", async () => {
    const org = await makeOrg(`dash-${Date.now()}`);
    const enrollment = beginMfaEnrollment(org.adminId, org.actor)!;
    expect(await confirmMfaEnrollment(org.adminId, await totpCodeAt(enrollment.secret), org.actor)).not.toBeNull();
    const stats = await dashboardStats(org.tenantId, org.actor);
    expect(stats.totalUsers).toBe(1);
    expect(stats.mfaCoveragePct).toBe(100);
    expect(stats.auditIntact).toBe(true);
    expect(stats.devicesEnrolled).toBe(0);
  });

  it("exports without authorization context are refused", async () => {
    const org = await makeOrg(`noauth-${Date.now()}`);
    await expect(buildComplianceBundle(org.tenantId, { tenantId: org.tenantId, userId: org.adminId })).rejects.toThrow(/no authorization context/);
  });
});