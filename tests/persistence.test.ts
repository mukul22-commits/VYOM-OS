/* P5 / §22 remediation — persistence + restart recovery tests.
   Uses vi.resetModules() so each scenario runs against genuinely FRESH module
   registries — a true "process restart" simulation. Proves:
   - state written before a crash is fully restored after
   - audit chains verify intact post-reload
   - tenant isolation survives restart (A cannot see B, enforced server-side)
   - corrupt snapshots are rejected fail-closed (never half-trusted)
   - future schema versions are refused */

import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { MemoryPersistence } from "../core/enterprise/persistence";

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.resetModules();
  vi.restoreAllMocks();
});

async function freshModules() {
  const [tenantMod, identityMod, dashboardMod, persistenceMod, sessionMod, totpMod] = await Promise.all([
    import("../core/tenancy/tenant"),
    import("../core/identity/identity"),
    import("../core/enterprise/dashboard"),
    import("../core/enterprise/persistence"),
    import("../core/identity/session"),
    import("../core/identity/totp"),
  ]);
  return {
    ...tenantMod,
    ...identityMod,
    ...dashboardMod,
    ...persistenceMod,
    login: sessionMod.login,
    totpCodeAt: totpMod.totpCodeAt,
  };
}

describe("enterprise persistence & restart recovery", () => {
  it("state created in one 'process' is fully restored in the next", async () => {
    const shared = new MemoryPersistence(); // survives the simulated restart
    // ---- process 1: create org state ----
    let m = await freshModules();
    await m.initEnterprisePersistence(shared);
    const tenant = m.createTenant("Acme", "enterprise", "admin");
    const actor = { tenantId: tenant.id, userId: "admin", user: { roleIds: ["admin"], isSuperAdmin: true } };
    const user = await m.createUser(
      { tenantId: tenant.id, email: "root@acme.test", displayName: "Root", password: "S3cure-pass!" },
      actor
    );
    m.setUserStatus(user.id, "active", actor);
    const enrollment = m.beginMfaEnrollment(user.id, actor)!;
    await m.confirmMfaEnrollment(user.id, await m.totpCodeAt(enrollment.secret), actor);
    m.enrollDevice(tenant.id, "Ops Laptop", "windows", actor);
    await m.appendChainEntry(tenant.id, "test:event", "hello chain");
    expect(await m.persistEnterpriseState()).toBe(true);

    // ---- process 2: fresh registries, restore from store ----
    vi.resetModules();
    m = await freshModules();
    const result = await m.initEnterprisePersistence(shared);
    expect(result.restored).toBe(true);
    expect(result.counts.tenants).toBe(1);
    expect(result.counts.users).toBe(1);
    expect(result.counts.devices).toBe(1);
    expect(result.counts.chainEntries).toBeGreaterThanOrEqual(1);

    const restoredTenant = m.getTenant(tenant.id)!;
    expect(restoredTenant.name).toBe("Acme");
    const restoredUser = m.getUser(user.id)!;
    expect(restoredUser.email).toBe("root@acme.test");
    expect(restoredUser.mfaEnrolled).toBe(true);
    // Password verification works against the restored PBKDF2 record.
    expect(await m.verifyPassword(user.id, "S3cure-pass!")).toBe(true);
    // Audit chain verifies intact after reload.
    const chainCheck = await m.verifyAuditChain(tenant.id);
    expect(chainCheck.intact).toBe(true);
    expect(chainCheck.length).toBeGreaterThanOrEqual(1);
  });

  it("login works after restart and tenant isolation survives the reload", async () => {
    // Store lives OUTSIDE module registries so both "processes" share it.
    const shared = new MemoryPersistence();

    // ---- process 1: two tenants, one user each ----
    let m = await freshModules();
    await m.initEnterprisePersistence(shared);
    const tA = m.createTenant("Tenant A", "personal", "x");
    const tB = m.createTenant("Tenant B", "personal", "x");
    const adminA = { tenantId: tA.id, userId: "a-admin" };
    const uA = await m.createUser({ tenantId: tA.id, email: "a@ta.test", displayName: "A", password: "pw-a-111" }, adminA);
    const uB = await m.createUser({ tenantId: tB.id, email: "b@tb.test", displayName: "B", password: "pw-b-222" }, { tenantId: tB.id, userId: "b-admin" });
    m.setUserStatus(uA.id, "active", adminA);
    m.setUserStatus(uB.id, "active", { tenantId: tB.id, userId: "b-admin" });
    expect(await m.persistEnterpriseState()).toBe(true);

    // ---- process 2: restore; isolation must still be server-enforced ----
    vi.resetModules();
    m = await freshModules();
    await m.initEnterprisePersistence(shared);
    // Tenant A actor cannot list tenant B users (cross-tenant denial persists).
    expect(() => m.listUsers(tB.id, adminA)).toThrow();
    // Each tenant still sees exactly its own user.
    expect(m.listUsers(tA.id, adminA).map((u) => u.email)).toEqual(["a@ta.test"]);
    // Login against restored credentials works per-tenant.
    const session = await m.login(tA.id, "a@ta.test", "pw-a-111");
    expect(session.userId).toBe(uA.id);
  });

  it("corrupt snapshots are rejected fail-closed instead of half-restored", async () => {
    const badPort: MemoryPersistence = new (class extends MemoryPersistence {
      async load(): Promise<string | null> {
        return "{ this is not json";
      }
    })();
    const m = await freshModules();
    const result = await m.initEnterprisePersistence(badPort);
    expect(result.restored).toBe(false);
    expect(m.listTenants()).toHaveLength(0); // nothing half-trusted
  });

  it("future schema versions are refused", async () => {
    const futurePort: MemoryPersistence = new (class extends MemoryPersistence {
      async load(): Promise<string | null> {
        return JSON.stringify({
          schemaVersion: 999,
          savedAt: Date.now(),
          tenants: [{ id: "tnt-x", name: "Evil", profile: "personal", status: "active", createdAt: 1 }],
        });
      }
    })();
    const m = await freshModules();
    const result = await m.initEnterprisePersistence(futurePort);
    expect(result.restored).toBe(false);
    expect(m.getTenant("tnt-x")).toBeUndefined();
  });

  it("auto-persist fires after mutations once initialized", async () => {
    vi.useFakeTimers();
    try {
      const m = await freshModules();
      const port = new MemoryPersistence();
      await m.initEnterprisePersistence(port);
      m.createTenant("AutoPersist", "personal", "x");
      expect(await port.load("enterprise-state")).toBeNull(); // debounced, not yet written
      await vi.advanceTimersByTimeAsync(400);
      const stored = await port.load("enterprise-state");
      expect(stored).not.toBeNull();
      expect(stored).toContain("AutoPersist");
    } finally {
      vi.useRealTimers();
    }
  });
});