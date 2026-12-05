/* Agent registry — every agent is registered here and resolved by unique id.
   Registration validates the id and policy so a malformed agent can never run.
   Runtime policy overrides (from the configuration UI) are applied on read and
   never mutate the registered base config. */

import type { ExecutionPolicy } from "@/core/policies/types";
import type { AgentConfig } from "./types";

const agents = new Map<string, AgentConfig>();
const overrides = new Map<string, { execution?: ExecutionPolicy; approvalTtlMs?: number }>();

export function registerAgent(agent: AgentConfig): void {
  if (!agent.id || !agent.id.startsWith("agent.")) {
    throw new Error(`agent id must be unique and prefixed 'agent.' (got '${agent.id}')`);
  }
  if (agents.has(agent.id)) {
    throw new Error(`agent already registered: ${agent.id}`);
  }
  if (agent.allowedTools.length === 0) {
    throw new Error(`agent '${agent.id}' has no allowed tools`);
  }
  if (!agent.auditIdentity) {
    throw new Error(`agent '${agent.id}' needs an audit identity`);
  }
  agents.set(agent.id, agent);
}

export function getAgent(id: string): AgentConfig | undefined {
  const base = agents.get(id);
  if (!base) return undefined;
  const patch = overrides.get(id);
  if (!patch) return base;
  return { ...base, policy: { ...base.policy, ...patch } };
}

export function listAgents(): AgentConfig[] {
  return [...agents.keys()].map((id) => getAgent(id)!);
}

export function setPolicyOverride(
  id: string,
  patch: { execution?: ExecutionPolicy; approvalTtlMs?: number }
): void {
  const base = agents.get(id);
  if (!base) throw new Error(`unknown agent '${id}'`);
  overrides.set(id, { ...overrides.get(id), ...patch });
}

export function policyOverride(id: string): { execution?: ExecutionPolicy; approvalTtlMs?: number } {
  return overrides.get(id) ?? {};
}

export function _resetAgents(): void {
  agents.clear();
  overrides.clear();
}