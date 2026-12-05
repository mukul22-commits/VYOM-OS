/* Tool model — the ONLY way agents interact with the system. Every tool
   declares its risk class, the permission scope it needs, and keyword hints
   for the planner. Tools audit themselves; agents never reach stores directly. */

import type { Scope } from "@/core/security/permissions";

export type ToolRisk = "safe" | "low" | "medium" | "high";

export interface ToolContext {
  agentId: string;
  agentName: string;
  auditIdentity: string;
  signal: AbortSignal;
  audit: (action: string, opts: { ok?: boolean; detail?: string }) => void;
  /** True when this step passed an explicit operator approval gate. Used by
   *  tools that must never run without a human confirmation. */
  operatorApproved?: boolean;
}

export interface ToolResult {
  ok: boolean;
  data?: unknown;
  error?: string;
  /** Approximate token cost of the result (resource accounting). */
  tokens?: number;
}

export interface Tool {
  id: string;
  name: string;
  description: string;
  /** Keywords the planner matches against the goal text. */
  keywords: string[];
  risk: ToolRisk;
  /** Permission scope required in the agent's permission set. */
  requiresScope?: Scope;
  execute(input: unknown, ctx: ToolContext): Promise<ToolResult> | ToolResult;
}