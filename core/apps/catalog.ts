/* App catalog — marketplace-lite. A publisher signs a catalog of app
   manifests with their ECDSA key: each entry carries its own manifest
   signature, and the whole catalog is signed as a unit. A device verifies
   the catalog against the publisher's public key, then installs entries —
   always with zero grants and verified signature status. There is still no
   network marketplace service: catalogs travel as signed JSON the operator
   imports explicitly. */

import { audit } from "../security/audit-log";
import { canonicalJson, signData, verifyData } from "./signing";
import { registerVerifiedThirdParty } from "./registry";
import type { AppManifest, InstalledApp } from "./types";

export const CATALOG_FORMAT = "vyom-app-catalog";
export const CATALOG_VERSION = 1;

export interface CatalogEntry {
  manifest: AppManifest;
  /** Signature over the entry's manifest by the publisher key. */
  signature: string;
}

export interface AppCatalog {
  format: typeof CATALOG_FORMAT;
  version: typeof CATALOG_VERSION;
  name: string;
  publishedAt: number;
  publisherKeyId: string;
  entries: CatalogEntry[];
  /** Signature over everything above by the publisher key. */
  signature: string;
}

/** Publish a signed catalog from manifests + an operator/publisher keypair. */
export async function publishCatalog(name: string, manifests: AppManifest[], pair: { privateKeyJwk: JsonWebKey; publicKeyJwk: JsonWebKey; keyId: string }): Promise<AppCatalog> {
  const ids = new Set<string>();
  const entries: CatalogEntry[] = [];
  for (const manifest of manifests) {
    if (ids.has(manifest.id)) throw new Error(`duplicate app id in catalog: ${manifest.id}`);
    ids.add(manifest.id);
    entries.push({ manifest, signature: await signData(manifest, pair.privateKeyJwk) });
  }
  const unsigned: Omit<AppCatalog, "signature"> = {
    format: CATALOG_FORMAT,
    version: CATALOG_VERSION,
    name,
    publishedAt: Date.now(),
    publisherKeyId: pair.keyId,
    entries,
  };
  return { ...unsigned, signature: await signData(unsigned, pair.privateKeyJwk) };
}

export interface CatalogVerification {
  valid: boolean;
  reason?: string;
  /** Entries whose individual signatures also verify (only meaningful when valid). */
  validEntries: CatalogEntry[];
}

/**
 * Verify a catalog against the publisher's public key. Fails closed:
 * wrong format/version, bad catalog signature, or any invalid entry
 * signature marks the WHOLE catalog untrusted.
 */
export async function verifyCatalog(catalog: AppCatalog, publicKeyJwk: JsonWebKey): Promise<CatalogVerification> {
  try {
    if (!catalog || catalog.format !== CATALOG_FORMAT || catalog.version !== CATALOG_VERSION) {
      return { valid: false, reason: "not a vyom app catalog (format/version)", validEntries: [] };
    }
    const { signature, ...unsigned } = catalog;
    void signature;
    const catalogOk = await verifyData(unsigned, publicKeyJwk, catalog.signature);
    if (!catalogOk) return { valid: false, reason: "catalog signature invalid", validEntries: [] };

    const validEntries: CatalogEntry[] = [];
    for (const entry of catalog.entries) {
      const entryOk = await verifyData(entry.manifest, publicKeyJwk, entry.signature);
      if (!entryOk) {
        audit("apps", "catalog:entry-invalid", { ok: false, detail: `${catalog.name} entry ${entry.manifest?.id ?? "?"}` });
        return { valid: false, reason: `entry '${entry.manifest?.id ?? "?"}' has an invalid signature`, validEntries: [] };
      }
      validEntries.push(entry);
    }
    audit("apps", "catalog:verified", { ok: true, detail: `${catalog.name} ${validEntries.length} entries` });
    return { valid: true, validEntries };
  } catch (err) {
    return { valid: false, reason: String(err instanceof Error ? err.message : err), validEntries: [] };
  }
}

/**
 * Install one entry from a VERIFIED catalog. The catalog must pass
 * verification first; installs are zero-grant with verified signature state.
 */
export async function installFromCatalog(catalog: AppCatalog, publicKeyJwk: JsonWebKey, appId: string, installedBy: string): Promise<InstalledApp> {
  const verification = await verifyCatalog(catalog, publicKeyJwk);
  if (!verification.valid) {
    audit("apps", "catalog:install-denied", { ok: false, detail: `${appId}: ${verification.reason}` });
    throw new Error(`catalog untrusted: ${verification.reason}`);
  }
  const entry = verification.validEntries.find((e) => e.manifest.id === appId);
  if (!entry) throw new Error(`app '${appId}' is not in this catalog`);
  return registerVerifiedThirdParty(entry.manifest, installedBy, catalog.publisherKeyId);
}

/** Canonical serialization helper for exporting/importing catalogs verbatim. */
export function serializeCatalog(catalog: AppCatalog): string {
  return canonicalJson(catalog);
}