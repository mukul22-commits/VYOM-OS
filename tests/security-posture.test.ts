/* Master §30-31 — security self-test & posture score.
   Proves: healthy system scores high with PASS components; an audit-chain
   failure drags the score down and is named in the summary; unknown/empty
   states never silently score as perfect. */

import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { runSecuritySelfTest } from "../core/security/posture";
import { audit, auditSettled, deleteAuditLog } from "../core/security/audit-log";
import { enterLockdown, resetLockdownForTests } from "../core/security/lockdown";
import { vault } from "../core/security/vault";
import { resetCloudProcessingPolicyForTests } from "../core/ai/privacy";

const SECRET = "correct horse battery staple 7";

beforeAll(async () => {
  await vault.wipe();
  await vault.create(SECRET);
  await vault.unlockWithSecret(SECRET);
});

beforeEach(async () => {
  resetLockdownForTests();
  resetCloudProcessingPolicyForTests();
  // Drain any in-flight audit writes from earlier tests BEFORE deleting,
  // otherwise a straggler write can resurrect the log after cleanup.
  await auditSettled();
  await deleteAuditLog();
});

describe("§30-31 security posture", () => {
  it("reports high score when all evaluated components are healthy", async () => {
    audit("posture.test", "seed-entry");
    await auditSettled();
    const report = await runSecuritySelfTest();
    expect(report.score).toBeGreaterThanOrEqual(90);
    expect(report.summary).toMatch(/all evaluated components healthy/);
    expect(report.components.find((c) => c.id === "audit-chain")?.verdict).toBe("PASS");
    expect(report.lockdown.state).toBe("normal");
  });

  it("names failing components and drops the score when the chain breaks", async () => {
    audit("posture.test", "will-be-tampered");
    await auditSettled();
    // Tamper directly through the vault record to simulate storage mutation.
    const v = (await import("../core/security/vault")).vault;
    const stored = JSON.parse(String(await v.getRecord("audit.log"))) as { detail?: string }[];
    if (stored.length > 0) stored[stored.length - 1].detail = "attacker-was-here";
    await v.setRecord("audit.log", JSON.stringify(stored));

    const report = await runSecuritySelfTest();
    expect(report.auditIntegrity.intact).toBe(false);
    expect(report.auditIntegrity.verdict).toBe("FAIL");
    expect(report.summary).toMatch(/attention required/);
    expect(report.score).toBeLessThan(90);
  });

  it("reflects lockdown as a WARN/FAIL component, not a hidden state", async () => {
    enterLockdown("self-test drill", "officer");
    const report = await runSecuritySelfTest();
    expect(report.lockdown.state).toBe("locked");
    expect(report.components.find((c) => c.id === "lockdown")?.verdict).toBe("FAIL");
    expect(report.score).toBeLessThan(100);
  });

  it("empty audit log is UNKNOWN — never counted as a perfect pass", async () => {
    await auditSettled();
    await deleteAuditLog(); // belt-and-suspenders: no straggler writes since beforeEach
    const report = await runSecuritySelfTest();
    expect(report.auditIntegrity.verdict).toBe("EMPTY");
    expect(report.components.find((c) => c.id === "audit-chain")?.verdict).toBe("UNKNOWN");
    expect(report.score).toBeLessThan(100);
  });
});
