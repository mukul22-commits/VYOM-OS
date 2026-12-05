/* Default agent policies — shipped with AgentOS. */

import type { AgentPolicy, ResourceLimits } from "./types";

export const DEFAULT_APPROVAL_TTL_MS = 60_000;

export const DEFAULT_LIMITS: ResourceLimits = {
  maxSteps: 8,
  maxToolCalls: 16,
  maxTokens: 8000,
  maxWallMs: 30_000,
};

export const DEFAULT_POLICY: AgentPolicy = {
  execution: "suggest-only",
  approvalTtlMs: DEFAULT_APPROVAL_TTL_MS,
};

export function withLimits(
  overrides: Partial<ResourceLimits>
): ResourceLimits {
  return { ...DEFAULT_LIMITS, ...overrides };
}