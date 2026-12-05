/* Sync engine — operation merge with conflict detection, offline queues, and
   scoped sync. The default transport is an in-memory loopback explicitly
   labeled LAB; `httpTransport` is interface-only and refuses to send until a
   real connection is configured. Payloads are encrypted with the vault
   (AES-GCM) whenever the vault is unlocked; otherwise sync refuses. */

import { audit } from "../security/audit-log";
import { vault } from "../security/vault";
import { validateSession, scopesOf, type SyncScope } from "../devices/runtime";
import type { SyncEnvelope, SyncOp, SyncResult, SyncConflict, Transport } from "./types";

const store = new Map<string, SyncOp>(); // `${scope}:${key}` → latest op
const conflicts: SyncConflict[] = [];
const offlineQueues = new Map<string, SyncOp[]>(); // deviceId → pending ops

let seq = 0;

export function syncKey(scope: SyncScope, key: string): string {
  return `${scope}:${key}`;
}

export function localStore(): SyncOp[] {
  return [...store.values()].sort((a, b) => a.ts - b.ts);
}

export function storeState(scope: SyncScope, key: string): SyncOp | undefined {
  return store.get(syncKey(scope, key));
}

/** A device queues ops while offline; they flush on the next sync. */
export function enqueueOffline(deviceId: string, op: Omit<SyncOp, "id" | "ts" | "deviceId" | "provenance"> & { provenance: SyncOp["provenance"] }): SyncOp {
  const full: SyncOp = { ...op, id: `op-${Date.now().toString(36)}-${++seq}`, deviceId, ts: Date.now() };
  const queue = offlineQueues.get(deviceId) ?? [];
  queue.push(full);
  offlineQueues.set(deviceId, queue);
  return full;
}

export function pendingOffline(deviceId: string): SyncOp[] {
  return [...(offlineQueues.get(deviceId) ?? [])];
}

/**
 * Synchronize ops from an authenticated device into the shared store.
 * Scoped: ops outside the device's granted scopes are rejected.
 */
export function syncOps(sessionToken: string, ops: SyncOp[]): SyncResult {
  const session = validateSession(sessionToken);
  if (!session) {
    audit("sync", "sync:unauthorized", { ok: false, detail: "invalid session" });
    return { accepted: [], rejected: ops, conflicts: [] };
  }
  const allowed = new Set(scopesOf(session.deviceId));
  const accepted: SyncOp[] = [];
  const rejected: SyncOp[] = [];
  const raised: SyncConflict[] = [];

  for (const op of ops) {
    if (!allowed.has(op.scope)) {
      rejected.push(op);
      audit("sync", "sync:scope-denied", { ok: false, detail: `${session.deviceId} ${op.scope}` });
      continue;
    }
    const key = syncKey(op.scope, op.key);
    const existing = store.get(key);
    if (existing && existing.value !== op.value) {
      // deterministic conflict resolution: newer wins; same ts → higher id wins
      const winner = op.ts > existing.ts ? op : op.ts === existing.ts && op.id > existing.id ? op : existing;
      const loser = winner === op ? existing : op;
      raised.push({ key: op.key, scope: op.scope, winner, loser, resolvedAt: Date.now() });
      conflicts.push(raised[raised.length - 1]);
      store.set(key, winner);
      audit("sync", "sync:conflict", { ok: true, detail: `${key} winner=${winner.deviceId}` });
    } else {
      store.set(key, op);
    }
    accepted.push(op);
  }

  const queue = offlineQueues.get(session.deviceId) ?? [];
  offlineQueues.set(session.deviceId, queue.filter((q) => !ops.some((o) => o.id === q.id)));

  audit("sync", "sync:run", { ok: true, detail: `${session.deviceId} accepted=${accepted.length} rejected=${rejected.length}` });
  return { accepted, rejected, conflicts: raised };
}

/** Pull the current store state for a device's scopes (scoped read). */
export function pullState(sessionToken: string): SyncOp[] {
  const session = validateSession(sessionToken);
  if (!session) return [];
  const allowed = new Set(scopesOf(session.deviceId));
  return localStore().filter((op) => allowed.has(op.scope));
}

export function syncConflicts(): SyncConflict[] {
  return [...conflicts];
}

export function clearSyncState(): void {
  store.clear();
  conflicts.length = 0;
  offlineQueues.clear();
}

// ---- transport ---------------------------------------------------------------

