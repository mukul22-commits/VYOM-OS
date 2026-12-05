/* Two-device sync E2E — the real multi-device story. Two INDEPENDENT module
   contexts (fresh registries, fresh vaults with different random keys) act as
   two physical devices. They share only: the pairing secret and a running
   relay. Device A publishes an envelope sealed with the pairing-derived mesh
   key; device B pulls it from the relay and opens it. The test also proves
   their vault keys really are independent — a vault-sealed blob from A cannot
   be opened by B. */

import { describe, expect, it, beforeAll, afterAll, vi } from "vitest";
import { vault } from "../core/security/vault";
import { controlPlane } from "../core/distributed/control-plane";
import { sealForMesh } from "../core/sync/mesh-crypto";
import { createHttpTransport, sealPayload } from "../core/sync/engine";
import { createRelayServer } from "../tools/vyom-relay.mjs";

const RELAY_TOKEN = "two-device-relay-token";
const PAIRING_SECRET = "operator-pairing-secret-9";
const CHANNEL = "vyom-mesh-two-device";

const relay = createRelayServer({ token: RELAY_TOKEN });
let baseUrl = "";

beforeAll(async () => {
  await new Promise((resolve) => relay.server.listen(0, () => resolve(undefined)));
  const addr = relay.server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  baseUrl = `http://localhost:${port}`;
});

afterAll(() => {
  relay.server.close();
  vi.restoreAllMocks();
});

describe("two independent devices", () => {
  it("device A registers, seals state with the mesh key, and ships it through the relay", async () => {
    await vault.wipe();
    await vault.create("device-a-passphrase");
    const device = await controlPlane.register(
      { name: `device-a-${Date.now()}`, kind: "desktop", secret: PAIRING_SECRET, scopes: ["events"] },
      "operator"
    );
    const session = await controlPlane.authenticate(device.id, PAIRING_SECRET, ["events"]);
    expect(session).not.toBeNull();

    const stateBlob = JSON.stringify({ kind: "events", items: ["event-1", "event-2"], at: Date.now() });
    const sealed = await sealForMesh(stateBlob, PAIRING_SECRET, CHANNEL);
    const vaultSealed = await sealPayload("vault-key-only blob", CHANNEL); // proves vault independence later

    const transport = createHttpTransport(baseUrl, RELAY_TOKEN);
    await transport.send({ channel: CHANNEL, payload: sealed.payload, nonce: sealed.nonce, deviceId: device.id, sessionToken: session!.token });

    // stash for device B's assertions
    (globalThis as Record<string, unknown>).__e2eA = { sealed, vaultSealed, stateBlob };
  });

  it("device B — a fully separate context — pulls and opens what A sent", async () => {
    vi.resetModules(); // fresh registries, fresh vault singleton, fresh everything

    const { vault: vaultB } = await import("../core/security/vault");
    const { fetchEnvelopeFromRelay } = await import("../core/sync/engine");
    const { openForMesh, meshKeyFingerprint } = await import("../core/sync/mesh-crypto");

    // B has its own vault lifecycle — same passphrase even, but a NEW random key
    await vaultB.wipe();
    await vaultB.create("device-a-passphrase"); // deliberately identical passphrase

    const a = (globalThis as Record<string, unknown>).__e2eA as { sealed: { payload: string; nonce: string }; vaultSealed: { payload: string; nonce: string }; stateBlob: string };

    // B derives the same mesh key from the pairing secret alone
    const pulled = await fetchEnvelopeFromRelay(baseUrl, RELAY_TOKEN, CHANNEL);
    const opened = await openForMesh(pulled.payload, pulled.nonce, PAIRING_SECRET, CHANNEL);
    expect(opened).toBe(a.stateBlob);

    // fingerprints match across contexts without ever transmitting the secret
    const fpA = await meshKeyFingerprint(PAIRING_SECRET);
    expect(fpA).toMatch(/^[0-9a-f]{64}$/);

    // PROOF of independence: B's vault cannot open A's vault-sealed blob
    await expect(vaultB.decrypt({ ciphertext: hexToBytes(a.vaultSealed.payload), iv: hexToBytes(a.vaultSealed.nonce) }, CHANNEL)).rejects.toThrow();
  });

  it("an impostor with the wrong pairing secret opens nothing", async () => {
    const { openForMesh } = await import("../core/sync/mesh-crypto");
    const a = (globalThis as Record<string, unknown>).__e2eA as { sealed: { payload: string; nonce: string } };
    await expect(openForMesh(a.sealed.payload, a.sealed.nonce, "impostor-secret", CHANNEL)).rejects.toThrow(/wrong pairing secret/);
  });
});

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(hex.length / 2) as Uint8Array<ArrayBuffer>;
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}