/* Phase 17 — tenancy. Every organization is a hard data boundary. All
   enterprise operations carry an actor context with a tenantId, and any
   attempt to cross boundaries fails loudly and is audited. */

import { audit } from "../security/audit-log";
import { sha256Hex } from "../security/vault";

export type DeploymentProfileName = "personal" | "enterprise" | "high-security";

export interface Tenant {
  id: string;
  name: string;
  profile: DeploymentProfileName;
  status: "active" | "suspended";
  createdAt: number;
}

export class TenantBoundaryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TenantBoundaryError";
  }
}

const tenants = new Map<string, Tenant>();

let seq = 0;

// Debounced durability (no-op until initEnterprisePersistence installs a port).
function persist(): void {
  // Lazy import avoids a static cycle: persistence → tenant (types) is erased,
  // but keep runtime wiring lazy for clean browser bundling too.
  void import("../enterprise/persistence").then((m) => m.schedulePersist());
}

export function createTenant(name: string, profile: DeploymentProfileName, by: string): Tenant {
  const tenant: Tenant = {
    id: `tnt-${Date.now().toString(36)}-${++seq}`,
    name,
    profile,
    status: "active",
    createdAt: Date.now(),
  };
  tenants.set(tenant.id, tenant);
  persist();
  audit("enterprise", "tenant:create", { ok: true, detail: `${tenant.id} '${name}' profile=${profile} by ${by}` });
  return tenant;
}

export function getTenant(tenantId: string): Tenant | undefined {
  return tenants.get(tenantId);
}

export function listTenants(): Tenant[] {
  return [...tenants.values()].sort((a, b) => a.createdAt - b.createdAt);
}

/** Restore a persisted tenant record (persistence layer). Caller owns validation. */
export function importTenantRecord(tenant: Tenant): void {
  tenants.set(tenant.id, tenant);
}

export function setTenantStatus(tenantId: string, status: Tenant["status"], by: string): Tenant | null {
  const tenant = tenants.get(tenantId);
  if (!tenant) return null;
  const updated = { ...tenant, status };
  tenants.set(tenantId, updated);
  persist();
  audit("enterprise", `tenant:${status}`, { ok: true, detail: `${tenantId} by ${by}` });
  return updated;
}

export function assertTenantActive(tenantId: string): void {
  const tenant = tenants.get(tenantId);
  if (!tenant) throw new TenantBoundaryError(`unknown tenant '${tenantId}'`);
  if (tenant.status !== "active") throw new TenantBoundaryError(`tenant '${tenantId}' is ${tenant.status}`);
}

/**
 * The isolation primitive: actorTenantId and targetTenantId must match.
 * Mismatches throw AND are audited — silent cross-tenant access is impossible
 * through this path.
 */
export function enforceSameTenant(actorTenantId: string, targetTenantId: string, action: string): void {
  if (actorTenantId !== targetTenantId) {
    audit("enterprise", "tenant:boundary-violation", { ok: false, detail: `${action}: ${actorTenantId} → ${targetTenantId}` });
    throw new TenantBoundaryError(`cross-tenant access denied for '${action}' (${actorTenantId} ≠ ${targetTenantId})`);
  }
}

/** Namespaced storage key so persisted data can never collide across tenants. */
export function tenantScopedKey(tenantId: string, key: string): string {
  return `tn:${tenantId}:${key}`;
}

/** Content-addressed tenant fingerprint (used in export bundles). */
export async function tenantFingerprint(tenantId: string): Promise<string> {
  const t = tenants.get(tenantId);
  if (!t) throw new TenantBoundaryError(`unknown tenant '${tenantId}'`);
  return sha256Hex(`${t.id}|${t.name}|${t.profile}|${t.createdAt}`);
}