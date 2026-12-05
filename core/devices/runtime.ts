/* Device runtime — sessions, authentication, and scoped sync access.
   A device authenticates with its fingerprint; a session token is issued.
   Sync is scoped: each device is granted explicit scopes (events, workspaces,
   settings, memory) and anything outside the granted scopes is refused. */

import { audit } from "../security/audit-log";
import { getDevice, touchDevice, trustState } from "./identity";
import { sha256Hex } from "../security/vault";

export type SyncScope = "events" | "workspaces" | "settings" | "memory";

export const SYNC_SCOPES: SyncScope[] = ["events", "workspaces", "settings", "memory"];

export interface DeviceSession {
  token: string;
  deviceId: string;
  startedAt: number;
  scopes: SyncScope[];
  active: boolean;
}

interface DeviceAccess {
  scopes: SyncScope[];
}

const access = new Map<string, DeviceAccess>();
const sessions = new Map<string, DeviceSession>();

let seq = 0;

/** Grant scoped sync access to a device. Revocation clears it. */
export function grantScopedAccess(deviceId: string, scopes: SyncScope[], by: string): boolean {
  if (!getDevice(deviceId)) return false;
  access.set(deviceId, { scopes });
  audit("devices", "device:scopes-granted", { ok: true, detail: `${deviceId} ${scopes.join(",")} by ${by}` });
  return true;
}

export function scopesOf(deviceId: string): SyncScope[] {
  return access.get(deviceId)?.scopes ?? [];
}

/** Authenticate a device by fingerprint; issues a session token. */
export async function authenticateDevice(deviceId: string, fingerprint: string, requestedScopes: SyncScope[]): Promise<DeviceSession | null> {
  const device = getDevice(deviceId);
  if (!device) return null;
  if (trustState(deviceId) !== "trusted") {
    audit("devices", "device:auth-denied", { ok: false, detail: `${deviceId} trust=${device.trust}` });
    return null;
  }
  if (device.fingerprint !== fingerprint) {
    audit("devices", "device:auth-failed", { ok: false, detail: deviceId });
    return null;
  }
  const allowed = requestedScopes.filter((s) => scopesOf(deviceId).includes(s));
  if (requestedScopes.length !== allowed.length) {
    audit("devices", "device:auth-scope-denied", { ok: false, detail: `${deviceId} requested ${requestedScopes.join(",")}` });
  }
  const token = await sha256Hex(`${deviceId}|${Date.now()}|${++seq}`);
  const session: DeviceSession = { token, deviceId, startedAt: Date.now(), scopes: allowed, active: true };
  sessions.set(token, session);
  touchDevice(deviceId);
  audit("devices", "device:session-started", { ok: true, detail: `${deviceId} scopes=${allowed.join(",")}` });
  return session;
}

export function validateSession(token: string): DeviceSession | null {
  const session = sessions.get(token);
  if (!session || !session.active) return null;
  if (trustState(session.deviceId) !== "trusted") {
    sessions.set(token, { ...session, active: false });
    return null;
  }
  touchSession(session);
  return session;
}

export function endSession(token: string): boolean {
  const session = sessions.get(token);
  if (!session) return false;
  sessions.set(token, { ...session, active: false });
  audit("devices", "device:session-ended", { ok: true, detail: session.deviceId });
  return true;
}

export function activeSessions(): DeviceSession[] {
  return [...sessions.values()].filter((s) => s.active);
}

export function endSessionsForDevice(deviceId: string): number {
  let count = 0;
  for (const [token, s] of sessions) {
    if (s.deviceId === deviceId && s.active) {
      sessions.set(token, { ...s, active: false });
      count += 1;
    }
  }
  return count;
}

function touchSession(session: DeviceSession): void {
  touchDevice(session.deviceId);
}