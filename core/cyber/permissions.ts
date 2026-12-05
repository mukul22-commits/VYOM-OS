/* Cyber permission engine — the capability registry. Capabilities are the
   only currency of the cyber core: an operation declares the capability it
   needs, a grant carries capabilities, and the pipeline denies anything that
   does not intersect. */

import { audit } from "../security/audit-log";
import type { ImpactLevel } from "./types";

export interface CyberCapability {
  id: string;
  description: string;
  impact: ImpactLevel;
}

export const CYBER_CAPABILITIES: CyberCapability[] = [
  { id: "soc.read", description: "Read SOC alerts, logs, and timelines", impact: "low" },
  { id: "soc.write", description: "Update alert state and add investigation notes", impact: "medium" },
  { id: "hunt.run", description: "Run threat-hunting queries over ingested logs", impact: "low" },
  { id: "detect.write", description: "Create and enable detection rules", impact: "medium" },
  { id: "dfir.write", description: "Register evidence, verify hashes, build timelines", impact: "medium" },
  { id: "ti.enrich", description: "Enrich and score indicators from feeds", impact: "low" },
  { id: "vm.assess", description: "Run vulnerability/config assessments on scoped targets", impact: "medium" },
  { id: "web.assess", description: "Run web security assessment workflows (input-driven)", impact: "medium" },
  { id: "network.assess", description: "Run network security assessment workflows (input-driven)", impact: "medium" },
  { id: "cloud.assess", description: "Run cloud configuration assessment workflows", impact: "medium" },
  { id: "lab.run", description: "Execute lab-bound, isolated practice operations", impact: "high" },
  { id: "report.write", description: "Generate and export security reports", impact: "low" },
];

export function capability(id: string): CyberCapability | undefined {
  return CYBER_CAPABILITIES.find((c) => c.id === id);
}

export function allCapabilities(): CyberCapability[] {
  return [...CYBER_CAPABILITIES];
}

/** Stage 4 — Permission Engine: capability must be present in the grant. */
export function checkCapability(grant: { capabilities: string[] }, required: string): void {
  if (!grant.capabilities.includes(required)) {
    audit("cyber", "permission:denied", { ok: false, detail: `capability '${required}' not granted` });
    throw new Error(`capability '${required}' not granted`);
  }
}