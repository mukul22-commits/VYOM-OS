/* Cyber agent tools — thin, structured wrappers over the cyber pipeline.
   Every tool enforces the agent's TARGET SCOPE *before* invoking the
   operation (belt) and reports the verification result; agents also learn to
   call `cyber.verify-scope` declaratively first (suspenders). Operations are
   resolved through the pipeline with the agent's grant, so authorization,
   scope, capability, confirmation, logging, and verification all still apply. */

import { getTool, registerTool } from "@/core/tools/registry";
import type { Tool, ToolContext, ToolResult } from "@/core/tools/types";
import { runCyberOp } from "@/core/cyber/pipeline";
import { getScope, getTarget } from "@/core/cyber/scope";
import { getLab, isLabTarget } from "@/core/cyber-lab";
import { audit } from "@/core/security/audit-log";
import type { CyberAgentProfile } from "./defs";

/** Per-agent profile, keyed by agent id. */
const profiles = new Map<string, CyberAgentProfile>();
/** Operator-issued grant bound to each agent (set by authorizeAgent). */
const grants = new Map<string, string>();

export function setAgentProfile(agentId: string, profile: CyberAgentProfile): void {
  profiles.set(agentId, profile);
}

export function getAgentProfile(agentId: string): CyberAgentProfile | undefined {
  return profiles.get(agentId);
}

/** Operator action: declare a scope the agent may operate in. Audited by the
 *  caller (authorizeAgent) — this mutates the agent's target scope. */
export function addAgentScope(agentId: string, scopeId: string): void {
  const profile = profiles.get(agentId);
  if (!profile) throw new Error(`no cyber profile for agent '${agentId}'`);
  if (!profile.scopeIds.includes(scopeId)) {
    profiles.set(agentId, { ...profile, scopeIds: [...profile.scopeIds, scopeId] });
  }
}

/** Operator action: confine the agent to an additional lab (confinement). */
export function addAgentLab(agentId: string, labId: string): void {
  const profile = profiles.get(agentId);
  if (!profile) throw new Error(`no cyber profile for agent '${agentId}'`);
  if (!profile.labIds.includes(labId)) {
    profiles.set(agentId, { ...profile, labIds: [...profile.labIds, labId] });
  }
}

export function agentProfiles(): ReadonlyMap<string, CyberAgentProfile> {
  return profiles;
}

export function setAgentGrant(agentId: string, grantId: string): void {
  grants.set(agentId, grantId);
}

export function getAgentGrant(agentId: string): string | undefined {
  return grants.get(agentId);
}

/** Scope pre-verification — runs before ANY op is dispatched. */
export function verifyAgentTarget(agentId: string, targetId: string, labId?: string): { allowed: boolean; reason?: string } {
  const profile = profiles.get(agentId);
  if (!profile) return { allowed: false, reason: `no cyber profile for agent '${agentId}'` };

  const inScope = profile.scopeIds.some((sid) => {
    const scope = getScope(sid);
    if (!scope) return false;
    return getTarget(scope, targetId) !== undefined;
  });
  if (!inScope) {
    return { allowed: false, reason: `target '${targetId}' is outside the agent's declared scope` };
  }

  if (labId) {
    const labDef = getLab(labId);
    if (!labDef) return { allowed: false, reason: `unknown lab '${labId}'` };
    if (!profile.labIds.includes(labId)) return { allowed: false, reason: `lab '${labId}' not in agent's lab scope` };
    if (!isLabTarget(labDef, targetId)) return { allowed: false, reason: `target '${targetId}' is not confined to lab '${labId}'` };
  }
  return { allowed: true };
}

interface CyberToolCtx {
  agentId: string;
  op: string;
  requiresConfirmation?: boolean;
  auditLabel: string;
}

async function dispatch(
  input: Record<string, unknown>,
  ctx: CyberToolCtx,
  signal?: AbortSignal,
  operatorApproved = false
): Promise<ToolResult> {
  const targetId = String(input.targetId ?? "");
  const labId = typeof input.labId === "string" ? input.labId : undefined;

  const grantId = grants.get(ctx.agentId);
  if (!grantId) {
    audit("cyber-agents", "denied:authorization", { ok: false, detail: `${ctx.agentId} has no operator-issued grant` });
    return { ok: false, error: "agent is not authorized: no operator-issued grant for this agent" };
  }

  const verdict = verifyAgentTarget(ctx.agentId, targetId, labId);
  if (!verdict.allowed) {
    audit("cyber-agents", `denied:scope`, { ok: false, detail: `${ctx.agentId} → ${targetId}: ${verdict.reason}` });
    return { ok: false, error: `scope denied: ${verdict.reason}` };
  }
  audit("cyber-agents", "scope:verified", { ok: true, detail: `${ctx.agentId} → ${targetId}` });

  const result = await runCyberOp(
    {
      op: ctx.op,
      targetId,
      operator: ctx.agentId,
      grantId,
      confirmation: ctx.requiresConfirmation ? operatorApproved : undefined,
      input: { ...input, labId },
    },
    signal
  );

  return result.ok
    ? { ok: true, data: result.output ?? {} }
    : { ok: false, error: `${result.error ?? "operation failed"} (stage: ${result.stage})` };
}

function cyberTool(tool: Tool): void {
  registerTool(tool);
}

