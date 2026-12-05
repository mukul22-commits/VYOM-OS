/* Master §2 + §28-29 — security kernel facade and lockdown state machine.
   Proves: deterministic escalation on repeated failures, human-only exit from
   lockdown, operation refusal while locked, kernel rate limiting, and the
   cloud-consent chokepoint. */

import { describe, expect, it, beforeEach } from "vitest";
import {
  recordSecurityEvent,
  enterLockdown,
  requestHumanOverride,
  assertNotLocked,
  lockdownStatus,
  LockdownError,
  resetLockdownForTests,
} from "../core/security/lockdown";
import {
  kernel,
  SecurityKernelError,
} from "../core/security/kernel";
import { grantCloudConsent, revokeCloudConsent, resetCloudProcessingPolicyForTests } from "../core/ai/privacy";
import { auditSettled, deleteAuditLog } from "../core/security/audit-log";

beforeEach(async () => {
  resetLockdownForTests();
  resetCloudProcessingPolicyForTests();
  await deleteAuditLog();
});

describe("§28 lockdown state machine", () => {
  it("stays normal under isolated failures", () => {
    for (let i = 0; i < 4; i++) recordSecurityEvent(false, "auth-denied");
    expect(lockdownStatus().state).toBe("normal");
    expect(lockdownStatus().failureStreak).toBe(4);
  });

  it("escalates to elevated at threshold and recovers after successes", () => {
    for (let i = 0; i < 5; i++) recordSecurityEvent(false, "integrity-check");
    expect(lockdownStatus().state).toBe("elevated");
    recordSecurityEvent(true, "op-ok");
    expect(lockdownStatus().state).toBe("normal");
    expect(lockdownStatus().failureStreak).toBe(0);
  });

  it("locks at double threshold and refuses sensitive operations", () => {
    for (let i = 0; i < 10; i++) recordSecurityEvent(false, "tamper-detected");
    expect(lockdownStatus().state).toBe("locked");
    expect(() => assertNotLocked("enterprise.config-write")).toThrow(LockdownError);
    // success streaks do NOT auto-exit a lock
    recordSecurityEvent(true, "benign");
    expect(lockdownStatus().state).toBe("locked");
  });

  it("manual lockdown is immediate; exit requires the correct human token", async () => {
    enterLockdown("suspected compromise of sync relay", "security-officer");
    expect(lockdownStatus().humanOverrideRequired).toBe(true);
    expect(requestHumanOverride("wrong-token", "agent.autonomy")).toBe(false);
    expect(lockdownStatus().state).toBe("locked");
    expect(requestHumanOverride("HUMAN-OVERRIDE", "operator-mukul")).toBe(true);
    expect(lockdownStatus().state).toBe("normal");
    await auditSettled();
  });
});

describe("§2 security kernel facade", () => {
  it("enforces rate limits with bounded windows", () => {
    let limited = 0;
    for (let i = 0; i < 125; i++) {
      try {
        kernel.enforceRateLimit("user-1", "ai.request");
      } catch (err) {
        expect((err as SecurityKernelError).code).toBe("RATE_LIMITED");
        limited += 1;
      }
    }
    expect(limited).toBe(5); // 120 allowed per window
    // different key unaffected
    expect(() => kernel.enforceRateLimit("user-2", "ai.request")).not.toThrow();
  });

  it("routes cloud consent through one gate that fails closed", async () => {
    await expect(kernel.assertCloudAllowed("personal.document-operations")).rejects.toThrow(SecurityKernelError);
    grantCloudConsent("operator", "personal.document-operations");
    await expect(kernel.assertCloudAllowed("personal.document-operations")).resolves.toBeUndefined();
    // different purpose still denied (consent is purpose-scoped)
    await expect(kernel.assertCloudAllowed("some.other-purpose")).rejects.toThrow(/denied by privacy policy/i);
    revokeCloudConsent("operator");
    await expect(kernel.assertCloudAllowed("personal.document-operations")).rejects.toThrow(SecurityKernelError);
  });

  it("surfaces lockdown status through the kernel", () => {
    enterLockdown("drill", "officer");
    expect(kernel.status().lockdown.state).toBe("locked");
    resetCloudProcessingPolicyForTests();
  });
});
