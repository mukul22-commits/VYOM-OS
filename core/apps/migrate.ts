/* Migration of existing VYOM modules into the app ecosystem. Each existing
   module becomes a SYSTEM app with explicit, audited grants matching the
   permissions it actually uses. The modules/registry and panels are untouched
   — this layer is additive and visible in the apps panel. Grants are
   revocable there; revocation does not change the module's own code paths. */

import { registerApp } from "./registry";
import type { AppManifest, AppPermission } from "./types";

interface SystemAppSpec {
  manifest: AppManifest;
  grants: AppPermission[];
}

const SYSTEM_APPS: SystemAppSpec[] = [
  {
    manifest: {
      id: "app.personal",
      name: "Personal OS",
      version: "1.0.0",
      description: "Personal dashboard, planner, notes, and assistant.",
      permissions: ["storage", "ai", "notifications"],
      tools: ["search", "query"],
      storage: { scoped: true },
      capabilities: ["personal"],
      securityPolicy: { signed: true, publisher: "vyom-core", networkPolicy: "none" },
    },
    grants: ["storage", "ai", "notifications"],
  },
  {
    manifest: {
      id: "app.memory",
      name: "Memory & Knowledge Fabric",
      version: "1.0.0",
      description: "Semantic memory, knowledge graph, and memory recall.",
      permissions: ["storage", "ai"],
      tools: ["search"],
      storage: { scoped: true },
      capabilities: ["memory"],
      securityPolicy: { signed: true, publisher: "vyom-core", networkPolicy: "none" },
    },
    grants: ["storage", "ai"],
  },
  {
    manifest: {
      id: "app.cyber",
      name: "Cyber Operations",
      version: "1.0.0",
      description: "Cybersecurity pipeline, scopes, grants, and lab.",
      permissions: ["cyber-tools", "storage", "ai", "network"],
      tools: ["run-cyber-op"],
      storage: { scoped: true },
      capabilities: ["cyber"],
      securityPolicy: { signed: true, publisher: "vyom-core", networkPolicy: "restricted" },
    },
    grants: ["cyber-tools", "storage", "ai"],
  },
  {
    manifest: {
      id: "app.soc",
      name: "SOC Command Center",
      version: "1.0.0",
      description: "Alert queue, correlation, incidents, and timelines.",
      permissions: ["storage", "cyber-tools", "ai"],
      tools: ["search", "correlate"],
      storage: { scoped: true },
      capabilities: ["soc"],
      securityPolicy: { signed: true, publisher: "vyom-core", networkPolicy: "none" },
    },
    grants: ["storage", "cyber-tools", "ai"],
  },
  {
    manifest: {
      id: "app.dfir",
      name: "DFIR Workspace",
      version: "1.0.0",
      description: "Case management, evidence registry, and custody.",
      permissions: ["storage", "files", "ai"],
      tools: ["register-evidence"],
      storage: { scoped: true },
      capabilities: ["dfir"],
      securityPolicy: { signed: true, publisher: "vyom-core", networkPolicy: "none" },
    },
    grants: ["storage", "files", "ai"],
  },
  {
    manifest: {
      id: "app.threat-intel",
      name: "Threat Intelligence",
      version: "1.0.0",
      description: "IOC database, campaigns, actors, and MITRE mapping.",
      permissions: ["storage", "ai", "network"],
      tools: ["search"],
      storage: { scoped: true },
      capabilities: ["threat-intel"],
      securityPolicy: { signed: true, publisher: "vyom-core", networkPolicy: "restricted" },
    },
    grants: ["storage", "ai"],
  },
  {
    manifest: {
      id: "app.vision",
      name: "Vision & Multimodal",
      version: "1.0.0",
      description: "Camera/screen sessions, OCR, document understanding.",
      permissions: ["camera", "screen", "mic", "storage", "ai"],
      tools: ["vision-analyze"],
      storage: { scoped: true },
      capabilities: ["vision", "multimodal"],
      securityPolicy: { signed: true, publisher: "vyom-core", networkPolicy: "none" },
    },
    grants: ["camera", "screen", "mic", "storage", "ai"],
  },
  {
    manifest: {
      id: "app.developer",
      name: "Developer OS",
      version: "1.0.0",
      description: "Repository workspace, analysis, and developer tools.",
      permissions: ["storage", "files", "ai", "network"],
      tools: ["code-search", "run-tests"],
      storage: { scoped: true },
      capabilities: ["developer"],
      securityPolicy: { signed: true, publisher: "vyom-core", networkPolicy: "restricted" },
    },
    grants: ["storage", "files", "ai"],
  },
];

let migrated = false;

/** Idempotent migration — registers all system apps once. */
export function migrateSystemApps(by = "vyom-core"): { registered: number; existing: number } {
  let registered = 0;
  let existing = 0;
  for (const spec of SYSTEM_APPS) {
    try {
      registerApp(spec.manifest, by, true, spec.grants);
      registered += 1;
    } catch {
      existing += 1;
    }
  }
  migrated = true;
  return { registered, existing };
}

export function isMigrated(): boolean {
  return migrated;
}