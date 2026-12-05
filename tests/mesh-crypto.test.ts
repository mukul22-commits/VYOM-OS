/* Mesh crypto — shared-key derivation from the pairing secret. Two devices
   with independent vault keys can exchange sealed envelopes because they
   derive the SAME AES-GCM key from the secret only they hold. */

import { describe, expect, it, beforeAll } from "vitest";
import { vault } from "../core/security/vault";
import { deriveMeshKey, meshKeyFingerprint, sealForMesh, openForMesh, MESH_KDF_ITERATIONS } from "../core/sync/mesh-crypto";

const SECRET = "mesh crypto secret 3";

beforeAll(async () => {
  await vault.wipe();
  await vault.create(SECRET);
});

describe("key derivation", () => {
  it("derives identical keys from identical secrets (fingerprint match)", async () => {
    const fp1 = await meshKeyFingerprint("pairing-alpha");
    const fp2 = await meshKeyFingerprint("pairing-alpha");
    expect(fp1).toBe(fp2);
    expect(fp1).toMatch(/^[0-9a-f]{64}$/);
  });

  it("derives different keys from different secrets", async () => {
    expect(await meshKeyFingerprint("alpha")).not.toBe(await meshKeyFingerprint("beta"));
  });

  it("uses a documented KDF with real iteration cost", () => {
    expect(MESH_KDF_ITERATIONS).toBeGreaterThanOrEqual(100_000);
  });
});

describe("seal/open", () => {
  it("round-trips a payload sealed with the pairing-derived key", async () => {
    const sealed = await sealForMesh("cross-device state", "pairing-alpha", "chan-a");
    expect(sealed.payload).not.toContain("cross-device");
    const opened = await openForMesh(sealed.payload, sealed.nonce, "pairing-alpha", "chan-a");
    expect(opened).toBe("cross-device state");
  });

  it("fails closed on the wrong pairing secret", async () => {
    const sealed = await sealForMesh("secret state", "pairing-alpha", "chan-a");
    await expect(openForMesh(sealed.payload, sealed.nonce, "pairing-beta", "chan-a")).rejects.toThrow(/wrong pairing secret/);
  });

  it("fails closed on tampered payloads and AAD mismatch", async () => {
    const sealed = await sealForMesh("integrity matters", "pairing-alpha", "chan-a");
    const flipped = sealed.payload.slice(0, -2) + (sealed.payload.endsWith("00") ? "01" : "00");
    await expect(openForMesh(flipped, sealed.nonce, "pairing-alpha", "chan-a")).rejects.toThrow();
    await expect(openForMesh(sealed.payload, sealed.nonce, "pairing-alpha", "chan-b")).rejects.toThrow();
  });

  it("refuses malformed hex and empty secrets", async () => {
    await expect(openForMesh("zz-not-hex", "aabb", "s", "aad")).rejects.toThrow(/malformed/);
    await expect(sealForMesh("x", "", "aad")).rejects.toThrow(/pairing secret required/);
    await expect(openForMesh("aabb", "ccdd", "", "aad")).rejects.toThrow(/pairing secret required/);
  });

  it("produces fresh nonces — two seals of the same text differ", async () => {
    const a = await sealForMesh("same text", "pairing-alpha", "aad");
    const b = await sealForMesh("same text", "pairing-alpha", "aad");
    expect(a.payload).not.toBe(b.payload);
    expect(a.nonce).not.toBe(b.nonce);
  });

  it("the derived key is a real AES-GCM key of 256 bits", async () => {
    const key = await deriveMeshKey("check-length");
    expect(key.algorithm.name).toBe("AES-GCM");
    expect((key.algorithm as AesKeyAlgorithm).length).toBe(256);
  });
});