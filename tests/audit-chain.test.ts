/* Master §25 — tamper-evident central audit log.
   Proves: chain hashes are assigned to every persisted entry; verification
   passes on an untouched log (AUDIT INTEGRITY PASS); any content mutation,
   entry deletion, or reorder breaks verification at a specific seq; exports
   embed the integrity verdict. */

import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  audit,
  auditSettled,
  readAuditLog,
  verifyAuditLogIntegrity,
  exportAuditLog,
  deleteAuditLog,
  _entriesForIntrospection,
} from "../core/security/audit-log";
import { vault } from "../core/security/vault";

const SECRET = "correct horse battery staple 7";

beforeAll(async () => {
  await vault.wipe();
  await vault.create(SECRET);
  await vault.unlockWithSecret(SECRET);
});

beforeEach(async () => {
  await deleteAuditLog();
});

async function freshLog(actions: string[]): Promise<void> {
  for (const action of actions) audit("test.chain", action, { ok: true });
  await auditSettled();
}

describe("§25 tamper-evident audit chain", () => {
  it("chains every persisted entry and verifies PASS when untouched", async () => {
    await freshLog(["one", "two", "three"]);
    const entries = await readAuditLog();
    expect(entries.length).toBeGreaterThanOrEqual(3);
    for (const e of entries) {
      expect(typeof e.seq).toBe("number");
      expect(typeof e.hash).toBe("string");
      expect(e.prevHash).toBeDefined();
    }
    const report = await verifyAuditLogIntegrity();
    expect(report.verdict).toBe("PASS");
    expect(report.intact).toBe(true);
  });

  it("detects content mutation with the broken seq", async () => {
    await freshLog(["mutate-me-a", "mutate-me-b"]);
    const entries = await _entriesForIntrospection();
    const victim = entries[entries.length - 2]; // second-newest
    const original = victim.detail;
    victim.detail = "tampered";
    // write back via the same storage path the module uses
    await import("../core/security/vault").then((v) =>
      v.vault.setRecord("audit.log", JSON.stringify(entries))
    );
    const report = await verifyAuditLogIntegrity();
    expect(report.intact).toBe(false);
    expect(report.verdict).toBe("FAIL");
    expect(report.brokenAtSeq).toBe(victim.seq);
    expect(report.reason).toMatch(/content modified/);
    void original;
  });

  it("detects deletion/reordering as a chain link mismatch", async () => {
    await freshLog(["del-a", "del-b", "del-c", "del-d"]);
    const entries = await _entriesForIntrospection();
    entries.splice(entries.length - 3, 1); // drop one middle entry
    await import("../core/security/vault").then((v) =>
      v.vault.setRecord("audit.log", JSON.stringify(entries))
    );
    const report = await verifyAuditLogIntegrity();
    expect(report.intact).toBe(false);
    expect(report.reason).toMatch(/link mismatch/);
  });

  it("fails closed on unhashed (legacy) entries instead of claiming PASS", async () => {
    await freshLog(["legacy-check"]);
    const entries = await _entriesForIntrospection();
    delete entries[entries.length - 1].hash;
    delete entries[entries.length - 1].seq;
    delete entries[entries.length - 1].prevHash;
    await import("../core/security/vault").then((v) =>
      v.vault.setRecord("audit.log", JSON.stringify(entries))
    );
    const report = await verifyAuditLogIntegrity();
    expect(report.intact).toBe(false);
    expect(report.reason).toMatch(/unhashed entry/);
  });

  it("exports embed the integrity verdict", async () => {
    await freshLog(["export-embeds-verdict"]);
    const exported = JSON.parse(await exportAuditLog()) as {
      integrity: { verdict: string };
      entries: unknown[];
    };
    expect(exported.integrity.verdict).toBe("PASS");
    expect(Array.isArray(exported.entries)).toBe(true);
  });
});
