/* Phase 14 — Application ecosystem. Covers system app migration, third-party
   install with zero grants, permission grant/revoke, the launch gate,
   lifecycle, config, health, updates, and uninstall protection for system
   apps. Existing modules are not broken by migration. */

import { describe, expect, it, beforeAll } from "vitest";
import { vault } from "../core/security/vault";
import {
  registerApp,
  listApps,
  getApp,
  enableApp,
  disableApp,
  uninstallApp,
  grantPermission,
  revokePermission,
  launchApp,
  hasPermission,
  setAppConfig,
  reportHealth,
  stageUpdate,
  unregisterApp,
} from "../core/apps/registry";
import { migrateSystemApps, isMigrated } from "../core/apps/migrate";
import { APP_PERMISSION_LABELS } from "../core/apps/types";
import type { AppManifest } from "../core/apps/types";

const THIRD_PARTY: AppManifest = {
  id: "app.demo",
  name: "Demo",
  version: "0.1.0",
  description: "demo app",
  permissions: ["files", "camera"],
  tools: ["search"],
  capabilities: ["demo"],
  securityPolicy: { signed: false, publisher: "someone", networkPolicy: "none" },
};

beforeAll(async () => {
  await vault.wipe();
  await vault.create("apps test secret 77");
});

describe("system app migration", () => {
  it("migrates existing modules as system apps with explicit grants", () => {
    const result = migrateSystemApps("test-runner");
    expect(result.registered).toBe(8);
    expect(isMigrated()).toBe(true);
    const app = getApp("app.cyber");
    expect(app?.isSystem).toBe(true);
    expect(app?.grants).toContain("cyber-tools");
    expect(app?.grants).toContain("storage");
    expect(app?.manifest.securityPolicy.publisher).toBe("vyom-core");
  });

  it("is idempotent — re-running does not duplicate apps", () => {
    const before = listApps().length;
    const result = migrateSystemApps("test-runner");
    expect(result.registered).toBe(0);
    expect(listApps().length).toBe(before);
  });

  it("cannot uninstall system apps", () => {
    expect(() => uninstallApp("app.soc", "operator")).toThrow(/system app/);
  });

  it("labels every permission for the UI", () => {
    expect(APP_PERMISSION_LABELS.camera).toBe("Camera");
    expect(APP_PERMISSION_LABELS["cyber-tools"]).toBe("Cyber tools");
    expect(APP_PERMISSION_LABELS.credentials).toBe("Credentials");
  });
});

describe("third-party install and permissions", () => {
  it("installs third-party apps with ZERO grants", () => {
    const app = registerApp(THIRD_PARTY, "operator", false);
    expect(app.isSystem).toBe(false);
    expect(app.grants).toEqual([]);
    expect(app.status).toBe("installed");
  });

  it("refuses to launch without grants for every declared permission", () => {
    const result = launchApp(THIRD_PARTY.id, "operator");
    expect(result.launched).toBe(false);
    expect(result.missing.sort()).toEqual(["camera", "files"]);
  });

  it("grants one permission at a time and refuses undeclared ones", () => {
    grantPermission(THIRD_PARTY.id, "files", "operator");
    expect(hasPermission(THIRD_PARTY.id, "files")).toBe(true);
    expect(() => grantPermission(THIRD_PARTY.id, "network", "operator")).toThrow(/did not declare/);
    const result = launchApp(THIRD_PARTY.id, "operator");
    expect(result.launched).toBe(false);
    expect(result.missing).toEqual(["camera"]);
  });

  it("launches once fully granted and blocks after revocation", () => {
    grantPermission(THIRD_PARTY.id, "camera", "operator");
    expect(launchApp(THIRD_PARTY.id, "operator").launched).toBe(true);
    revokePermission(THIRD_PARTY.id, "camera", "operator");
    expect(launchApp(THIRD_PARTY.id, "operator").launched).toBe(false);
    expect(hasPermission(THIRD_PARTY.id, "camera")).toBe(false);
  });
});

describe("lifecycle, config, health, updates", () => {
  it("enables and disables apps and blocks launches when disabled", () => {
    enableApp(THIRD_PARTY.id, "operator");
    expect(getApp(THIRD_PARTY.id)?.status).toBe("enabled");
    disableApp(THIRD_PARTY.id, "operator");
    expect(launchApp(THIRD_PARTY.id, "operator").launched).toBe(false);
  });

  it("stores per-app config and health", () => {
    setAppConfig(THIRD_PARTY.id, "theme", "dark", "operator");
    expect(getApp(THIRD_PARTY.id)?.config.theme).toBe("dark");
    reportHealth(THIRD_PARTY.id, true, "all checks passed");
    const app = getApp(THIRD_PARTY.id)!;
    expect(app.health.ok).toBe(true);
    expect(app.health.lastCheck).not.toBeNull();
  });

  it("stages updates but refuses permission additions", async () => {
    const ok = await stageUpdate(THIRD_PARTY.id, { ...THIRD_PARTY, version: "0.2.0" }, "operator");
    expect(ok.staged).toBe(true);
    expect(getApp(THIRD_PARTY.id)?.manifest.version).toBe("0.2.0");
    expect(getApp(THIRD_PARTY.id)?.versionHistory.map((h) => h.version)).toEqual(["0.1.0", "0.2.0"]);
    const denied = await stageUpdate(THIRD_PARTY.id, { ...THIRD_PARTY, version: "1.0.0", permissions: ["files", "camera", "network"] }, "operator");
    expect(denied.staged).toBe(false);
    expect(denied.message).toContain("permissions not in the original manifest");
  });

  it("uninstalls third-party apps and clears grants", () => {
    const uninstalled = uninstallApp(THIRD_PARTY.id, "operator");
    expect(uninstalled?.status).toBe("uninstalled");
    expect(uninstalled?.grants).toEqual([]);
    unregisterApp(THIRD_PARTY.id);
    expect(getApp(THIRD_PARTY.id)).toBeUndefined();
  });
});

describe("existing modules are not broken", () => {
  it("migration does not affect the module registry or core modules", () => {
    expect(listApps().length).toBe(8);
    // the modules themselves still exist and are importable (smoke check)
    const { MODULES } = require("../modules/registry.ts") as typeof import("../modules/registry");
    expect(MODULES.length).toBeGreaterThanOrEqual(16);
    for (const mod of MODULES) {
      expect(mod.work.trim().length).toBeGreaterThan(5);
      expect(mod.category.trim().length).toBeGreaterThan(0);
      expect(mod.panel.trim().length).toBeGreaterThan(0);
    }
    for (const expectedId of ["ai", "comms", "personal", "memory", "agents", "vision", "cyber", "system"]) {
      expect(MODULES.some((m) => m.id === expectedId)).toBe(true);
    }
  });
});