/* Task executor — the sandbox boundary. An AgentSession is the only way an
   agent acts, and it enforces, for every step:
     allowed tools (registry + agent allowlist)
     permission scopes (agent.permissions ⊇ tool.requiresScope)
     approval gates (plan + per-step, with expiry)
     resource limits (steps / tool calls / tokens / wall time)
     per-call timeout and cancellation
     audit identity on every recorded action
   Agents never touch stores or the audit log directly — tools do, through a
   ToolContext bound to the agent's identity. */

import { getTool } from "@/core/tools/registry";
import type { ToolContext, ToolResult } from "@/core/tools/types";
import { enforceLimits, hasWallBudget } from "@/core/policies/limits";
import { planNeedsApproval, toolNeedsApproval } from "@/core/policies/approval";
import { audit } from "@/core/security/audit-log";
import { planGoal, validateSteps, type PlanProvider } from "./planner";
import { createApprovalHandle, type ApprovalHandle, type ApprovalOutcome } from "./approval";
import { recordExecution } from "./history";
import type { AgentConfig, AgentStatus, PlanStep, StepRecord, TaskResult } from "./types";

export interface SessionEvents {
  onStatus?: (taskId: string, status: AgentStatus) => void;
  onApproval?: (approval: ApprovalHandle) => void;
  onApprovalResolved?: (approvalId: string) => void;
  onStep?: (taskId: string, step: StepRecord) => void;
  onDone?: (result: TaskResult) => void;
}

let taskSeq = 0;

function estimateTokens(text: unknown): number {
  const s = typeof text === "string" ? text : JSON.stringify(text ?? "");
  return Math.max(1, Math.round(s.length / 4));
}

export class AgentSession {
  readonly taskId: string;
  readonly agent: AgentConfig;
  readonly goal: string;

  private aborter = new AbortController();
  private status: AgentStatus = "queued";
  private events: SessionEvents;
  private planProvider?: PlanProvider;
  private startedAt = 0;
  private endedAt = 0;
  private steps: StepRecord[] = [];
  private used = { steps: 0, toolCalls: 0, tokens: 0, wallMs: 0 };
  private planApproval: ApprovalHandle | null = null;
  private stepApprovals = new Map<string, ApprovalHandle>();
  private error: string | undefined;

  constructor(
    agent: AgentConfig,
    goal: string,
    events: SessionEvents = {},
    planProvider?: PlanProvider,
    taskId = `task-${++taskSeq}`
  ) {
    this.taskId = taskId;
    this.agent = agent;
    this.goal = goal;
    this.events = events;
    this.planProvider = planProvider;
  }

  get state(): AgentStatus {
    return this.status;
  }

  /** Swap the plan provider before the task starts (AI plan opt-in). */
  replacePlanProvider(provider: PlanProvider): void {
    this.planProvider = provider;
  }

  cancel(): void {
    if (this.status === "completed" || this.status === "cancelled" || this.status === "failed" || this.status === "timed-out") {
      return;
    }
    this.aborter.abort();
    this.planApproval?.resolve(false);
    for (const h of this.stepApprovals.values()) h.resolve(false);
    audit(this.agent.auditIdentity, "task-cancelled", { ok: false, detail: this.goal.slice(0, 80) });
  }

  /** Resolve a pending approval (called by the manager/UI). */
  resolveApproval(approvalId: string, granted: boolean): boolean {
    const plan = this.planApproval?.approval.id === approvalId ? this.planApproval : null;
    const step = this.stepApprovals.get(approvalId) ?? null;
    const handle = plan ?? step;
    if (!handle) return false;
    handle.resolve(granted);
    return true;
  }

