/* App registry — installation, lifecycle, configuration, health, and update
   staging. Security: system apps get explicit grants issued at registration
   (audited); third-party apps are installed with zero grants and must be
   granted permissions one by one by the operator before launch. */

import { audit } from "../security/audit-log";
import { verifyManifest, canonicalJson } from "./signing";
import { sha256Hex } from "../security/vault";
import type { AppManifest, AppPermission, InstalledApp } from "./types";

const apps = new Map<string, InstalledApp>();

let seq = 0;

/** Register an app. `system` apps receive the explicitly-listed grants. */
export function registerApp(manifest: AppManifest, installedBy: string, system: boolean, grants: AppPermission[] = []): InstalledApp {
  const existing = apps.get(manifest.id);
  if (existing) throw new Error(`app already registered: ${manifest.id}`);
  const app: InstalledApp = {
    manifest,
    installedAt: Date.now(),
    installedBy,
    status: "installed",
    isSystem: system,
    grants: system ? grants : [],
    health: { lastCheck: null, ok: null, detail: "pending health check" },
    config: {},
    versionHistory: [{ version: manifest.version, appliedAt: Date.now() }],
    signature: { status: "unsigned" },
  };
  apps.set(manifest.id, app);
  audit("apps", system ? "app:register-system" : "app:install-third-party", {
    ok: true,
    detail: `${manifest.id}@${manifest.version} grants=${grants.join(",") || "none"} by ${installedBy}`,
  });
  return app;
}

export function listApps(): InstalledApp[] {
  return [...apps.values()].sort((a, b) => a.manifest.name.localeCompare(b.manifest.name));
}

export function getApp(id: string): InstalledApp | undefined {
  return apps.get(id);
}

export function unregisterApp(id: string): boolean {
  const existed = apps.delete(id);
  if (existed) audit("apps", "app:unregistered", { ok: true, detail: id });
  return existed;
}

// ---- signing -------------------------------------------------------------------

/**
 * Install a signed third-party app. The signature is verified BEFORE
 * registration — an invalid signature refuses installation entirely.
 */
export async function installSignedApp(manifest: AppManifest, signatureHex: string, publicKeyJwk: JsonWebKey, installedBy: string): Promise<InstalledApp> {
  const valid = await verifyManifest(manifest, publicKeyJwk, signatureHex);
  if (!valid) {
    audit("apps", "app:install-denied", { ok: false, detail: `${manifest.id} invalid manifest signature` });
    throw new Error(`signature verification failed for '${manifest.id}' — installation refused`);
  }
  return registerVerifiedThirdParty(manifest, installedBy, await jwkKeyId(publicKeyJwk));
}

/** Register a third-party app whose signature has already been verified. */
export function registerVerifiedThirdParty(manifest: AppManifest, installedBy: string, keyId: string): InstalledApp {
  const app = registerApp(manifest, installedBy, false);
  const verified: InstalledApp = {
    ...app,
    signature: { status: "verified", keyId, verifiedAt: Date.now() },
  };
  apps.set(manifest.id, verified);
  audit("apps", "app:install-signed", { ok: true, detail: `${manifest.id}@${manifest.version} by ${installedBy}` });
  return verified;
}

/** Verify and attach a signature to an already-installed app. */
export async function attachSignature(appId: string, signatureHex: string, publicKeyJwk: JsonWebKey): Promise<InstalledApp | null> {
  const app = apps.get(appId);
  if (!app) return null;
  const valid = await verifyManifest(app.manifest, publicKeyJwk, signatureHex);
  const updated: InstalledApp = {
    ...app,
    signature: valid ? { status: "verified", keyId: await jwkKeyId(publicKeyJwk), verifiedAt: Date.now() } : { status: "invalid" },
  };
  apps.set(appId, updated);
  audit("apps", valid ? "app:signature-verified" : "app:signature-invalid", { ok: valid, detail: appId });
  return updated;
}

async function jwkKeyId(publicKeyJwk: JsonWebKey): Promise<string> {
  return sha256Hex(canonicalJson(publicKeyJwk));
}

// ---- lifecycle ---------------------------------------------------------------

export function setAppStatus(id: string, status: InstalledApp["status"], by: string): InstalledApp | null {
  const app = apps.get(id);
  if (!app) return null;
  const updated: InstalledApp = { ...app, status };
  apps.set(id, updated);
  audit("apps", `app:${status}`, { ok: true, detail: `${id} by ${by}` });
  return updated;
}

export function enableApp(id: string, by: string): InstalledApp | null {
  return setAppStatus(id, "enabled", by);
}

export function disableApp(id: string, by: string): InstalledApp | null {
  return setAppStatus(id, "disabled", by);
}

export function uninstallApp(id: string, by: string): InstalledApp | null {
  const app = apps.get(id);
  if (!app) return null;
  if (app.isSystem) {
    audit("apps", "app:uninstall-denied", { ok: false, detail: `system app ${id}` });
    throw new Error(`system app '${id}' cannot be uninstalled`);
  }
  const updated: InstalledApp = { ...app, status: "uninstalled", grants: [] };
  apps.set(id, updated);
  audit("apps", "app:uninstalled", { ok: true, detail: `${id} by ${by}` });
  return updated;
}

