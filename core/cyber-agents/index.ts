/* VYOM Cyber Agents — nine least-privilege agents operating through AgentOS.
   Registration wires the agents, their tools, and the standard operation set.
   An agent is inert until the OPERATOR authorizes it for a concrete scope:
   authorizeAgent issues a time-bound grant carrying the agent's declared
   capabilities. Every tool call then re-verifies the agent's target scope and
   runs through the full cyber pipeline (authn → scope → capability →
   confirmation → execution → logging → verification). */

import { registerAgent, listAgents, getAgent } from "@/core/agents/registry";
import { issueGrant, revokeGrant, listGrants } from "@/core/cyber/authorization";
import type { AuthorizationGrant } from "@/core/cyber/types";
import { getScope } from "@/core/cyber/scope";
import { registerStandardOperations } from "@/core/cyber";
import { withLimits, DEFAULT_POLICY } from "@/core/policies/defaults";
import { audit } from "@/core/security/audit-log";
import { CYBER_AGENT_DEFS } from "./defs";
import { registerCyberAgentTools, setAgentProfile, getAgentProfile, setAgentGrant, getAgentGrant, addAgentScope, addAgentLab } from "./tools";

let initialized = false;

export function ensureRegistered(): void {
  if (initialized) return;
  initialized = true;
  registerStandardOperations();
  registerCyberAgentTools();
  for (const def of CYBER_AGENT_DEFS) {
    registerAgent({
      ...def.agent,
      resourceLimits: withLimits({ maxSteps: 6, maxToolCalls: 12, maxTokens: 5000 }),
      timeoutMs: def.timeoutMs ?? 30_000,
      policy: { ...DEFAULT_POLICY, execution: def.policy },
    });
    setAgentProfile(def.agent.id, def.profile);
  }
  audit("cyber-agents", "agents:registered", { ok: true, detail: `${CYBER_AGENT_DEFS.length} agents` });
}

export function agents() {
  ensureRegistered();
  return listAgents().filter((a) => a.id.startsWith("agent.cyber-"));
}

export function profileOf(agentId: string) {
  ensureRegistered();
  return getAgentProfile(agentId);
}

/**
 * Operator authorization: declares the scope in the agent's target scope (if
 * not already there), optionally confines the agent to labs, and binds a
 * time-limited grant carrying exactly the agent's declared capabilities.
 * Every step is audited.
 */
export function authorizeAgent(
  agentId: string,
  scopeId: string,
  opts: { ttlMs?: number; labIds?: string[] } = {}
): AuthorizationGrant {
  ensureRegistered();
  const profile = getAgentProfile(agentId);
  if (!profile) throw new Error(`no cyber profile for agent '${agentId}'`);
  if (!getScope(scopeId)) throw new Error(`unknown scope '${scopeId}'`);
  if (!profile.scopeIds.includes(scopeId)) {
    addAgentScope(agentId, scopeId);
    audit("cyber-agents", `declare-scope:${agentId}`, { ok: true, detail: scopeId });
  }
  for (const labId of opts.labIds ?? []) {
    if (!profile.labIds.includes(labId)) {
      addAgentLab(agentId, labId);
      audit("cyber-agents", `declare-lab:${agentId}`, { ok: true, detail: labId });
    }
  }
  const grant = issueGrant({
    operator: agentId,
    scopeId,
    capabilities: profile.capabilities,
    ttlMs: opts.ttlMs ?? 1_800_000,
  });
  setAgentGrant(agentId, grant.id);
  audit("cyber-agents", `authorize:${agentId}`, { ok: true, detail: `scope=${scopeId} grant=${grant.id}` });
  return grant;
}

export function revokeAgentAuthorization(agentId: string): boolean {
  const grantId = getAgentGrant(agentId);
  if (!grantId) return false;
  const ok = revokeGrant(grantId);
  setAgentGrant(agentId, grantId);
  audit("cyber-agents", `revoke:${agentId}`, { ok, detail: grantId });
  return ok;
}

export function activeGrant(agentId: string): AuthorizationGrant | undefined {
  const grantId = getAgentGrant(agentId);
  if (!grantId) return undefined;
  return listGrants().find((g) => g.id === grantId && !g.revoked && g.expiresAt > Date.now());
}

export const cyberAgents = {
  ensureRegistered,
  agents,
  getAgent,
  profileOf,
  authorizeAgent,
  revokeAgentAuthorization,
  activeGrant,
  grants: listGrants,
};