/* App catalog — marketplace-lite. Signed catalogs: publish → verify →
   install, with tamper detection at both the catalog and entry level. */

import { describe, expect, it, beforeAll } from "vitest";
import { vault } from "../core/security/vault";
import { generateSigningKeyPair } from "../core/apps/signing";
import { publishCatalog, verifyCatalog, installFromCatalog, serializeCatalog } from "../core/apps/catalog";
import { getApp, unregisterApp } from "../core/apps/registry";
import type { AppManifest } from "../core/apps/types";

const SECRET = "catalog test secret 8";

function manifest(id: string, version = "1.0.0"): AppManifest {
  return {
    id,
    name: id.replace("app.", ""),
    version,
    description: "catalog demo app",
    permissions: ["storage"],
    tools: [],
    capabilities: ["demo"],
    securityPolicy: { signed: true, publisher: "publisher-x", networkPolicy: "none" },
  };
}

beforeAll(async () => {
  await vault.wipe();
  await vault.create(SECRET);
});

describe("publish and verify", () => {
  it("publishes a catalog whose entries and body both verify", async () => {
    const pair = await generateSigningKeyPair();
    const catalog = await publishCatalog("Publisher X essentials", [manifest("app.alpha"), manifest("app.beta")], pair);
    expect(catalog.format).toBe("vyom-app-catalog");
    expect(catalog.entries).toHaveLength(2);
    const result = await verifyCatalog(catalog, pair.publicKeyJwk);
    expect(result.valid).toBe(true);
    expect(result.validEntries.map((e) => e.manifest.id).sort()).toEqual(["app.alpha", "app.beta"]);
  });

  it("refuses duplicate app ids at publish time", async () => {
    const pair = await generateSigningKeyPair();
    await expect(publishCatalog("dup", [manifest("app.same"), manifest("app.same")], pair)).rejects.toThrow(/duplicate/);
  });

  it("marks the whole catalog untrusted when any entry is tampered with", async () => {
    const pair = await generateSigningKeyPair();
    const catalog = await publishCatalog("tampered", [manifest("app.ok"), manifest("app.victim")], pair);
    catalog.entries[1].manifest.description = "changed after signing";
    const result = await verifyCatalog(catalog, pair.publicKeyJwk);
    expect(result.valid).toBe(false);
    expect(result.reason).toContain("signature invalid");
    expect(result.validEntries).toEqual([]);
  });

  it("rejects a tampered catalog body and wrong publisher keys", async () => {
    const pair = await generateSigningKeyPair();
    const impostor = await generateSigningKeyPair();
    const catalog = await publishCatalog("body-check", [manifest("app.one")], pair);

    const renamed = { ...catalog, name: "renamed after signing" };
    expect((await verifyCatalog(renamed, pair.publicKeyJwk)).valid).toBe(false);

    const resigned = { ...catalog, signature: catalog.signature };
    void resigned;
    expect((await verifyCatalog(catalog, impostor.publicKeyJwk)).valid).toBe(false);

    const badFormat = { ...catalog, format: "someone-elses-catalog" };
    expect((await verifyCatalog(badFormat as never, pair.publicKeyJwk)).reason).toContain("format");
  });
});

describe("install from catalog", () => {
  it("installs a verified entry with zero grants and verified status", async () => {
    unregisterApp("app.catalogued");
    const pair = await generateSigningKeyPair();
    const catalog = await publishCatalog("installer", [manifest("app.catalogued", "2.0.1")], pair);
    const app = await installFromCatalog(catalog, pair.publicKeyJwk, "app.catalogued", "operator");
    expect(app.signature.status).toBe("verified");
    expect(app.signature.keyId).toBe(catalog.publisherKeyId);
    expect(app.grants).toEqual([]);
    expect(getApp("app.catalogued")?.manifest.version).toBe("2.0.1");
  });

  it("refuses installs from untrusted catalogs or unknown ids", async () => {
    const pair = await generateSigningKeyPair();
    const impostor = await generateSigningKeyPair();
    const catalog = await publishCatalog("guard", [manifest("app.guarded")], pair);
    await expect(installFromCatalog(catalog, impostor.publicKeyJwk, "app.guarded", "operator")).rejects.toThrow(/untrusted/);
    await expect(installFromCatalog(catalog, pair.publicKeyJwk, "app.not-in-catalog", "operator")).rejects.toThrow(/not in this catalog/);
  });

  it("serializes catalogs canonically and deterministically", async () => {
    const pair = await generateSigningKeyPair();
    const catalog = await publishCatalog("serializer", [manifest("app.ser")], pair);
    const json = serializeCatalog(catalog);
    expect(JSON.parse(json)).toEqual(JSON.parse(JSON.stringify(catalog)));
    // canonical form is stable: re-serializing the parsed output is identical
    expect(serializeCatalog(JSON.parse(json))).toBe(json);
  });
});