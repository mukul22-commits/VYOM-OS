/* Scope validation — the allowlist of environments where security operations
   may run. Scopes are explicit: owned systems, labs, CTFs, and approved
   assessment targets. A target that is not inside the matched scope is
   denied before any capability check. */

import { audit } from "../security/audit-log";
import type { CyberTarget, ScopeDefinition } from "./types";

const scopes = new Map<string, ScopeDefinition>();

export function defineScope(def: ScopeDefinition): ScopeDefinition {
  if (scopes.has(def.id)) throw new Error(`scope already defined: ${def.id}`);
  scopes.set(def.id, def);
  audit("cyber", "scope:defined", { ok: true, detail: `${def.id} kind=${def.kind} targets=${def.targets.length}` });
  return def;
}

export function listScopes(): ScopeDefinition[] {
  return [...scopes.values()];
}

export function getScope(id: string): ScopeDefinition | undefined {
  return scopes.get(id);
}

export function isTargetInScope(scope: ScopeDefinition, targetId: string): boolean {
  return scope.targets.some((t) => t.id === targetId);
}

export function getTarget(scope: ScopeDefinition, targetId: string): CyberTarget | undefined {
  return scope.targets.find((t) => t.id === targetId);
}

/** Lab scopes confine operations to lab targets only (never mixed). */
export function labTargets(scope: ScopeDefinition): CyberTarget[] {
  return scope.targets.filter((t) => t.kind === "lab" || t.kind === "ctf");
}

/** Verdict for a target against a scope. */
export function validateTarget(scope: ScopeDefinition, targetId: string): { allowed: boolean; reason?: string } {
  const target = getTarget(scope, targetId);
  if (!target) {
    return { allowed: false, reason: `target '${targetId}' is not inside scope '${scope.id}'` };
  }
  return { allowed: true };
}