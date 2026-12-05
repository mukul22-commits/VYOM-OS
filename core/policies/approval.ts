/* Approval policy — when a tool call needs explicit user authorization.
   - high risk: always approved-before (even for autonomous agents)
   - medium risk: requires approval unless the agent is autonomous
   - manual policy: every step is gated
   - safe/low: never gated
   - suggest-only: the whole plan is gated once before any step runs
   The gate is enforced by the executor, never by the tool itself. */

import type { ExecutionPolicy } from "./types";
import type { ToolRisk } from "@/core/tools/types";

export type ApprovalReason =
  | "high-risk-tool"
  | "medium-risk-tool"
  | "manual-policy"
  | "plan-approval";

export function toolNeedsApproval(
  risk: ToolRisk,
  policy: ExecutionPolicy
): ApprovalReason | null {
  if (risk === "high") return "high-risk-tool";
  if (risk === "medium") return policy === "autonomous" ? null : "medium-risk-tool";
  if (policy === "manual") return "manual-policy";
  return null;
}

/** Whether the whole plan must be approved before any step runs. */
export function planNeedsApproval(policy: ExecutionPolicy): boolean {
  return policy === "suggest-only" || policy === "manual";
}

export function approvalLabel(reason: ApprovalReason): string {
  switch (reason) {
    case "high-risk-tool":
      return "HIGH-RISK OPERATION";
    case "medium-risk-tool":
      return "STATE-CHANGING OPERATION";
    case "manual-policy":
      return "MANUAL POLICY";
    case "plan-approval":
      return "PLAN APPROVAL";
  }
}