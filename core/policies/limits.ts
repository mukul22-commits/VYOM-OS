/* Resource limit policy — the executor consults this before each step.
   Pure function so it is testable without an executor. */

import type { ResourceLimits, ResourceUsage } from "./types";

export type LimitVerdict =
  | { ok: true }
  | { ok: false; reason: "steps" | "tool-calls" | "tokens" | "wall-time"; detail: string };

export function enforceLimits(
  limits: ResourceLimits,
  used: ResourceUsage
): LimitVerdict {
  if (used.steps > limits.maxSteps) {
    return { ok: false, reason: "steps", detail: `max ${limits.maxSteps} steps` };
  }
  if (used.toolCalls > limits.maxToolCalls) {
    return { ok: false, reason: "tool-calls", detail: `max ${limits.maxToolCalls} tool calls` };
  }
  if (used.tokens > limits.maxTokens) {
    return { ok: false, reason: "tokens", detail: `max ${limits.maxTokens} tokens` };
  }
  if (used.wallMs > limits.maxWallMs) {
    return { ok: false, reason: "wall-time", detail: `max ${limits.maxWallMs} ms` };
  }
  return { ok: true };
}

/** True when a single tool call may still run within the remaining wall budget. */
export function hasWallBudget(limits: ResourceLimits, used: ResourceUsage): boolean {
  return used.wallMs < limits.maxWallMs;
}