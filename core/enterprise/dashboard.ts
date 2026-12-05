/* Phase 17 — organization management: device fleet, org configuration,
   tamper-evident audit chain, compliance export, and the admin dashboard
   aggregation. All operations are tenant-scoped and permission-checked. */

import { audit } from "../security/audit-log";
import { sha256Hex } from "../security/vault";
import { enforceSameTenant, assertTenantActive, getTenant } from "../tenancy/tenant";
import type { Tenant } from "../tenancy/tenant";
import { checkPermission, PROFILES, type ProfilePolicy } from "../identity/policies";
import type { OrgUser } from "../identity/identity";
import { listUsers } from "../identity/identity";

function persist(): void {
  void import("./persistence").then((m) => m.schedulePersist());
}

/* ---------------- device fleet ---------------- */

export interface ManagedDevice {
  id: string;
  tenantId: string;
  name: string;
  platform: string;
  status: "pending" | "enrolled" | "blocked" | "wiped";
  enrolledAt: number | null;
  lastSeenAt: number | null;
}

const devices = new Map<string, ManagedDevice>();

let seq = 0;

export function enrollDevice(tenantId: string, name: string, platform: string, actor: Actor): ManagedDevice {
  assertTenantActive(tenantId);
  enforceSameTenant(actor.tenantId, tenantId, "device:enroll");
  const device: ManagedDevice = {
    id: `dev-${Date.now().toString(36)}-${++seq}`,
    tenantId,
    name,
    platform,
    status: "enrolled",
    enrolledAt: Date.now(),
    lastSeenAt: Date.now(),
  };
  devices.set(device.id, device);
  persist();
  audit("enterprise", "device:enrolled", { ok: true, detail: `${device.id} '${name}' by ${actor.userId}` });
  return device;
}

export function listDevices(tenantId: string, actor: Actor): ManagedDevice[] {
  enforceSameTenant(actor.tenantId, tenantId, "device:list");
  return [...devices.values()].filter((d) => d.tenantId === tenantId).sort((a, b) => a.enrolledAt! - b.enrolledAt!);
}

export function setDeviceStatus(deviceId: string, status: ManagedDevice["status"], actor: Actor): ManagedDevice | null {
  const device = devices.get(deviceId);
  if (!device) return null;
  enforceSameTenant(actor.tenantId, device.tenantId, "device:status");
  const updated = { ...device, status, lastSeenAt: status === "wiped" ? device.lastSeenAt : Date.now() };
  devices.set(deviceId, updated);
  persist();
  audit("enterprise", `device:${status}`, { ok: true, detail: `${deviceId} by ${actor.userId}` });
  return updated;
}

/** Remote wipe — the device is marked wiped; local data destruction is the
    client's verified response (see HIGH_SECURITY_ARCHITECTURE.md). */
export function wipeDevice(deviceId: string, actor: Actor): ManagedDevice | null {
  return setDeviceStatus(deviceId, "wiped", actor);
}

/* ---------------- org configuration ---------------- */

export interface OrgConfig {
  tenantId: string;
  ssoEnabled: boolean;
  allowedEmailDomains: string[];
  dataRetentionDays: number;
  updatedAt: number;
  updatedBy: string;
}

const configs = new Map<string, OrgConfig>();

export interface Actor {
  tenantId: string;
  userId: string;
  user?: Pick<OrgUser, "roleIds" | "isSuperAdmin">;
}

function authorize(actor: Actor, permission: Parameters<typeof checkPermission>[1], action: string): void {
  if (!actor.user) throw new Error(`no authorization context for '${action}'`);
  checkPermission({ tenantId: actor.tenantId, roleIds: actor.user.roleIds, isSuperAdmin: actor.user.isSuperAdmin }, permission, actor.tenantId);
}

export function setOrgConfig(
  tenantId: string,
  patch: Partial<Pick<OrgConfig, "ssoEnabled" | "allowedEmailDomains" | "dataRetentionDays">>,
  actor: Actor
): OrgConfig {
  assertTenantActive(tenantId);
  enforceSameTenant(actor.tenantId, tenantId, "config:write");
  authorize(actor, "config.write", "config:write");
  const prev = configs.get(tenantId);
  const config: OrgConfig = {
    tenantId,
    ssoEnabled: patch.ssoEnabled ?? prev?.ssoEnabled ?? false,
    allowedEmailDomains: patch.allowedEmailDomains ?? prev?.allowedEmailDomains ?? [],
    dataRetentionDays: patch.dataRetentionDays ?? prev?.dataRetentionDays ?? 365,
    updatedAt: Date.now(),
    updatedBy: actor.userId,
  };
  configs.set(tenantId, config);
  persist();
  audit("enterprise", "config:updated", { ok: true, detail: `${tenantId} by ${actor.userId}` });
  return config;
}

export function getOrgConfig(tenantId: string): OrgConfig | undefined {
  return configs.get(tenantId);
}

/* ---------------- tamper-evident audit chain ---------------- */

export interface ChainEntry {
  seqNo: number;
  ts: number;
  event: string;
  detail: string;
  ok: boolean;
  prevHash: string;
  hash: string;
}

const chains = new Map<string, ChainEntry[]>();

/** Test/introspection accessor for the raw chain store. */
export function _chainsForIntrospection(): Map<string, ChainEntry[]> {
  return chains;
}

/* Persistence-layer serialization/import hooks (§22). */
export function _devicesForIntrospection(): Map<string, ManagedDevice> {
  return devices;
}
export function _configsForIntrospection(): Map<string, OrgConfig> {
  return configs;
}
export function importDeviceRecord(device: ManagedDevice): void {
  devices.set(device.id, device);
}
export function importOrgConfigRecord(config: OrgConfig): void {
  configs.set(config.tenantId, config);
}
export function importChainEntries(tenantId: string, entries: ChainEntry[]): void {
  chains.set(tenantId, entries);
}

