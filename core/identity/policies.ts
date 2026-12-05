/* Phase 17 — RBAC policies and deployment profiles. Roles are named
   permission sets; users hold roles; every privileged operation checks a
   permission. Deployment profiles (personal / enterprise / high-security)
   gate which capabilities exist at all. */

import { audit } from "../security/audit-log";
import { enforceSameTenant } from "../tenancy/tenant";
import type { DeploymentProfileName } from "../tenancy/tenant";

export const PERMISSIONS = [
  "org.read",
  "org.write",
  "user.read",
  "user.write",
  "policy.write",
  "audit.read",
  "device.manage",
  "config.write",
  "export.data",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export interface Role {
  id: string;
  tenantId: string;
  name: string;
  permissions: Permission[];
  system?: boolean;
}

const roles = new Map<string, Role>();

let seq = 0;

function roleId(tenantId: string, name: string): string {
  return `role-${tenantId}-${name.toLowerCase().replace(/\s+/g, "-")}`;
}

/** Built-in roles created per tenant on provisioning. */
export function provisionTenantRoles(tenantId: string): Role[] {
  const builtins: Array<[string, Permission[]]> = [
    ["Org Admin", [...PERMISSIONS]],
    ["Security Analyst", ["org.read", "user.read", "audit.read"]],
    ["Operator", ["org.read"]],
  ];
  const created = builtins.map(([name, permissions]) => {
    const role: Role = { id: roleId(tenantId, name), tenantId, name, permissions, system: true };
    roles.set(role.id, role);
    return role;
  });
  audit("enterprise", "roles:provisioned", { ok: true, detail: `${tenantId} ×${created.length}` });
  return created;
}

export function createRole(name: string, permissions: Permission[], actor: { tenantId: string; userId: string }): Role {
  enforceSameTenant(actor.tenantId, actor.tenantId, "role:create");
  const role: Role = { id: roleId(actor.tenantId, `${name}-${++seq}`), tenantId: actor.tenantId, name, permissions };
  roles.set(role.id, role);
  audit("enterprise", "role:create", { ok: true, detail: `${role.id} perms=${permissions.length} by ${actor.userId}` });
  return role;
}

export function getRole(roleIdStr: string): Role | undefined {
  return roles.get(roleIdStr);
}

export function listRoles(tenantId: string): Role[] {
  return [...roles.values()].filter((r) => r.tenantId === tenantId);
}

export class PolicyViolationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PolicyViolationError";
  }
}

/**
 * The single authorization decision point. Super-admins pass; otherwise the
 * user must hold a role containing the permission. Denials are audited.
 */
export function checkPermission(user: { tenantId: string; roleIds: string[]; isSuperAdmin: boolean }, permission: Permission, actorTenantId: string): void {
  enforceSameTenant(actorTenantId, user.tenantId, `permission:${permission}`);
  if (user.isSuperAdmin) return;
  const held = new Set<Permission>();
  for (const rid of user.roleIds) {
    const role = roles.get(rid);
    if (!role || role.tenantId !== user.tenantId) continue; // foreign roles never count
    for (const p of role.permissions) held.add(p);
  }
  if (!held.has(permission)) {
    audit("enterprise", "permission:denied", { ok: false, detail: `${permission} for ${user.tenantId}` });
    throw new PolicyViolationError(`missing permission '${permission}'`);
  }
}

/* ---------------- deployment profiles ---------------- */

export interface ProfilePolicy {
  profile: DeploymentProfileName;
  requireMfa: boolean;
  requireHardwareIdentity: boolean;
  allowCloudProviders: boolean;
  allowThirdPartyApps: boolean;
  requireSignedUpdatesOnly: boolean;
  telemetryLevel: "off" | "local" | "aggregate";
  maxSessionHours: number;
  description: string;
}

export const PROFILES: Record<DeploymentProfileName, ProfilePolicy> = {
  personal: {
    profile: "personal",
    requireMfa: false,
    requireHardwareIdentity: false,
    allowCloudProviders: true,
    allowThirdPartyApps: true,
    requireSignedUpdatesOnly: false,
    telemetryLevel: "local",
    maxSessionHours: 24 * 30,
    description: "Single operator. Everything local-first, cloud optional.",
  },
  enterprise: {
    profile: "enterprise",
    requireMfa: true,
    requireHardwareIdentity: false,
    allowCloudProviders: true,
    allowThirdPartyApps: true,
    requireSignedUpdatesOnly: true,
    telemetryLevel: "aggregate",
    maxSessionHours: 8,
    description: "Managed organization: MFA required, signed third-party updates only.",
  },
  "high-security": {
    profile: "high-security",
    requireMfa: true,
    requireHardwareIdentity: true,
    allowCloudProviders: false,
    allowThirdPartyApps: false,
    requireSignedUpdatesOnly: true,
    telemetryLevel: "off",
    maxSessionHours: 4,
    description: "Air-gap capable: hardware identity + MFA, no cloud providers, no third-party apps, zero telemetry.",
  },
};

export class ProfileRestrictionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProfileRestrictionError";
  }
}

/** Capability gates — throw when the active profile forbids an action. */
export function assertProfileAllows(profile: DeploymentProfileName, action: "cloud-provider" | "third-party-app" | "unsigned-update" | "telemetry-export"): void {
  const p = PROFILES[profile];
  switch (action) {
    case "cloud-provider":
      if (!p.allowCloudProviders) throw new ProfileRestrictionError("profile forbids cloud providers");
      break;
    case "third-party-app":
      if (!p.allowThirdPartyApps) throw new ProfileRestrictionError("profile forbids third-party apps");
      break;
    case "unsigned-update":
      if (p.requireSignedUpdatesOnly) throw new ProfileRestrictionError("profile requires signed updates only");
      break;
    case "telemetry-export":
      if (p.telemetryLevel === "off") throw new ProfileRestrictionError("profile forbids telemetry export");
      break;
  }
}