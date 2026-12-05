/* Authorization — explicit operator-issued grants. Nothing runs without a
   valid, unrevoked grant that covers the requested capability and scope.
   Grants are scoped in time (expiry) and revoked explicitly. */

import { audit } from "../security/audit-log";
import { getScope } from "./scope";
import type { AuthorizationGrant } from "./types";

const grants = new Map<string, AuthorizationGrant>();

let seq = 0;

export function issueGrant(input: {
  operator: string;
  scopeId: string;
  capabilities: string[];
  ttlMs?: number;
}): AuthorizationGrant {
  const scope = getScope(input.scopeId);
  if (!scope) throw new Error(`unknown scope '${input.scopeId}'`);
  if (input.capabilities.length === 0) throw new Error("a grant must carry at least one capability");
  const grant: AuthorizationGrant = {
    id: `grant-${Date.now().toString(36)}-${++seq}`,
    operator: input.operator,
    scopeId: input.scopeId,
    capabilities: [...new Set(input.capabilities)],
    grantedAt: Date.now(),
    expiresAt: Date.now() + (input.ttlMs ?? 86_400_000),
    revoked: false,
  };
  grants.set(grant.id, grant);
  audit("cyber", "grant:issued", {
    ok: true,
    detail: `${grant.id} scope=${input.scopeId} caps=${grant.capabilities.join(",")}`,
  });
  return grant;
}

export function revokeGrant(id: string): boolean {
  const grant = grants.get(id);
  if (!grant) return false;
  grants.set(id, { ...grant, revoked: true });
  audit("cyber", "grant:revoked", { ok: true, detail: id });
  return true;
}

export function listGrants(): AuthorizationGrant[] {
  return [...grants.values()];
}

export function getGrant(id: string): AuthorizationGrant | undefined {
  return grants.get(id);
}

/** Stage 1 — Authorization: is there a valid grant for this operator? */
export function checkAuthorization(grantId: string, operator: string, now = Date.now()): AuthorizationGrant {
  const grant = grants.get(grantId);
  if (!grant) throw new CyberDenied("no-grant", `no grant '${grantId}'`);
  if (grant.operator !== operator) throw new CyberDenied("no-grant", "grant belongs to a different operator");
  if (grant.revoked) throw new CyberDenied("grant-revoked", `grant '${grantId}' revoked`);
  if (grant.expiresAt < now) throw new CyberDenied("grant-expired", `grant '${grantId}' expired`);
  return grant;
}

export class CyberDenied extends Error {
  constructor(
    readonly reason: "no-grant" | "grant-revoked" | "grant-expired",
    message: string
  ) {
    super(message);
    this.name = "CyberDenied";
  }
}