// ---- permissions --------------------------------------------------------------

export function grantPermission(id: string, permission: AppPermission, by: string): InstalledApp | null {
  const app = apps.get(id);
  if (!app) return null;
  if (!app.manifest.permissions.includes(permission)) {
    audit("apps", "permission:grant-denied", { ok: false, detail: `${id} did not declare ${permission}` });
    throw new Error(`app '${id}' did not declare permission '${permission}'`);
  }
  const updated: InstalledApp = { ...app, grants: [...new Set([...app.grants, permission])] };
  apps.set(id, updated);
  audit("apps", "permission:granted", { ok: true, detail: `${id} +${permission} by ${by}` });
  return updated;
}

export function revokePermission(id: string, permission: AppPermission, by: string): InstalledApp | null {
  const app = apps.get(id);
  if (!app) return null;
  const updated: InstalledApp = { ...app, grants: app.grants.filter((g) => g !== permission) };
  apps.set(id, updated);
  audit("apps", "permission:revoked", { ok: true, detail: `${id} -${permission} by ${by}` });
  return updated;
}

export function hasPermission(id: string, permission: AppPermission): boolean {
  return apps.get(id)?.grants.includes(permission) ?? false;
}

/** Launch gate — refuses to launch unless declared permissions are granted. */
export function launchApp(id: string, requester: string): { launched: boolean; missing: AppPermission[] } {
  const app = apps.get(id);
  if (!app) return { launched: false, missing: [] };
  if (app.status === "disabled" || app.status === "uninstalled") {
    audit("apps", "app:launch-denied", { ok: false, detail: `${id} status=${app.status}` });
    return { launched: false, missing: [] };
  }
  const missing = app.manifest.permissions.filter((p) => !app.grants.includes(p));
  if (missing.length > 0) {
    audit("apps", "app:launch-denied", { ok: false, detail: `${id} missing ${missing.join(",")}` });
    return { launched: false, missing };
  }
  audit("apps", "app:launched", { ok: true, detail: `${id} by ${requester}` });
  return { launched: true, missing: [] };
}

// ---- config -------------------------------------------------------------------

export function getAppConfig(id: string, key: string): string | undefined {
  return apps.get(id)?.config[key];
}

export function setAppConfig(id: string, key: string, value: string, by: string): InstalledApp | null {
  const app = apps.get(id);
  if (!app) return null;
  const updated: InstalledApp = { ...app, config: { ...app.config, [key]: value } };
  apps.set(id, updated);
  audit("apps", "app:config", { ok: true, detail: `${id} ${key} by ${by}` });
  return updated;
}

// ---- health -------------------------------------------------------------------

export function reportHealth(id: string, ok: boolean, detail: string): InstalledApp | null {
  const app = apps.get(id);
  if (!app) return null;
  const updated: InstalledApp = { ...app, health: { lastCheck: Date.now(), ok, detail } };
  apps.set(id, updated);
  audit("apps", "app:health", { ok, detail: `${id} ${detail}` });
  return updated;
}

export function appHealth(id: string): InstalledApp["health"] {
  return apps.get(id)?.health ?? { lastCheck: null, ok: null, detail: "unknown app" };
}

// ---- updates -------------------------------------------------------------------

export async function stageUpdate(id: string, newManifest: AppManifest, by: string, updateSignatureHex?: string, publicKeyJwk?: JsonWebKey): Promise<{ staged: boolean; message: string }> {
  const app = apps.get(id);
  if (!app) return { staged: false, message: "unknown app" };
  if (newManifest.permissions.some((p) => !app.manifest.permissions.includes(p))) {
    audit("apps", "app:update-denied", { ok: false, detail: `${id} requests new permissions` });
    return { staged: false, message: "update adds permissions not in the original manifest — operator review required" };
  }
  // A verified app must be updated with a valid signature from the SAME key.
  if (app.signature.status === "verified") {
    if (!updateSignatureHex || !publicKeyJwk) {
      audit("apps", "app:update-denied", { ok: false, detail: `${id} signed app requires a signed update` });
      return { staged: false, message: "signed app requires a valid update signature from the same key" };
    }
    const signatureValid = await verifyManifest(newManifest, publicKeyJwk, updateSignatureHex);
    const sameKey = (await jwkKeyId(publicKeyJwk)) === app.signature.keyId;
    if (!signatureValid || !sameKey) {
      audit("apps", "app:update-denied", { ok: false, detail: `${id} bad update signature (valid=${signatureValid} sameKey=${sameKey})` });
      return { staged: false, message: "update signature invalid or from a different key — refused" };
    }
  }
  const updated: InstalledApp = {
    ...app,
    manifest: newManifest,
    versionHistory: [...app.versionHistory, { version: newManifest.version, appliedAt: Date.now() }],
  };
  apps.set(id, updated);
  audit("apps", "app:updated", { ok: true, detail: `${id} → ${newManifest.version} by ${by}` });
  return { staged: true, message: `${id} updated to ${newManifest.version}` };
}