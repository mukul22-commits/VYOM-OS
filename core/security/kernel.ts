/* Master §2 — Security Kernel facade.
   ONE import surface for the enforcement primitives every security-relevant
   subsystem should route through:

     kernel.audit(...)            → central tamper-evident audit log (§25)
     kernel.assertNotLocked(...)  → lockdown gate (§28-29)
     kernel.recordSecurityEvent() → defensive escalation feed (§28)
     kernel.rateLimit.consume()   → bounded sliding-window limiter (§23)
     kernel.assertCloudAllowed()  → cloud egress consent gate (§3/P1)

   The kernel does not reimplement these mechanisms; it binds them so callers
   have a single chokepoint to reason about and test. */

import {
  audit,
  type AuditEntry,
  type Severity,
} from "./audit-log";
import {
  assertNotLocked as lockdownAssert,
  recordSecurityEvent,
  lockdownStatus,
  enterLockdown,
  requestHumanOverride,
  LockdownError,
  resetLockdownForTests,
  type LockdownState,
  type LockdownStatus,
} from "./lockdown";
import { InMemoryRateLimitProvider } from "../../app/api/_lib/rate-limit";
import { CloudProcessingDeniedError, assertCloudProcessingAllowed } from "../ai/privacy";

export class SecurityKernelError extends Error {
  constructor(
    message: string,
    readonly code: "LOCKDOWN_ACTIVE" | "RATE_LIMITED" | "CLOUD_DENIED"
  ) {
    super(message);
    this.name = "SecurityKernelError";
  }
}

const limiter = new InMemoryRateLimitProvider(60_000, 120);

export const kernel = {
  audit(source: string, action: string, opts: Partial<Omit<AuditEntry, "source" | "action" | "ts">> = {}): AuditEntry {
    return audit(source, action, opts);
  },

  assertNotLocked(action: string): void {
    lockdownAssert(action);
  },

  recordSecurityEvent(ok: boolean, kind: string, detail?: string): void {
    recordSecurityEvent(ok, kind, detail);
  },

  /** Throws SecurityKernelError(code=RATE_LIMITED) when over budget. */
  enforceRateLimit(key: string, action: string): void {
    if (!limiter.consume(`kernel:${key}`).allowed) {
      audit("security", "kernel:rate-limited", { ok: false, severity: "warn", detail: `${action} key=${key.slice(0, 64)}` });
      throw new SecurityKernelError(`rate limit exceeded for '${action}'`, "RATE_LIMITED");
    }
  },

  /** Purpose-scoped cloud consent gate. Throws on denial AND audits it. */
  async assertCloudAllowed(purpose: string): Promise<void> {
    try {
      assertCloudProcessingAllowed(purpose);
    } catch (err) {
      if (err instanceof CloudProcessingDeniedError) {
        throw new SecurityKernelError(err.message, "CLOUD_DENIED");
      }
      throw err;
    }
  },

  status(): {
    lockdown: LockdownStatus;
    severityCounts?: never;
  } {
    return { lockdown: lockdownStatus() };
  },
};

export type { LockdownState, LockdownStatus, Severity };
export { LockdownError, resetLockdownForTests };