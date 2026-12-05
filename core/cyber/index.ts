/* VYOM Cybersecurity Core — facade. Everything runs through the six-stage
   pipeline (authorization → scope → permission → execution → logging →
   verification). The facade registers the operation set, scope and grant
   management, and exposes the SOC / DFIR / TI / lab / assessment domains. */

import { audit } from "@/core/security/audit-log";
import * as scopeApi from "./scope";
import * as authzApi from "./authorization";
import * as permApi from "./permissions";
import * as opApi from "./operations";
import { runCyberOp } from "./pipeline";
import * as soc from "@/core/soc";
import * as dfir from "@/core/dfir";
import * as ti from "@/core/threat-intelligence";
import * as lab from "@/core/cyber-lab";
import * as assessments from "@/core/security-testing/assessments";
import type { ScopeDefinition, AuthorizationGrant, CyberOperationDef, CyberOpResult } from "./types";

/** Register the standard, safe operation set. */
export function registerStandardOperations(): void {
  const reg = (def: CyberOperationDef) => opApi.registerOperation(def);

  reg({
    id: "assess.http-headers", name: "HTTP header assessment", category: "red", impact: "medium",
    requiredCapability: "web.assess", requiresConfirmation: false,
    execute: (input: unknown) => {
      const { headers, target } = input as { headers: Record<string, string>; target: string };
      return assessments.assessHttpHeaders(headers, target);
    },
  });
  reg({
    id: "assess.tls", name: "TLS configuration assessment", category: "red", impact: "medium",
    requiredCapability: "network.assess", requiresConfirmation: false,
    execute: (input: unknown) => {
      const { config, target } = input as { config: Parameters<typeof assessments.assessTlsConfig>[0]; target: string };
      return assessments.assessTlsConfig(config, target);
    },
  });
  reg({
    id: "assess.cloud", name: "Cloud configuration assessment", category: "red", impact: "medium",
    requiredCapability: "cloud.assess", requiresConfirmation: false,
    execute: (input: unknown) => {
      const { config, target } = input as { config: Parameters<typeof assessments.assessCloudConfig>[0]; target: string };
      return assessments.assessCloudConfig(config, target);
    },
  });
  reg({
    id: "assess.config-baseline", name: "Configuration baseline check", category: "red", impact: "medium",
    requiredCapability: "vm.assess", requiresConfirmation: false,
    execute: (input: unknown) => {
      const { baseline, current, target } = input as {
        baseline: Record<string, string>; current: Record<string, string>; target: string;
      };
      return assessments.assessConfigBaseline(baseline, current, target);
    },
  });
  reg({
    id: "verify.remediation", name: "Remediation verification", category: "vm", impact: "low",
    requiredCapability: "vm.assess", requiresConfirmation: false,
    execute: (input: unknown) => {
      const { issue, current, checks, target } = input as {
        issue: assessments.AssessmentFinding; current: Record<string, string>;
        checks: Record<string, (v: string | undefined) => boolean>; target: string;
      };
      const { fixed, detail } = assessments.verifyRemediation(issue, current, checks);
      return { ok: true, verified: fixed, data: { fixed, detail } };
    },
  });
  reg({
    id: "parse.port-scan", name: "Parse port-scan fixture", category: "red", impact: "low",
    requiredCapability: "network.assess", requiresConfirmation: false,
    execute: (input: unknown) => {
      const { output, target } = input as { output: string; target: string };
      return assessments.parsePortScan(output, target);
    },
  });

  reg({
    id: "soc.list-alerts", name: "List SOC alerts", category: "blue", impact: "low",
    requiredCapability: "soc.read", requiresConfirmation: false,
    execute: () => ({ ok: true, verified: true, data: { alerts: soc.listAlerts() } }),
  });
  reg({
    id: "soc.set-alert-state", name: "Update alert state", category: "blue", impact: "medium",
    requiredCapability: "soc.write", requiresConfirmation: true,
    execute: (input: unknown) => {
      const { alertId, state } = input as { alertId: string; state: Parameters<typeof soc.setAlertState>[1] };
      const updated = soc.setAlertState(alertId, state);
      return updated
        ? { ok: true, verified: true, data: { state: updated.state } }
        : { ok: false, verified: false, error: "alert not found" };
    },
  });
  reg({
    id: "soc.hunt", name: "Threat hunt", category: "blue", impact: "low",
    requiredCapability: "hunt.run", requiresConfirmation: false,
    execute: (input: unknown) => {
      const { pattern, source } = input as { pattern: string; source?: string };
      const result = soc.hunt(new RegExp(pattern, "i"), source);
      return { ok: true, verified: true, data: result };
    },
  });
  reg({
    id: "soc.correlate", name: "Run correlation rules", category: "blue", impact: "medium",
    requiredCapability: "soc.write", requiresConfirmation: false,
    execute: () => ({ ok: true, verified: true, data: { raised: soc.correlate() } }),
  });
  reg({
    id: "soc.timeline", name: "Alert timeline", category: "blue", impact: "low",
    requiredCapability: "soc.read", requiresConfirmation: false,
    execute: (input: unknown) => {
      const { alertId } = input as { alertId: string };
      return { ok: true, verified: true, data: { timeline: soc.buildTimeline(alertId) } };
    },
  });

  reg({
    id: "dfir.create-case", name: "Create DFIR case", category: "dfir", impact: "medium",
    requiredCapability: "dfir.write", requiresConfirmation: false,
    execute: (input: unknown) => {
      const { title, investigator } = input as { title: string; investigator: string };
      const dfirCase = dfir.createCase({ title, investigator });
      return { ok: true, verified: true, data: { caseId: dfirCase.id } };
    },
  });
  reg({
    id: "dfir.register-evidence", name: "Register evidence (hash verified)", category: "dfir", impact: "high",
    requiredCapability: "dfir.write", requiresConfirmation: true,
    execute: async (input: unknown) => {
      const { caseId, name, content, actor } = input as { caseId: string; name: string; content: string; actor: string };
      const { evidence: rec, hashMatches } = await dfir.registerEvidence({ caseId, name, content }, actor);
      return { ok: true, verified: hashMatches, data: { evidenceId: rec.id, sha256: rec.sha256 } };
    },
  });
  reg({
    id: "dfir.verify-evidence", name: "Verify evidence hash", category: "dfir", impact: "low",
    requiredCapability: "dfir.write", requiresConfirmation: false,
    execute: async (input: unknown) => {
      const { evidenceId, content } = input as { evidenceId: string; content: string };
      const { id, matches } = await dfir.verifyEvidence(evidenceId, content);
      return { ok: true, verified: matches, data: { id, matches } };
    },
  });
  reg({
    id: "dfir.report", name: "Generate forensic report", category: "report", impact: "low",
    requiredCapability: "report.write", requiresConfirmation: false,
    execute: (input: unknown) => {
      const { caseId } = input as { caseId: string };
      const report = dfir.generateReport(caseId);
      return { ok: true, verified: true, data: { report } };
    },
  });

  reg({
    id: "ti.ingest-ioc", name: "Ingest indicator", category: "intel", impact: "low",
    requiredCapability: "ti.enrich", requiresConfirmation: false,
    execute: (input: unknown) => {
      const { value, source, tags } = input as { value: string; source: string; tags?: string[] };
      const ioc = ti.addIoc({ value, source, tags });
      return { ok: true, verified: true, data: { iocId: ioc.id, type: ioc.type } };
    },
  });
  reg({
    id: "ti.enrich", name: "Enrich indicator", category: "intel", impact: "low",
    requiredCapability: "ti.enrich", requiresConfirmation: false,
    execute: (input: unknown) => {
      const { value } = input as { value: string };
      const ioc = ti.findIoc(value);
      if (!ioc) return { ok: false, verified: false, error: `indicator '${value}' not in corpus` };
      const enriched = ti.enrich(ioc);
      return { ok: true, verified: true, data: { ...enriched, score: ti.scoreIoc(ioc) } };
    },
  });
  reg({
    id: "ti.report", name: "Generate intelligence report", category: "report", impact: "low",
    requiredCapability: "report.write", requiresConfirmation: false,
    execute: () => ({ ok: true, verified: true, data: { report: ti.generateIntelReport() } }),
  });

  reg({
    id: "lab.session-start", name: "Start lab session", category: "lab", impact: "high",
    requiredCapability: "lab.run", requiresConfirmation: true,
    execute: (input: unknown) => {
      const { labId, operator } = input as { labId: string; operator: string };
      const session = lab.startSession(labId, operator);
      return { ok: true, verified: true, data: { sessionId: session.id } };
    },
  });
  reg({
    id: "lab.session-end", name: "End lab session", category: "lab", impact: "medium",
    requiredCapability: "lab.run", requiresConfirmation: false,
    execute: (input: unknown) => {
      const { sessionId } = input as { sessionId: string };
      const session = lab.endSession(sessionId);
      return session ? { ok: true, verified: true, data: { endedAt: session.endedAt } } : { ok: false, verified: false, error: "session not found" };
    },
  });
  reg({
    id: "lab.flag-check", name: "Validate CTF flag", category: "lab", impact: "high",
    requiredCapability: "lab.run", requiresConfirmation: true,
    execute: (input: unknown) => {
      const { labId, flag } = input as { labId: string; flag: string };
      const labDef = lab.getLab(labId);
      if (!labDef) return { ok: false, verified: false, error: `unknown lab '${labId}'` };
      const result = lab.checkFlag(labDef, flag);
      return { ok: result.ok, verified: result.ok, data: result, error: result.ok ? undefined : result.reason };
    },
  });

  audit("cyber", "operations:registered", { ok: true, detail: String(opApi.listOperations().length) });
}

export const cyberOS = {
  // pipeline
  runOp: (req: Parameters<typeof runCyberOp>[0], signal?: AbortSignal): Promise<CyberOpResult> =>
    runCyberOp(req, signal),

  // authorization + scope
  defineScope: (def: ScopeDefinition): ScopeDefinition => scopeApi.defineScope(def),
  scopes: scopeApi.listScopes,
  getScope: scopeApi.getScope,
  issueGrant: (input: { operator: string; scopeId: string; capabilities: string[]; ttlMs?: number }): AuthorizationGrant =>
    authzApi.issueGrant(input),
  revokeGrant: authzApi.revokeGrant,
  grants: authzApi.listGrants,
  getGrant: authzApi.getGrant,

  // permission engine
  capabilities: permApi.allCapabilities,
  capability: permApi.capability,

  // operations
  operations: opApi.listOperations,
  getOperation: opApi.getOperation,
  registerOperation: opApi.registerOperation,
  registerStandardOperations,

  // domains
  soc,
  dfir,
  ti,
  lab,
  assessments,
};

export type {
  ScopeDefinition,
  AuthorizationGrant,
  CyberOperationDef,
  CyberOpRequest,
  CyberOpResult,
  CyberTarget,
} from "./types";