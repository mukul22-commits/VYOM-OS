/* Phase 15 — distributed runtime. Covers device identity, fingerprint-based
   authentication, scoped sync, conflict resolution, offline queues,
   revocation, knowledge facts, and the labeled transports (loopback works
   only with the vault unlocked; HTTP is interface-only). */

import { describe, expect, it, beforeAll } from "vitest";
import { vault } from "../core/security/vault";
import { controlPlane } from "../core/distributed/control-plane";
import { registerDevice, trustState } from "../core/devices/identity";
import {
  enqueueOffline,
  pendingOffline,
  storeState,
  clearSyncState,
  loopbackTransport,
  httpTransport,
  sealPayload,
  openPayload,
} from "../core/sync/engine";
import type { SyncOp } from "../core/sync/types";

const SECRET = "distributed test secret 99";

let alphaId = "";
let betaId = "";
let alphaToken = "";

beforeAll(async () => {
  await vault.wipe();
  await vault.create(SECRET);
});

function mkOp(partial: Partial<SyncOp> & { scope: SyncOp["scope"]; key: string; deviceId: string }): SyncOp {
  return {
    id: `t-${Math.random().toString(36).slice(2)}`,
    op: "put",
    value: "v",
    ts: Date.now(),
    provenance: "live",
    ...partial,
  } as SyncOp;
}