  async run(): Promise<TaskResult> {
    this.startedAt = Date.now();
    this.endedAt = this.startedAt;
    if (this.aborter.signal.aborted) {
      return this.finish("cancelled", "cancelled before start");
    }
    this.setStatus("planning");
    audit(this.agent.auditIdentity, "task-started", { ok: true, detail: this.goal.slice(0, 80) });

    // ---- plan ---------------------------------------------------------------
    let plan: PlanStep[] = [];
    try {
      if (this.planProvider) {
        plan = validateSteps(this.agent, await this.planProvider(this.agent, this.goal, { signal: this.aborter.signal }));
        if (plan.length === 0) plan = planGoal(this.agent, this.goal, { signal: this.aborter.signal });
      } else {
        plan = planGoal(this.agent, this.goal, { signal: this.aborter.signal });
      }
    } catch (err) {
      return this.finish("failed", `planning failed: ${String(err)}`);
    }
    this.used.steps = plan.length; // planned steps count toward the step budget
    this.used.tokens = plan.reduce((n, s) => n + estimateTokens(s.input), 0);

    if (plan.length === 0) {
      return this.finish("failed", "no tool steps could be planned for this goal");
    }

    // ---- plan gate (suggest-only / manual policies) -------------------------
    if (planNeedsApproval(this.agent.policy.execution)) {
      this.setStatus("awaiting-plan-approval");
      const handle = createApprovalHandle(this.agent, {
        taskId: this.taskId,
        toolId: null,
        stepId: null,
        label: `Plan (${plan.length} steps) for "${this.goal.slice(0, 60)}"`,
        reason: "plan-approval",
      });
      this.planApproval = handle;
      this.events.onApproval?.(handle);
      const outcome = await handle.outcome();
      this.events.onApprovalResolved?.(handle.approval.id);
      this.planApproval = null;
      if (outcome !== "granted") {
        return this.finish("denied", `plan was ${outcome}`);
      }
    }

    // ---- execute steps --------------------------------------------------------
    this.setStatus("running");
    for (const step of plan) {
      if (this.aborter.signal.aborted) return this.finish("cancelled", "cancelled by user");
      this.used.wallMs = Date.now() - this.startedAt;
      if (!hasWallBudget(this.agent.resourceLimits, this.used)) {
        return this.finish("timed-out", "wall-time budget exhausted");
      }
      const limits = enforceLimits(this.agent.resourceLimits, this.used);
      if (!limits.ok) return this.finish("failed", `resource limit (${limits.reason})`);

      const tool = getTool(step.toolId);
      if (!tool) {
        const detail = `unknown tool '${step.toolId}'`;
        this.recordStep(step, false, false, detail, 0);
        audit(this.agent.auditIdentity, "tool-rejected", { ok: false, detail });
        return this.finish("failed", detail);
      }
      if (!this.agent.allowedTools.includes(tool.id)) {
        const detail = `tool '${tool.id}' is not allowed for this agent`;
        this.recordStep(step, false, false, detail, 0);
        audit(this.agent.auditIdentity, "tool-rejected", { ok: false, detail });
        return this.finish("failed", detail);
      }
      if (tool.requiresScope && !this.agent.permissions.includes(tool.requiresScope)) {
        const detail = `agent lacks scope '${tool.requiresScope}' for ${tool.id}`;
        this.recordStep(step, false, false, detail, 0);
        audit(this.agent.auditIdentity, "tool-rejected", { ok: false, detail });
        return this.finish("failed", detail);
      }

      // ---- step approval gate -------------------------------------------------
      let approved = true;
      const gateReason = toolNeedsApproval(tool.risk, this.agent.policy.execution);
      if (gateReason) {
        this.setStatus("awaiting-step-approval");
        const handle = createApprovalHandle(this.agent, {
          taskId: this.taskId,
          toolId: tool.id,
          stepId: step.id,
          label: `${tool.name} — ${step.rationale}`,
          reason: gateReason,
        });
        this.stepApprovals.set(handle.approval.id, handle);
        this.events.onApproval?.(handle);
        const outcome = await handle.outcome();
        this.stepApprovals.delete(handle.approval.id);
        this.events.onApprovalResolved?.(handle.approval.id);
        if (outcome !== "granted") {
          this.recordStep(step, false, false, `approval ${outcome}`, 0);
          return this.finish("denied", `step ${tool.id} was ${outcome}`);
        }
        approved = true;
      }

      // ---- execute with per-call timeout (+1 retry on timeout) -------------------
      this.setStatus("running");
      const callStart = Date.now();
      const remaining = this.agent.timeoutMs - (Date.now() - this.startedAt);
      const callBudget = Math.max(100, Math.min(this.agent.timeoutMs, remaining));
      let result: ToolResult;
      let attempts = 0;
      for (;;) {
        attempts++;
        try {
          result = await withTimeout(
            tool.execute(step.input, this.toolContext(step, tool.id, gateReason !== undefined && approved)),
            callBudget,
            this.aborter.signal
          );
          break;
        } catch (err) {
          const timedOut = err instanceof Error && err.message.startsWith("step timed out");
          if (timedOut && attempts < 2) {
            // transient — one automatic retry (error recovery)
            audit(this.agent.auditIdentity, `step-retry:${tool.id}`, { ok: false, detail: "timeout" });
            continue;
          }
          result = { ok: false, error: String(err) };
          break;
        }
      }
      const durationMs = Date.now() - callStart;
      this.used.toolCalls += 1;
      this.used.tokens += estimateTokens(result.data ?? result.error);
      this.used.wallMs = Date.now() - this.startedAt;

      this.recordStep(step, approved, result.ok, result.ok ? shortDetail(result) : (result.error ?? "tool failed"), durationMs);
      if (!result.ok) {
        return this.finish("failed", `step ${tool.id} failed: ${result.error ?? "unknown error"}`);
      }
      if (this.aborter.signal.aborted) return this.finish("cancelled", "cancelled during step");
    }

    return this.finish("completed");
  }