export async function appendChainEntry(tenantId: string, event: string, detail: string, ok = true): Promise<ChainEntry> {
  const chain = chains.get(tenantId) ?? [];
  const prevHash = chain.length > 0 ? chain[chain.length - 1].hash : "GENESIS";
  const seqNo = chain.length + 1;
  const ts = Date.now();
  const hash = await sha256Hex(`${seqNo}|${ts}|${event}|${detail}|${ok ? 1 : 0}|${prevHash}`);
  const entry: ChainEntry = { seqNo, ts, event, detail, ok, prevHash, hash };
  chain.push(entry);
  chains.set(tenantId, chain);
  persist();
  return entry;
}

export async function verifyAuditChain(tenantId: string): Promise<{ intact: boolean; brokenAtSeq: number | null; length: number }> {
  const chain = chains.get(tenantId) ?? [];
  let prevHash = "GENESIS";
  for (const entry of chain) {
    const expected = await sha256Hex(`${entry.seqNo}|${entry.ts}|${entry.event}|${entry.detail}|${entry.ok ? 1 : 0}|${prevHash}`);
    if (entry.prevHash !== prevHash || entry.hash !== expected) {
      return { intact: false, brokenAtSeq: entry.seqNo, length: chain.length };
    }
    prevHash = entry.hash;
  }
  return { intact: true, brokenAtSeq: null, length: chain.length };
}

export function getAuditChain(tenantId: string, actor: Actor): ChainEntry[] {
  enforceSameTenant(actor.tenantId, tenantId, "audit:read");
  authorize(actor, "audit.read", "audit:read");
  return [...(chains.get(tenantId) ?? [])];
}

/* ---------------- compliance export ---------------- */

export interface ComplianceBundle {
  format: "vyom-compliance-export";
  version: 1;
  exportedAt: number;
  tenant: Pick<Tenant, "id" | "name" | "profile" | "status">;
  profilePolicy: ProfilePolicy;
  users: Array<Pick<OrgUser, "id" | "email" | "displayName" | "status" | "mfaEnrolled" | "isSuperAdmin">>;
  devices: ManagedDevice[];
  config: OrgConfig | null;
  auditChainLength: number;
  auditChainIntact: boolean;
}

export async function buildComplianceBundle(tenantId: string, actor: Actor): Promise<ComplianceBundle> {
  enforceSameTenant(actor.tenantId, tenantId, "export:data");
  authorize(actor, "export.data", "export:data");
  const tenant = getTenant(tenantId);
  if (!tenant) throw new Error(`unknown tenant '${tenantId}'`);
  const tenantUsers = listUsers(tenantId, actor).map((u) => ({
    id: u.id,
    email: u.email,
    displayName: u.displayName,
    status: u.status,
    mfaEnrolled: u.mfaEnrolled,
    isSuperAdmin: u.isSuperAdmin,
  }));
  const verification = await verifyAuditChain(tenantId);
  const bundle: ComplianceBundle = {
    format: "vyom-compliance-export",
    version: 1,
    exportedAt: Date.now(),
    tenant: { id: tenant.id, name: tenant.name, profile: tenant.profile, status: tenant.status },
    profilePolicy: PROFILES[tenant.profile],
    users: tenantUsers,
    devices: listDevices(tenantId, actor),
    config: getOrgConfig(tenantId) ?? null,
    auditChainLength: verification.length,
    auditChainIntact: verification.intact,
  };
  audit("enterprise", "export:built", { ok: true, detail: `${tenantId} by ${actor.userId}` });
  return bundle;
}

/** Fill in tenant metadata (kept separate so tenancy stays the only owner of Tenant records). */
export function withTenantMetadata(bundle: ComplianceBundle, tenant: Tenant): ComplianceBundle {
  return { ...bundle, tenant: { id: tenant.id, name: tenant.name, profile: tenant.profile, status: tenant.status }, profilePolicy: PROFILES[tenant.profile] };
}

/* ---------------- admin dashboard ---------------- */

export interface DashboardStats {
  tenantId: string;
  totalUsers: number;
  activeUsers: number;
  mfaCoveragePct: number;
  hardwareIdentityCount: number;
  devicesEnrolled: number;
  devicesBlockedOrWiped: number;
  auditEntries: number;
  auditIntact: boolean;
  profile: Tenant["profile"];
}

export async function dashboardStats(tenantId: string, actor: Actor): Promise<DashboardStats> {
  enforceSameTenant(actor.tenantId, tenantId, "dashboard:read");
  authorize(actor, "org.read", "dashboard:read");
  const tenant = getTenant(tenantId);
  if (!tenant) throw new Error(`unknown tenant '${tenantId}'`);
  const users = listUsers(tenantId, actor);
  const devs = listDevices(tenantId, actor);
  const verification = await verifyAuditChain(tenantId);
  const mfaCount = users.filter((u) => u.mfaEnrolled).length;
  return {
    tenantId,
    totalUsers: users.length,
    activeUsers: users.filter((u) => u.status === "active").length,
    mfaCoveragePct: users.length === 0 ? 0 : Math.round((mfaCount / users.length) * 100),
    hardwareIdentityCount: users.filter((u) => u.hardwareIdentity !== null).length,
    devicesEnrolled: devs.filter((d) => d.status === "enrolled").length,
    devicesBlockedOrWiped: devs.filter((d) => d.status === "blocked" || d.status === "wiped").length,
    auditEntries: verification.length,
    auditIntact: verification.intact,
    profile: tenant.profile,
  };
}