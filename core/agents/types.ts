/* Agent model — every agent is a first-class, least-privilege principal. */

import type { Scope } from "@/core/security/permissions";
import type { AgentPolicy, ResourceLimits, ExecutionPolicy } from "@/core/policies/types";

export interface AgentConfig {
  /** Unique id, e.g. "agent.sentinel". */
  id: string;
  name: string;
  description: string;
  /** Least-privilege permission scopes (subset of the OS Scope union). */
  permissions: Scope[];
  /** Tool ids the agent may call. */
  allowedTools: string[];
  resourceLimits: ResourceLimits;
  timeoutMs: number;
  policy: AgentPolicy;
  /** Identity recorded in the audit log for everything this agent does. */
  auditIdentity: string;
}

export type AgentStatus =
  | "queued"
  | "planning"
  | "awaiting-plan-approval"
  | "awaiting-step-approval"
  | "running"
  | "completed"
  | "cancelled"
  | "failed"
  | "timed-out"
  | "denied";

export interface PlanStep {
  id: string;
  toolId: string;
  input: Record<string, unknown>;
  rationale: string;
  /** Computed by the approval policy at planning time. */
  requiresApproval: boolean;
}

export interface StepRecord {
  id: string;
  toolId: string;
  approved: boolean;
  ok: boolean;
  detail: string;
  durationMs: number;
}

export interface TaskResult {
  taskId: string;
  agentId: string;
  agentName: string;
  auditIdentity: string;
  goal: string;
  status: AgentStatus;
  startedAt: number;
  endedAt: number;
  error?: string;
  steps: StepRecord[];
  summary: Record<string, unknown>;
}

/** One request for explicit user authorization. */
export interface PendingApproval {
  id: string;
  taskId: string;
  agentId: string;
  agentName: string;
  label: string;
  reason: string;
  toolId: string | null; // null → plan-level approval
  stepId: string | null;
  createdAt: number;
  expiresAt: number;
}