/* Multi-Agent Orchestrator — coordinates specialized agents (browser research,
   data analysis, security review) alongside the core 5 AgentOS agents WITHOUT
   altering the core listAgents() registry contract. Provides goal decomposition,
   explicit step verification status, and Emergency Stop All cancellation. */

import type { AgentConfig, StepRecord, TaskResult } from "./types";
import { withLimits, DEFAULT_APPROVAL_TTL_MS, DEFAULT_POLICY } from "@/core/policies/defaults";
import { audit } from "@/core/security/audit-log";

export interface SpecialistAgent extends AgentConfig {
  specialty: "browser-research" | "data-analysis" | "security-review";
}

export interface OrchestratedStep {
  agentId: string;
  agentName: string;
  goal: string;
  status: "completed" | "failed" | "cancelled";
  verified: boolean;
  verificationNote: string;
  durationMs: number;
  detail: string;
}

export interface OrchestrationReport {
  id: string;
  goal: string;
  status: "completed" | "cancelled" | "failed";
  startedAt: number;
  endedAt: number;
  steps: OrchestratedStep[];
}

export const SPECIALIST_AGENTS: SpecialistAgent[] = [
  {
    id: "agent.browser-research",
    name: "Browser Research Specialist",
    specialty: "browser-research",
    description: "Synthesizes read-only research briefs and structured source checklists.",
    permissions: ["session", "ai"],
    allowedTools: ["knowledge.ask", "system.time"],
    resourceLimits: withLimits({ maxSteps: 4, maxToolCalls: 6, maxTokens: 3000 }),
    timeoutMs: 25_000,
    policy: { ...DEFAULT_POLICY, execution: "suggest-only", approvalTtlMs: DEFAULT_APPROVAL_TTL_MS },
    auditIdentity: "agent:browser-research",
  },
  {
    id: "agent.data-analysis",
    name: "Data Analysis Specialist",
    specialty: "data-analysis",
    description: "Extracts trends, anomalies, and tabular summaries from local diagnostics and context.",
    permissions: ["session", "system"],
    allowedTools: ["app.status", "system.info", "system.time"],
    resourceLimits: withLimits({ maxSteps: 4, maxToolCalls: 6, maxTokens: 2500 }),
    timeoutMs: 25_000,
    policy: { ...DEFAULT_POLICY, execution: "suggest-only", approvalTtlMs: DEFAULT_APPROVAL_TTL_MS },
    auditIdentity: "agent:data-analysis",
  },
  {
    id: "agent.security-review",
    name: "Security Review Specialist",
    specialty: "security-review",
    description: "Audits proposed plans for least-privilege scope, approval gates, and data safety.",
    permissions: ["session", "system"],
    allowedTools: ["system.environment", "app.status"],
    resourceLimits: withLimits({ maxSteps: 3, maxToolCalls: 4, maxTokens: 2000 }),
    timeoutMs: 20_000,
    policy: { ...DEFAULT_POLICY, execution: "manual", approvalTtlMs: DEFAULT_APPROVAL_TTL_MS },
    auditIdentity: "agent:security-review",
  },
];

let abortController: AbortController | null = null;

export function listSpecialists(): SpecialistAgent[] {
  return [...SPECIALIST_AGENTS];
}

export function selectSpecialistsForGoal(goal: string): SpecialistAgent[] {
  const lower = goal.toLowerCase();
  const chosen: SpecialistAgent[] = [];

  if (/(research|search|web|compare|source|find|summary|summarize|news)/.test(lower)) {
    chosen.push(SPECIALIST_AGENTS[0]);
  }
  if (/(data|metric|perf|cpu|memory|battery|gpu|fps|log|analyz|trend|report|latency)/.test(lower)) {
    chosen.push(SPECIALIST_AGENTS[1]);
  }
  if (/(security|audit|risk|vuln|auth|csrf|secret|permission|privacy|review|threat)/.test(lower)) {
    chosen.push(SPECIALIST_AGENTS[2]);
  }
  if (chosen.length === 0) {
    chosen.push(SPECIALIST_AGENTS[0], SPECIALIST_AGENTS[2]);
  }
  return chosen;
}

