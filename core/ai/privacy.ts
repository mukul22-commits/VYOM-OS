/* Cloud-processing privacy gate — P1 remediation.
   Local-first by default: NO user content may leave the local environment
   unless an operator has explicitly granted cloud-processing consent for a
   declared purpose. The gate fails closed: with no consent configured, every
   guarded call is refused BEFORE any provider/network access happens.

   This is a policy object, not a UI affordance: callers (panels, settings)
   grant consent deliberately via grantCloudConsent(), which is audited. */

import { audit } from "../security/audit-log";

export interface CloudProcessingPolicy {
  allowed: boolean;
  /** Who granted consent (operator id / "settings:<scope>"). */
  grantedBy: string | null;
  /** Declared purpose, e.g. "personal.document-operations". */
  purpose: string | null;
  grantedAt: number | null;
}

export class CloudProcessingDeniedError extends Error {
  readonly code = "cloud-processing-denied";
  constructor(readonly purpose: string) {
    super(`cloud processing denied by privacy policy (purpose '${purpose}') — data stays local`);
    this.name = "CloudProcessingDeniedError";
  }
}

let policy: CloudProcessingPolicy = {
  allowed: false,
  grantedBy: null,
  purpose: null,
  grantedAt: null,
};

export function getCloudProcessingPolicy(): Readonly<CloudProcessingPolicy> {
  return policy;
}

/** Explicitly grant cloud-processing consent for a purpose. Audited. */
export function grantCloudConsent(grantedBy: string, purpose: string): CloudProcessingPolicy {
  policy = { allowed: true, grantedBy, purpose, grantedAt: Date.now() };
  audit("privacy", "cloud-consent:granted", { ok: true, detail: `${grantedBy} → ${purpose}` });
  return { ...policy };
}

/** Revoke cloud-processing consent. Audited. */
export function revokeCloudConsent(by: string): CloudProcessingPolicy {
  policy = { allowed: false, grantedBy: null, purpose: null, grantedAt: null };
  audit("privacy", "cloud-consent:revoked", { ok: true, detail: by });
  return { ...policy };
}

/**
 * The gate. Throws CloudProcessingDeniedError unless consent was explicitly
 * granted for this exact purpose. Every decision is audited so data egress
 * is always visible in the security log.
 */
export function assertCloudProcessingAllowed(purpose: string): void {
  if (!policy.allowed || policy.purpose !== purpose) {
    audit("privacy", "cloud-processing:denied-by-policy", {
      ok: false,
      detail: `purpose='${purpose}' consent=${policy.allowed ? policy.purpose : "none"} — kept local`,
    });
    throw new CloudProcessingDeniedError(purpose);
  }
  audit("privacy", "cloud-processing:data-egress", {
    ok: true,
    severity: "warn",
    detail: `purpose='${purpose}' — user data sent to cloud AI provider by explicit consent (${policy.grantedBy})`,
  });
}

/** Test hook: reset to the shipped default (deny-all). */
export function resetCloudProcessingPolicyForTests(): void {
  policy = { allowed: false, grantedBy: null, purpose: null, grantedAt: null };
}