/* App signing — real ECDSA P-256 signatures over canonical manifests.
   Covers canonicalization, sign/verify round-trips, tamper detection,
   signed installation, signature attachment, and the signed-update rule
   (verified apps refuse unsigned or different-key updates). */

import { describe, expect, it, beforeAll } from "vitest";
import { vault } from "../core/security/vault";
import {
  canonicalJson,
  generateSigningKeyPair,
  signManifest,
  verifyManifest,
  ensureOperatorSigningKey,
  operatorKeyId,
  SIGNING_ALGORITHM,
} from "../core/apps/signing";
import { installSignedApp, attachSignature, stageUpdate, getApp, unregisterApp, registerApp } from "../core/apps/registry";
import type { AppManifest } from "../core/apps/types";

const SECRET = "signing test secret 55";

const MANIFEST: AppManifest = {
  id: "app.signed-demo",
  name: "Signed Demo",
  version: "1.0.0",
  description: "demo of manifest signing",
  permissions: ["storage"],
  tools: [],
  capabilities: ["demo"],
  securityPolicy: { signed: true, publisher: "trusted-dev", networkPolicy: "none" },
};

beforeAll(async () => {
  await vault.wipe();
  await vault.create(SECRET);
});

describe("canonical JSON", () => {
  it("is key-order independent and whitespace-free", () => {
    const a = canonicalJson({ b: 1, a: { y: 2, x: [3, { d: 4, c: 5 }] } });
    const b = canonicalJson({ a: { x: [3, { c: 5, d: 4 }], y: 2 }, b: 1 });
    expect(a).toBe(b);
    expect(a).not.toContain(" ");
  });

  it("drops undefined values so they cannot change signatures", () => {
    expect(canonicalJson({ a: 1, b: undefined })).toBe(canonicalJson({ a: 1 }));
  });
});

describe("key generation and signing", () => {
  it("generates an ECDSA P-256 pair with a stable keyId", async () => {
    const pair = await generateSigningKeyPair();
    expect(pair.algorithm).toBe(SIGNING_ALGORITHM);
    expect(pair.keyId).toMatch(/^[0-9a-f]{64}$/);
    const again = await generateSigningKeyPair();
    expect(again.keyId).not.toBe(pair.keyId); // fresh keys are fresh
  });

  it("signs and verifies a manifest", async () => {
    const { privateKeyJwk, publicKeyJwk } = await generateSigningKeyPair();
    const sig = await signManifest(MANIFEST, privateKeyJwk);
    expect(sig).toMatch(/^[0-9a-f]+$/);
    expect(await verifyManifest(MANIFEST, publicKeyJwk, sig)).toBe(true);
  });

  it("fails closed on tampered manifests, wrong keys, and garbage signatures", async () => {
    const { privateKeyJwk, publicKeyJwk } = await generateSigningKeyPair();
    const other = await generateSigningKeyPair();
    const sig = await signManifest(MANIFEST, privateKeyJwk);
    const tampered = { ...MANIFEST, description: "changed after signing" };
    expect(await verifyManifest(tampered, publicKeyJwk, sig)).toBe(false);
    expect(await verifyManifest(MANIFEST, other.publicKeyJwk, sig)).toBe(false);
    expect(await verifyManifest(MANIFEST, publicKeyJwk, "zz-not-hex")).toBe(false);
    expect(await verifyManifest(MANIFEST, publicKeyJwk, "abc")).toBe(false);
  });

  it("persists the operator keypair in the vault with a stable keyId", async () => {
    const first = await ensureOperatorSigningKey();
    const second = await ensureOperatorSigningKey();
    expect(second.keyId).toBe(first.keyId);
    expect(operatorKeyId()).toBe(first.keyId);
  });
});

describe("signed installation and updates", () => {
  it("installs a signed app as VERIFIED with zero grants", async () => {
    unregisterApp(MANIFEST.id);
    const { privateKeyJwk, publicKeyJwk } = await generateSigningKeyPair();
    const sig = await signManifest(MANIFEST, privateKeyJwk);
    const app = await installSignedApp(MANIFEST, sig, publicKeyJwk, "operator");
    expect(app.signature.status).toBe("verified");
    expect(app.signature.keyId).toBeTruthy();
    expect(app.grants).toEqual([]); // signing ≠ permissions
  });

  it("refuses installation entirely on an invalid signature", async () => {
    const { publicKeyJwk } = await generateSigningKeyPair();
    const attacker = await generateSigningKeyPair();
    const badSig = await signManifest({ ...MANIFEST, id: "app.evil" }, attacker.privateKeyJwk);
    await expect(installSignedApp(MANIFEST, badSig, publicKeyJwk, "operator")).rejects.toThrow(/verification failed/);
    expect(getApp(MANIFEST.id + "-evil")).toBeUndefined();
  });

  it("attaches and records invalid signatures honestly", async () => {
    const app = getApp(MANIFEST.id)!;
    const { privateKeyJwk, publicKeyJwk } = await generateSigningKeyPair();
    const good = await attachSignature(MANIFEST.id, await signManifest(app.manifest, privateKeyJwk), publicKeyJwk);
    expect(good?.signature.status).toBe("verified");
    const bad = await attachSignature(MANIFEST.id, "deadbeef", publicKeyJwk);
    expect(bad?.signature.status).toBe("invalid");
  });

  it("requires same-key signed updates for verified apps", async () => {
    const { privateKeyJwk, publicKeyJwk } = await generateSigningKeyPair();
    const sig1 = await signManifest(MANIFEST, privateKeyJwk);
    unregisterApp(MANIFEST.id);
    await installSignedApp(MANIFEST, sig1, publicKeyJwk, "operator");

    const v2 = { ...MANIFEST, version: "1.1.0" };
    // unsigned update → refused
    const unsigned = await stageUpdate(MANIFEST.id, v2, "operator");
    expect(unsigned.staged).toBe(false);
    expect(unsigned.message).toContain("update signature");
    // wrong-key update → refused
    const impostor = await generateSigningKeyPair();
    const wrongKeySig = await signManifest(v2, impostor.privateKeyJwk);
    const wrongKey = await stageUpdate(MANIFEST.id, v2, "operator", wrongKeySig, impostor.publicKeyJwk);
    expect(wrongKey.staged).toBe(false);
    // valid same-key update → applied, stays verified
    const goodSig = await signManifest(v2, privateKeyJwk);
    const ok = await stageUpdate(MANIFEST.id, v2, "operator", goodSig, publicKeyJwk);
    expect(ok.staged).toBe(true);
    expect(getApp(MANIFEST.id)?.manifest.version).toBe("1.1.0");
    expect(getApp(MANIFEST.id)?.signature.status).toBe("verified");
  });

  it("unsigned apps still update without signatures (unchanged behavior)", async () => {
    const plain: AppManifest = { ...MANIFEST, id: `app.plain-${Date.now()}`, securityPolicy: { ...MANIFEST.securityPolicy, signed: false } };
    registerApp(plain, "operator", false);
    const result = await stageUpdate(plain.id, { ...plain, version: "0.2.0" }, "operator");
    expect(result.staged).toBe(true);
  });
});