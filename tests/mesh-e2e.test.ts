/* Multi-device E2E scenario — one continuous lifecycle exercising the whole
   distributed runtime the way an operator would: register two devices with
   different scopes, authenticate both, work offline and flush, resolve a
   real conflict, revoke a device mid-session, verify the survivor is
   unaffected, share knowledge facts, ship an envelope through the REAL relay
   server, and confirm the vault lock halts everything until unlock. */

import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { vault } from "../core/security/vault";
import { controlPlane } from "../core/distributed/control-plane";
import { trustState } from "../core/devices/identity";
import {
  enqueueOffline,
  pendingOffline,
  storeState,
  clearSyncState,
  sealPayload,
  openPayload,
} from "../core/sync/engine";
import { createRelayServer } from "../tools/vyom-relay.mjs";
import type { SyncOp } from "../core/sync/types";

const SECRET = "mesh e2e secret 7";
const RELAY_TOKEN = "e2e-relay-token";

let desktopId = "";
let phoneId = "";
let desktopToken = "";

function op(partial: Partial<SyncOp> & { scope: SyncOp["scope"]; key: string; deviceId: string }): SyncOp {
  return {
    id: `e2e-${Math.random().toString(36).slice(2)}`,
    op: "put",
    value: "v",
    ts: Date.now(),
    provenance: "live",
    ...partial,
  } as SyncOp;
}

beforeAll(async () => {
  await vault.wipe();
  await vault.create(SECRET);
});

describe("multi-device lifecycle", () => {
  it("stage 1: operator registers a desktop (wide scopes) and a phone (narrow scope)", async () => {
    const desktop = await controlPlane.register(
      { name: `e2e-desktop-${Date.now()}`, kind: "desktop", secret: "desk-secret", scopes: ["events", "workspaces", "settings"] },
      "operator"
    );
    const phone = await controlPlane.register(
      { name: `e2e-phone-${Date.now()}`, kind: "mobile", secret: "phone-secret", scopes: ["events"] },
      "operator"
    );
    desktopId = desktop.id;
    phoneId = phone.id;
    expect(controlPlane.scopes(desktopId)).toEqual(["events", "workspaces", "settings"]);
    expect(controlPlane.scopes(phoneId)).toEqual(["events"]);
  });

  it("stage 2: both devices authenticate; the phone cannot over-request scopes", async () => {
    const d = await controlPlane.authenticate(desktopId, "desk-secret", ["events", "workspaces", "settings"]);
    const p = await controlPlane.authenticate(phoneId, "phone-secret", ["events", "settings"]);
    expect(d?.scopes.sort()).toEqual(["events", "settings", "workspaces"]);
    expect(p?.scopes).toEqual(["events"]); // settings clamped away
    desktopToken = d!.token;
  });

  it("stage 3: phone works offline, then flushes its queue on reconnect", async () => {
    const queued = enqueueOffline(phoneId, op({ scope: "events", key: "captured-note", value: "from the field", deviceId: phoneId }));
    expect(pendingOffline(phoneId)).toHaveLength(1);
    const session = await controlPlane.authenticate(phoneId, "phone-secret", ["events"]);
    const result = controlPlane.sync(session!.token, [queued]);
    expect(result.accepted).toHaveLength(1);
    expect(storeState("events", "captured-note")?.value).toBe("from the field");
    expect(pendingOffline(phoneId)).toHaveLength(0);
  });

  it("stage 4: desktop and phone conflict on one key; newer write wins deterministically", () => {
    const t = Date.now();
    controlPlane.sync(desktopToken, [op({ scope: "events", key: "shared-counter", value: "desktop-write", deviceId: desktopId, ts: t })]);
    const result = controlPlane.sync(desktopToken, [op({ scope: "events", key: "shared-counter", value: "phone-newer", deviceId: phoneId, ts: t + 250 })]);
    expect(result.conflicts).toHaveLength(1);
    expect(result.conflicts[0].winner.value).toBe("phone-newer");
    expect(result.conflicts[0].loser.value).toBe("desktop-write"); // loser preserved, not discarded
    expect(storeState("events", "shared-counter")?.value).toBe("phone-newer");
  });

  it("stage 5: the phone is revoked mid-session — killed instantly, desktop untouched", async () => {
    controlPlane.revoke(phoneId, "operator");
    expect(trustState(phoneId)).toBe("revoked");
    // revoked phone cannot re-authenticate or sync
    expect(await controlPlane.authenticate(phoneId, "phone-secret", ["events"])).toBeNull();
    // the desktop's session survives and still syncs
    const result = controlPlane.sync(desktopToken, [op({ scope: "workspaces", key: "layout", value: "v2", deviceId: desktopId })]);
    expect(result.accepted).toHaveLength(1);
    expect(storeState("workspaces", "layout")?.value).toBe("v2");
  });

  it("stage 6: knowledge facts flow from trusted devices only", () => {
    expect(controlPlane.putFact(desktopId, "mesh-topology", "desktop + revoked phone", "operator")).not.toBeNull();
    expect(controlPlane.putFact(phoneId, "sneaky-fact", "should fail", "operator")).toBeNull();
    expect(controlPlane.getFact("mesh-topology")?.deviceId).toBe(desktopId);
    expect(controlPlane.getFact("sneaky-fact")).toBeUndefined();
  });

  it("stage 7: pull is scoped per device — desktop sees more than the phone ever could", async () => {
    controlPlane.sync(desktopToken, [op({ scope: "settings", key: "accent", value: "teal", deviceId: desktopId })]);
    const pulled = controlPlane.pull(desktopToken);
    const scopes = new Set(pulled.map((o) => o.scope));
    expect(scopes.has("events")).toBe(true);
    expect(scopes.has("workspaces")).toBe(true);
    expect(scopes.has("settings")).toBe(true);
  });

  it("stage 8: an envelope ships through the REAL relay and opens on the other side", async () => {
    const relay = createRelayServer({ token: RELAY_TOKEN });
    await new Promise((r) => relay.server.listen(0, () => r(undefined)));
    try {
      const port = (relay.server.address() as { port: number }).port;
      const sealed = await sealPayload("cross-device hello", "vyom-mesh-e2e");
      const post = await fetch(`http://localhost:${port}/envelope`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-vyom-token": RELAY_TOKEN },
        body: JSON.stringify({ channel: "vyom-mesh-e2e", payload: sealed.payload, nonce: sealed.nonce, deviceId: desktopId, sessionToken: desktopToken }),
      });
      expect(post.status).toBe(200);

      const get = await fetch(`http://localhost:${port}/envelope?channel=vyom-mesh-e2e`, { headers: { "x-vyom-token": RELAY_TOKEN } });
      const received = await get.json();
      const opened = await openPayload(received.payload, received.nonce, "vyom-mesh-e2e");
      expect(opened).toBe("cross-device hello");
    } finally {
      relay.server.close();
    }
  });

  it("stage 9: locking the vault halts sealing; unlocking recovers cleanly", async () => {
    await vault.lock();
    await expect(sealPayload("blocked", "aad")).rejects.toThrow(/vault is locked/);
    await vault.unlockWithSecret(SECRET);
    const sealed = await sealPayload("recovered after unlock", "aad");
    expect(await openPayload(sealed.payload, sealed.nonce, "aad")).toBe("recovered after unlock");
  });
});

afterAll(() => {
  clearSyncState();
});