/** Register the nine agents' tools. Idempotent for repeated setups. */
export function registerCyberAgentTools(): void {
  const exists = (id: string) => getTool(id) !== undefined;

  const mk = (id: string, name: string, description: string, op: string, opts: { confirmation?: boolean } = {}): Tool => ({
    id,
    name,
    description,
    keywords: [],
    risk: opts.confirmation ? "high" : "medium",
    execute: async (input: unknown, ctx: ToolContext, signal?: AbortSignal) =>
      dispatch(
        (input as Record<string, unknown>) ?? {},
        { agentId: ctx.agentId, op, requiresConfirmation: opts.confirmation, auditLabel: id },
        signal,
        ctx.operatorApproved
      ),
  });

  if (!exists("cyber.verify-scope")) {
    cyberTool({
      id: "cyber.verify-scope",
      name: "Verify target scope",
      description: "Declaratively verify that a target is inside the agent's authorized scope (and lab, when given) before any other cyber tool call. Must be the first call for any target.",
      keywords: [],
      risk: "safe",
      execute: async (input: unknown, ctx) => {
        const inputObj = (input as Record<string, unknown>) ?? {};
        const targetId = String(inputObj.targetId ?? "");
        const labId = typeof inputObj.labId === "string" ? inputObj.labId : undefined;
        const verdict = verifyAgentTarget(ctx.agentId, targetId, labId);
        audit("cyber-agents", "verify-scope", { ok: verdict.allowed, detail: `${ctx.agentId} → ${targetId} lab=${labId ?? "none"}` });
        return verdict.allowed
          ? { ok: true, output: { allowed: true, scopeIds: getAgentProfile(ctx.agentId)?.scopeIds ?? [], labId } }
          : { ok: false, error: `scope denied: ${verdict.reason}` };
      },
    });
  }

  if (!exists("cyber.soc-list-alerts")) cyberTool(mk("cyber.soc-list-alerts", "List SOC alerts", "List open/closed alerts from the SOC queue.", "soc.list-alerts"));
  if (!exists("cyber.soc-timeline")) cyberTool(mk("cyber.soc-timeline", "Alert timeline", "Build the log/alert timeline for an alert id.", "soc.timeline"));
  if (!exists("cyber.soc-correlate")) cyberTool(mk("cyber.soc-correlate", "Run correlation", "Run enabled detection rules over the ingested logs.", "soc.correlate"));
  if (!exists("cyber.soc-hunt")) cyberTool(mk("cyber.soc-hunt", "Threat hunt", "Search ingested logs with a regex pattern.", "soc.hunt"));

  if (!exists("cyber.ti-enrich")) cyberTool(mk("cyber.ti-enrich", "Enrich indicator", "Enrich an indicator from the intelligence corpus.", "ti.enrich"));
  if (!exists("cyber.ti-ingest-ioc")) cyberTool(mk("cyber.ti-ingest-ioc", "Ingest indicator", "Add an indicator to the corpus with provenance.", "ti.ingest-ioc"));
  if (!exists("cyber.ti-report")) cyberTool(mk("cyber.ti-report", "Intel report", "Generate the threat intelligence report.", "ti.report"));

  if (!exists("cyber.dfir-create-case")) cyberTool(mk("cyber.dfir-create-case", "Create DFIR case", "Open a new investigation case.", "dfir.create-case"));
  if (!exists("cyber.dfir-register-evidence")) cyberTool(mk("cyber.dfir-register-evidence", "Register evidence", "Register evidence with mandatory SHA-256 verification.", "dfir.register-evidence", { confirmation: true }));
  if (!exists("cyber.dfir-verify-evidence")) cyberTool(mk("cyber.dfir-verify-evidence", "Verify evidence", "Re-verify a registered evidence artifact's hash.", "dfir.verify-evidence"));
  if (!exists("cyber.dfir-report")) cyberTool(mk("cyber.dfir-report", "Forensic report", "Generate a forensic report for a case.", "dfir.report"));

  if (!exists("cyber.assess-http")) cyberTool(mk("cyber.assess-http", "HTTP assessment", "Assess HTTP response header configuration.", "assess.http-headers"));
  if (!exists("cyber.assess-tls")) cyberTool(mk("cyber.assess-tls", "TLS assessment", "Assess TLS configuration.", "assess.tls"));
  if (!exists("cyber.assess-cloud")) cyberTool(mk("cyber.assess-cloud", "Cloud assessment", "Assess cloud configuration posture.", "assess.cloud"));
  if (!exists("cyber.assess-config")) cyberTool(mk("cyber.assess-config", "Config baseline", "Compare configuration against a baseline.", "assess.config-baseline"));
  if (!exists("cyber.verify-remediation")) cyberTool(mk("cyber.verify-remediation", "Verify remediation", "Re-check a finding's remediation.", "verify.remediation"));
  if (!exists("cyber.parse-scan")) cyberTool(mk("cyber.parse-scan", "Parse scan fixture", "Parse a port-scan output fixture into findings.", "parse.port-scan"));

  if (!exists("cyber.lab-session-start")) cyberTool(mk("cyber.lab-session-start", "Start lab session", "Start an authorized lab session.", "lab.session-start", { confirmation: true }));
  if (!exists("cyber.lab-session-end")) cyberTool(mk("cyber.lab-session-end", "End lab session", "End an authorized lab session.", "lab.session-end"));
  if (!exists("cyber.lab-flag-check")) cyberTool(mk("cyber.lab-flag-check", "Check CTF flag", "Validate a CTF flag against the lab's format.", "lab.flag-check", { confirmation: true }));

  audit("cyber-agents", "tools:registered", { ok: true, detail: "cyber tool set" });
}