/* Policy model — pure types shared by core/policies and core/agents. */

import type { Scope } from "@/core/security/permissions";

/** How an agent may execute its plan. */
export type ExecutionPolicy = "autonomous" | "suggest-only" | "manual";

export interface ResourceLimits {
  /** Max planning+execution steps. */
  maxSteps: number;
  /** Max tool calls (including failed ones). */
  maxToolCalls: number;
  /** Max approximate tokens the agent may consume (tool I/O). */
  maxTokens: number;
  /** Max wall-clock ms for the whole task. */
  maxWallMs: number;
}

export interface AgentPolicy {
  execution: ExecutionPolicy;
  /** Approval window before a pending approval auto-expires (ms). */
  approvalTtlMs: number;
}

export interface ResourceUsage {
  steps: number;
  toolCalls: number;
  tokens: number;
  wallMs: number;
}