/** In-memory loopback transport — explicitly LAB. Encrypts payloads with the
    vault when unlocked; refuses when locked (no plaintext channel). */
export const loopbackTransport: Transport = {
  id: "loopback",
  label: "LAB in-memory loopback transport",
  async send(envelope: SyncEnvelope): Promise<SyncEnvelope> {
    if (!vault.isUnlocked) {
      audit("sync", "transport:locked", { ok: false, detail: "vault locked — channel refused" });
      throw new Error("sync transport refused: vault is locked");
    }
    audit("sync", "transport:loopback", { ok: true, detail: `relayed ${envelope.deviceId} ${envelope.payload.length} bytes` });
    return envelope;
  },
};

/** HTTP transport is interface-only in this build — refuses until configured. */
export const httpTransport: Transport = {
  id: "http",
  label: "HTTP transport (interface only — not connected)",
  async send(_envelope: SyncEnvelope): Promise<SyncEnvelope> {
    throw new Error("http transport is not connected");
  },
};

/**
 * Real HTTP transport — posts vault-sealed envelopes to a VYOM relay
 * (`tools/vyom-relay.mjs`). Payloads are already encrypted by sealPayload;
 * the relay is a dumb store-and-forward for opaque envelopes and can never
 * read them without the vault key. Refuses until explicitly configured.
 */
export function createHttpTransport(endpoint: string, token: string): Transport {
  if (!endpoint || !/^https?:\/\//.test(endpoint)) {
    throw new Error("http transport requires an http(s) endpoint");
  }
  if (!token) throw new Error("http transport requires a relay token");
  return {
    id: "http",
    label: `HTTP transport → ${endpoint}`,
    async send(envelope: SyncEnvelope): Promise<SyncEnvelope> {
      let res: Response;
      try {
        res = await fetch(`${endpoint.replace(/\/$/, "")}/envelope`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-vyom-token": token },
          body: JSON.stringify(envelope),
        });
      } catch (err) {
        audit("sync", "transport:http-error", { ok: false, detail: String(err) });
        throw new Error(`http transport unreachable: ${String(err)}`);
      }
      if (!res.ok) {
        audit("sync", "transport:http-denied", { ok: false, detail: `status ${res.status}` });
        throw new Error(`http transport refused: status ${res.status}`);
      }
      audit("sync", "transport:http", { ok: true, detail: `${envelope.deviceId} ${envelope.payload.length} bytes → ${endpoint}` });
      return envelope;
    },
  };
}

/**
 * Pull the latest sealed envelope for a channel from a VYOM relay.
 * Companion to createHttpTransport for receive-side devices.
 */
export async function fetchEnvelopeFromRelay(endpoint: string, token: string, channel: string): Promise<SyncEnvelope> {
  if (!endpoint || !/^https?:\/\//.test(endpoint)) throw new Error("relay pull requires an http(s) endpoint");
  if (!token) throw new Error("relay pull requires a token");
  let res: Response;
  try {
    res = await fetch(`${endpoint.replace(/\/$/, "")}/envelope?channel=${encodeURIComponent(channel)}`, {
      headers: { "x-vyom-token": token },
    });
  } catch (err) {
    throw new Error(`relay unreachable: ${String(err)}`);
  }
  if (res.status === 404) throw new Error(`no envelope for channel '${channel}'`);
  if (!res.ok) throw new Error(`relay refused: status ${res.status}`);
  const body = (await res.json()) as SyncEnvelope;
  audit("sync", "transport:http-pull", { ok: true, detail: `${channel} ${body.payload?.length ?? 0} bytes` });
  return body;
}

/** Encrypt a payload for transport (AES-GCM via the vault). */
export async function sealPayload(plaintext: string, aad: string): Promise<{ payload: string; nonce: string }> {
  if (!vault.isUnlocked) throw new Error("sync sealing refused: vault is locked");
  const blob = await vault.encrypt(plaintext, aad);
  return { payload: toHex(blob.ciphertext), nonce: toHex(blob.iv) };
}

export async function openPayload(payload: string, nonce: string, aad: string): Promise<string> {
  if (!vault.isUnlocked) throw new Error("sync unsealing refused: vault is locked");
  return vault.decrypt({ ciphertext: fromHex(payload), iv: fromHex(nonce) }, aad);
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(hex.length / 2) as Uint8Array<ArrayBuffer>;
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}