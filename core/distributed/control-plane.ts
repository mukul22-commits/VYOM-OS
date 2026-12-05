/* Distributed control plane — identity + security (device auth, trust,
   revocation), knowledge facts, scoped sync orchestration, and mesh status.
   There is deliberately NO remote execution primitive anywhere in the
   distributed runtime: devices can sync data they were granted, nothing else. */

import { audit } from "../security/audit-log";
import { registerDevice, revokeDevice, listDevices, getDevice, trustState } from "../devices/identity";
import {
  grantScopedAccess,
  authenticateDevice,
  endSessionsForDevice,
  activeSessions,
  scopesOf,
  type SyncScope,
} from "../devices/runtime";
import { syncOps, pullState, pendingOffline, syncConflicts, localStore } from "../sync/engine";
import { sha256Hex } from "../security/vault";
import type { SyncOp } from "../sync/types";

interface KnowledgeFact {
  deviceId: string;
  key: string;
  value: string;
  at: number;
}

const knowledge = new Map<string, KnowledgeFact>();

export interface MeshStatus {
  devices: ReturnType<typeof listDevices>;
  sessions: number;
  syncedOps: number;
  pendingConflicts: number;
  knowledgeFacts: number;
}

export const controlPlane = {
  async register(input: { name: string; kind: Parameters<typeof registerDevice>[0]["kind"]; secret: string; scopes: SyncScope[] }, by: string) {
    const device = await registerDevice(input, by);
    grantScopedAccess(device.id, input.scopes, by);
    return device;
  },

  async authenticate(deviceId: string, secret: string, scopes: SyncScope[]) {
    const device = getDevice(deviceId);
    if (!device) return null;
    const fingerprint = await fingerprintFor(device, secret);
    return authenticateDevice(deviceId, fingerprint, scopes);
  },

  revoke(deviceId: string, by: string) {
    const sessions = endSessionsForDevice(deviceId);
    const device = revokeDevice(deviceId, by);
    audit("distributed", "mesh:device-revoked", { ok: true, detail: `${deviceId} sessions=${sessions} by ${by}` });
    return device;
  },

  grant(deviceId: string, scopes: SyncScope[], by: string) {
    return grantScopedAccess(deviceId, scopes, by);
  },

  scopes(deviceId: string): SyncScope[] {
    return scopesOf(deviceId);
  },

  /** Scoped, authenticated sync from a device into the shared store. */
  sync(sessionToken: string, ops: SyncOp[]) {
    return syncOps(sessionToken, ops);
  },

  pull(sessionToken: string) {
    return pullState(sessionToken);
  },

  /** Knowledge facts — the mesh's shared, device-attributed knowledge layer. */
  putFact(deviceId: string, key: string, value: string, by: string): KnowledgeFact | null {
    if (trustState(deviceId) !== "trusted") {
      audit("distributed", "mesh:fact-denied", { ok: false, detail: `${deviceId} not trusted` });
      return null;
    }
    const fact: KnowledgeFact = { deviceId, key, value, at: Date.now() };
    knowledge.set(key, fact);
    audit("distributed", "mesh:fact", { ok: true, detail: `${key} by ${by}` });
    return fact;
  },

  getFact(key: string): KnowledgeFact | undefined {
    return knowledge.get(key);
  },

  facts(): KnowledgeFact[] {
    return [...knowledge.values()];
  },

  offline(deviceId: string): SyncOp[] {
    return pendingOffline(deviceId);
  },

  conflicts() {
    return syncConflicts();
  },

  meshStatus(): MeshStatus {
    return {
      devices: listDevices(),
      sessions: activeSessions().length,
      syncedOps: localStore().length,
      pendingConflicts: syncConflicts().length,
      knowledgeFacts: knowledge.size,
    };
  },

  /** Honest capability matrix — there is no remote execution. */
  capabilities(): string[] {
    return ["device-registration", "device-auth", "scoped-sync", "conflict-resolution", "offline-queue", "knowledge-facts", "revocation"];
  },
};

/** Re-derive the fingerprint from the presented secret — auth fails unless
    it matches the fingerprint recorded at registration. */
async function fingerprintFor(device: { name: string; kind: string }, secret: string): Promise<string> {
  return sha256Hex(`${device.name}|${device.kind}|${secret}`);
}