describe("device identity and registration", () => {
  it("registers devices with fingerprints and granted scopes", async () => {
    const a = await controlPlane.register({ name: `mesh-a-${Date.now()}`, kind: "laptop", secret: "pair-alpha", scopes: ["events", "settings"] }, "tester");
    const b = await controlPlane.register({ name: `mesh-b-${Date.now()}`, kind: "desktop", secret: "pair-beta", scopes: ["memory"] }, "tester");
    alphaId = a.id;
    betaId = b.id;
    expect(a.trust).toBe("trusted");
    expect(a.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(controlPlane.scopes(a.id)).toEqual(["events", "settings"]);
    expect(controlPlane.scopes(b.id)).toEqual(["memory"]);
  });

  it("derives the same fingerprint for the same name/kind/secret", async () => {
    const x = await registerDevice({ name: "same", kind: "mobile", secret: "s" }, "tester");
    const y = await registerDevice({ name: "same", kind: "mobile", secret: "s" }, "tester");
    expect(x.fingerprint).toBe(y.fingerprint);
    const z = await registerDevice({ name: "same", kind: "mobile", secret: "other" }, "tester");
    expect(z.fingerprint).not.toBe(x.fingerprint);
  });
});

describe("authentication", () => {
  it("issues a scoped session for the correct secret", async () => {
    const session = await controlPlane.authenticate(alphaId, "pair-alpha", ["events", "settings"]);
    expect(session).not.toBeNull();
    expect(session!.token).toBeTruthy();
    expect(session!.scopes.sort()).toEqual(["events", "settings"]);
    alphaToken = session!.token;
  });

  it("denies a wrong secret or unknown device", async () => {
    expect(await controlPlane.authenticate(alphaId, "wrong-secret", ["events"])).toBeNull();
    expect(await controlPlane.authenticate("dev-does-not-exist", "pair-alpha", ["events"])).toBeNull();
  });

  it("only grants requested scopes the device actually has", async () => {
    const session = await controlPlane.authenticate(betaId, "pair-beta", ["memory", "events"]);
    expect(session!.scopes).toEqual(["memory"]);
  });
});

describe("scoped sync", () => {
  it("accepts in-scope ops and rejects out-of-scope ones", () => {
    const result = controlPlane.sync(alphaToken, [
      mkOp({ scope: "settings", key: "theme", value: "dark", deviceId: alphaId }),
      mkOp({ scope: "memory", key: "fact-1", value: "x", deviceId: alphaId }),
    ]);
    expect(result.accepted.map((o) => o.key)).toEqual(["theme"]);
    expect(result.rejected.map((o) => o.scope)).toEqual(["memory"]);
    expect(storeState("settings", "theme")?.value).toBe("dark");
  });

  it("resolves conflicts deterministically — newer op wins", () => {
    const t = Date.now();
    controlPlane.sync(alphaToken, [mkOp({ scope: "settings", key: "conflict-key", value: "old", deviceId: alphaId, ts: t })]);
    const before = controlPlane.conflicts().length;
    const result = controlPlane.sync(alphaToken, [mkOp({ scope: "settings", key: "conflict-key", value: "new", deviceId: alphaId, ts: t + 5000 })]);
    expect(result.conflicts.length).toBe(1);
    expect(result.conflicts[0].winner.value).toBe("new");
    expect(storeState("settings", "conflict-key")?.value).toBe("new");
    expect(controlPlane.conflicts().length).toBe(before + 1);
  });

  it("breaks exact-timestamp ties by op id", () => {
    const t = Date.now();
    controlPlane.sync(alphaToken, [mkOp({ scope: "events", key: "tie", value: "a", deviceId: alphaId, ts: t, id: "op-a" })]);
    const result = controlPlane.sync(alphaToken, [mkOp({ scope: "events", key: "tie", value: "b", deviceId: alphaId, ts: t, id: "op-z" })]);
    expect(result.conflicts.length).toBe(1);
    expect(storeState("events", "tie")?.value).toBe("b");
  });

  it("refuses sync without a valid session", () => {
    const result = controlPlane.sync("bogus-token", [mkOp({ scope: "settings", key: "k", deviceId: alphaId })]);
    expect(result.accepted).toEqual([]);
    expect(result.rejected.length).toBe(1);
  });
});

describe("offline queue", () => {
  it("queues ops while offline and flushes them on sync", async () => {
    enqueueOffline(
      betaId,
      mkOp({ scope: "memory", key: "offline-note", value: "queued", deviceId: betaId })
    );
    expect(pendingOffline(betaId).length).toBe(1);
    const queued = pendingOffline(betaId)[0];
    const s = await controlPlane.authenticate(betaId, "pair-beta", ["memory"]);
    const result = controlPlane.sync(s!.token, [queued]);
    expect(result.accepted.map((o) => o.key)).toEqual(["offline-note"]);
    expect(pendingOffline(betaId).length).toBe(0);
    expect(storeState("memory", "offline-note")?.value).toBe("queued");
  });
});

describe("revocation", () => {
  it("ends sessions and refuses auth, sync, and facts for revoked devices", async () => {
    controlPlane.revoke(alphaId, "tester");
    expect(trustState(alphaId)).toBe("revoked");
    expect(await controlPlane.authenticate(alphaId, "pair-alpha", ["events"])).toBeNull();
    expect(controlPlane.sync(alphaToken, [mkOp({ scope: "settings", key: "post-revoke", deviceId: alphaId })]).accepted).toEqual([]);
    expect(controlPlane.putFact(alphaId, "k", "v", "tester")).toBeNull();
  });
});

describe("knowledge facts", () => {
  it("accepts facts from trusted devices only", async () => {
    const fact = controlPlane.putFact(betaId, "topology", "3 devices", "tester");
    expect(fact).not.toBeNull();
    expect(controlPlane.getFact("topology")?.value).toBe("3 devices");
    expect(controlPlane.getFact("topology")?.deviceId).toBe(betaId);
  });
});

describe("transports", () => {
  it("round-trips payloads through vault AES-GCM and the loopback channel", async () => {
    const sealed = await sealPayload("mesh probe payload", "test-aad");
    expect(sealed.payload).not.toContain("mesh probe");
    const opened = await openPayload(sealed.payload, sealed.nonce, "test-aad");
    expect(opened).toBe("mesh probe payload");
    const echoed = await loopbackTransport.send({ channel: "vyom-mesh", payload: sealed.payload, nonce: sealed.nonce, deviceId: alphaId, sessionToken: "t" });
    expect(echoed.payload).toBe(sealed.payload);
  });

  it("refuses to seal or relay while the vault is locked, then recovers", async () => {
    await vault.lock();
    await expect(sealPayload("x", "aad")).rejects.toThrow(/vault is locked/);
    await expect(loopbackTransport.send({ channel: "c", payload: "p", nonce: "n", deviceId: alphaId, sessionToken: "t" })).rejects.toThrow(/vault is locked/);
    await vault.unlockWithSecret(SECRET);
    const sealed = await sealPayload("recovered", "aad");
    expect((await openPayload(sealed.payload, sealed.nonce, "aad"))).toBe("recovered");
  });

  it("HTTP transport is interface-only and always refuses", async () => {
    await expect(httpTransport.send({ channel: "c", payload: "p", nonce: "n", deviceId: alphaId, sessionToken: "t" })).rejects.toThrow(/not connected/);
  });
});

describe("mesh status and capabilities", () => {
  it("reports honest mesh state with no remote-execution capability", () => {
    const status = controlPlane.meshStatus();
    expect(status.devices.length).toBeGreaterThan(0);
    expect(status.syncedOps).toBeGreaterThan(0);
    expect(status.pendingConflicts).toBeGreaterThan(0);
    expect(status.knowledgeFacts).toBeGreaterThan(0);
    const caps = controlPlane.capabilities();
    expect(caps).toContain("scoped-sync");
    expect(caps.some((c) => /exec|remote-run|shell/i.test(c))).toBe(false);
  });

  it("clearSyncState resets the shared store", () => {
    clearSyncState();
    expect(storeState("settings", "theme")).toBeUndefined();
  });
});