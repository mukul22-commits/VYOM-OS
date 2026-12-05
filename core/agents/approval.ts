/* Approval workflow — pending approvals are resolved by explicit user action
   (grant/deny) or auto-deny on expiry. The executor waits on these promises;
   nothing executes before a grant. */

import { audit } from "@/core/security/audit-log";
import { approvalLabel, type ApprovalReason } from "@/core/policies/approval";
import type { AgentConfig, PendingApproval } from "./types";

export type ApprovalOutcome = "granted" | "denied" | "expired";

export interface ApprovalHandle {
  approval: PendingApproval;
  outcome(): Promise<ApprovalOutcome>;
  /** Resolve with `true` (grant) or `false` (deny). */
  resolve(granted: boolean): void;
}

let approvalSeq = 0;

export function createApprovalHandle(
  agent: AgentConfig,
  opts: { taskId: string; toolId: string | null; stepId: string | null; label: string; reason: ApprovalReason }
): ApprovalHandle {
  const now = Date.now();
  const approval: PendingApproval = {
    id: `ap-${++approvalSeq}`,
    taskId: opts.taskId,
    agentId: agent.id,
    agentName: agent.name,
    label: opts.label,
    reason: approvalLabel(opts.reason),
    toolId: opts.toolId,
    stepId: opts.stepId,
    createdAt: now,
    expiresAt: now + agent.policy.approvalTtlMs,
  };

  let resolveOutcome!: (o: ApprovalOutcome) => void;
  const outcome = new Promise<ApprovalOutcome>((resolve) => {
    resolveOutcome = resolve;
  });

  const timer = setTimeout(() => {
    audit(agent.auditIdentity, "approval-expired", { ok: false, detail: approval.label });
    resolveOutcome("expired");
  }, agent.policy.approvalTtlMs);

  return {
    approval,
    outcome: () => outcome,
    resolve(granted) {
      clearTimeout(timer);
      audit(agent.auditIdentity, granted ? "approval-granted" : "approval-denied", {
        ok: granted,
        detail: approval.label,
      });
      resolveOutcome(granted ? "granted" : "denied");
    },
  };
}