export function cancelActiveOrchestration(): boolean {
  if (!abortController) return false;
  abortController.abort();
  abortController = null;
  audit("agentos", "orchestration-cancelled", { ok: false, severity: "warn" });
  return true;
}

export async function orchestrateGoal(
  goal: string,
  opts: {
    submitCoreTask: (agentId: string, stepGoal: string) => Promise<TaskResult>;
    signal?: AbortSignal;
  }
): Promise<OrchestrationReport> {
  const trimmed = goal.trim();
  if (!trimmed) {
    throw new Error("Orchestration goal is empty");
  }

  cancelActiveOrchestration();
  const controller = new AbortController();
  abortController = controller;
  const startedAt = Date.now();
  const id = `orch-${startedAt.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  const linkedSignal = opts.signal;
  if (linkedSignal) {
    if (linkedSignal.aborted) controller.abort();
    else linkedSignal.addEventListener("abort", () => controller.abort(), { once: true });
  }

  const specialists = selectSpecialistsForGoal(trimmed);
  const steps: OrchestratedStep[] = [];
  let status: OrchestrationReport["status"] = "completed";

  audit("agentos", "orchestration-start", {
    ok: true,
    detail: `${specialists.map((s) => s.id).join(",")} :: ${trimmed.slice(0, 80)}`,
  });

  try {
    for (const spec of specialists) {
      if (controller.signal.aborted) {
        steps.push({
          agentId: spec.id,
          agentName: spec.name,
          goal: trimmed,
          status: "cancelled",
          verified: false,
          verificationNote: "Cancelled by operator before execution.",
          durationMs: 0,
          detail: "Skipped after emergency stop.",
        });
        status = "cancelled";
        continue;
      }

      const stepStart = Date.now();
      const coreAgentId =
        spec.specialty === "browser-research" ? "agent.research" : "agent.system-assistant";

      try {
        const result = await opts.submitCoreTask(coreAgentId, `[${spec.name}] ${trimmed}`);
        const stepRecords: StepRecord[] = result.steps ?? [];
        const allOk = result.status === "completed" && stepRecords.every((s) => s.ok);
        const verified = allOk && !result.error;
        const durationMs = Date.now() - stepStart;

        steps.push({
          agentId: spec.id,
          agentName: spec.name,
          goal: trimmed,
          status: result.status === "cancelled" ? "cancelled" : result.status === "completed" ? "completed" : "failed",
          verified,
          verificationNote: verified
            ? `Verified ${stepRecords.length} step(s) completed without error via ${coreAgentId}.`
            : `Not fully verified (status=${result.status}, error=${result.error ?? "none"}).`,
          durationMs,
          detail:
            stepRecords.length > 0
              ? stepRecords.map((s) => `${s.toolId}:${s.ok ? "ok" : "fail"}`).join(" · ")
              : result.status,
        });

        if (result.status === "cancelled") {
          status = "cancelled";
        } else if (result.status !== "completed") {
          status = "failed";
        }
      } catch (err) {
        const durationMs = Date.now() - stepStart;
        const msg = err instanceof Error ? err.message : String(err);
        steps.push({
          agentId: spec.id,
          agentName: spec.name,
          goal: trimmed,
          status: controller.signal.aborted ? "cancelled" : "failed",
          verified: false,
          verificationNote: `Execution failed: ${msg}`,
          durationMs,
          detail: msg,
        });
        status = controller.signal.aborted ? "cancelled" : "failed";
      }
    }
  } finally {
    if (abortController === controller) {
      abortController = null;
    }
  }

  const endedAt = Date.now();
  audit("agentos", "orchestration-end", {
    ok: status === "completed",
    severity: status === "failed" ? "warn" : "info",
    detail: `${id} status=${status} steps=${steps.length}`,
  });

  return { id, goal: trimmed, status, startedAt, endedAt, steps };
}
