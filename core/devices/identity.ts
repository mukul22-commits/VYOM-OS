/* Device identity — every device in the mesh has an identity derived from
   operator-provided name/kind/secret, a persistent fingerprint, and a trust
   state. Devices are registered explicitly; revocation is immediate and
   audited. */

import { audit } from "../security/audit-log";
import { sha256Hex } from "../security/vault";

export type DeviceKind = "desktop" | "laptop" | "mobile" | "tablet" | "xr" | "server-edge";

export type DeviceTrust = "trusted" | "pending" | "revoked";

export interface DeviceIdentity {
  id: string;
  name: string;
  kind: DeviceKind;
  fingerprint: string;
  registeredAt: number;
  registeredBy: string;
  trust: DeviceTrust;
  lastSeen: number | null;
}

const devices = new Map<string, DeviceIdentity>();

let seq = 0;

export async function registerDevice(
  input: { name: string; kind: DeviceKind; secret: string },
  registeredBy: string
): Promise<DeviceIdentity> {
  const id = `dev-${Date.now().toString(36)}-${++seq}`;
  const fingerprint = await sha256Hex(`${input.name}|${input.kind}|${input.secret}`);
  const device: DeviceIdentity = {
    id,
    name: input.name,
    kind: input.kind,
    fingerprint,
    registeredAt: Date.now(),
    registeredBy,
    trust: "trusted",
    lastSeen: null,
  };
  devices.set(id, device);
  audit("devices", "device:registered", { ok: true, detail: `${id} ${input.kind} by ${registeredBy}` });
  return device;
}

export function listDevices(): DeviceIdentity[] {
  return [...devices.values()].sort((a, b) => a.registeredAt - b.registeredAt);
}

export function getDevice(id: string): DeviceIdentity | undefined {
  return devices.get(id);
}

export function deviceByFingerprint(fingerprint: string): DeviceIdentity | undefined {
  return [...devices.values()].find((d) => d.fingerprint === fingerprint);
}

export function revokeDevice(id: string, by: string): DeviceIdentity | null {
  const device = devices.get(id);
  if (!device) return null;
  const updated: DeviceIdentity = { ...device, trust: "revoked" };
  devices.set(id, updated);
  audit("devices", "device:revoked", { ok: true, detail: `${id} by ${by}` });
  return updated;
}

export function touchDevice(id: string): void {
  const device = devices.get(id);
  if (device) devices.set(id, { ...device, lastSeen: Date.now() });
}

export function trustState(id: string): DeviceTrust {
  return devices.get(id)?.trust ?? "revoked";
}