  // ---- helpers ------------------------------------------------------------------
  private toolContext(step: PlanStep, toolId: string, operatorApproved: boolean): ToolContext {
    return {
      agentId: this.agent.id,
      agentName: this.agent.name,
      auditIdentity: this.agent.auditIdentity,
      signal: this.aborter.signal,
      operatorApproved,
      audit: (action, opts) => audit(this.agent.auditIdentity, `tool:${toolId} ${action}`, opts),
    };
  }

  private recordStep(step: PlanStep, approved: boolean, ok: boolean, detail: string, durationMs: number): void {
    const record: StepRecord = { id: step.id, toolId: step.toolId, approved, ok, detail: detail.slice(0, 200), durationMs };
    this.steps.push(record);
    audit(this.agent.auditIdentity, `step:${step.toolId}`, { ok, detail: detail.slice(0, 200) });
    this.events.onStep?.(this.taskId, record);
  }

  private setStatus(status: AgentStatus): void {
    this.status = status;
    this.events.onStatus?.(this.taskId, status);
  }

  private finish(status: AgentStatus, error?: string): TaskResult {
    this.endedAt = Date.now();
    this.status = status;
    this.error = error;
    const result: TaskResult = {
      taskId: this.taskId,
      agentId: this.agent.id,
      agentName: this.agent.name,
      auditIdentity: this.agent.auditIdentity,
      goal: this.goal,
      status,
      startedAt: this.startedAt,
      endedAt: this.endedAt,
      error,
      steps: this.steps,
      summary: {
        steps: this.steps.length,
        toolCalls: this.used.toolCalls,
        tokens: this.used.tokens,
        durationMs: this.endedAt - this.startedAt,
      },
    };
    recordExecution(result);
    audit(this.agent.auditIdentity, `task-${status}`, { ok: status === "completed", detail: error ?? `${this.steps.length} steps` });
    this.events.onDone?.(result);
    return result;
  }
}

function shortDetail(result: ToolResult): string {
  if (result.data === undefined) return "ok";
  const s = JSON.stringify(result.data);
  return s.length > 120 ? `ok (${s.length} bytes)` : s;
}

function withTimeout<T>(promise: Promise<T> | T, ms: number, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Error("cancelled"));
    if (signal.aborted) {
      reject(new Error("cancelled"));
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      reject(new Error(`step timed out after ${ms}ms`));
    }, ms);
    Promise.resolve(promise).then(
      (v) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        reject(e);
      }
    );
  });
}