/* VYOM AgentOS — the manager facade. Registers builtin agents/tools and owns
   the task pipeline: submit → queue → plan → (approve) → execute → history.
   Cancellation, approval resolution, and runtime policy configuration are
   first-class. All five initial agents are least-privilege: declared
   capabilities, explicit permissions, allowlisted tools, resource limits,
   execution scope, and a distinct audit identity. */

import { registerBuiltinTools, listTools, getTool } from "@/core/tools";
import { registerAgent, getAgent, listAgents, setPolicyOverride, policyOverride } from "./registry";
import { AgentSession, type SessionEvents } from "./executor";
import { AgentTaskQueue } from "./runtime/queue";
import { useAgentOSStore } from "./store";
import { getHistory, clearHistory, getExecution } from "./history";
import type { AgentConfig, TaskResult } from "./types";
import type { ExecutionPolicy } from "@/core/policies/types";
import { withLimits, DEFAULT_POLICY, DEFAULT_APPROVAL_TTL_MS } from "@/core/policies/defaults";
import { audit } from "@/core/security/audit-log";
import {
  cancelActiveOrchestration,
  listSpecialists,
  orchestrateGoal,
  type OrchestrationReport,
  type SpecialistAgent,
} from "./orchestrator";

export interface SubmitOptions {
  /** Use the AI plan provider (falls back to the deterministic planner). */
  useAI?: boolean;
}

const AGENT_DEFS: Omit<AgentConfig, "resourceLimits" | "timeoutMs" | "policy">[] = [
  {
    id: "agent.personal",
    name: "Personal Agent",
    description: "Everyday helper — opens modules, answers questions, checks status, runs safe shell queries.",
    permissions: ["session", "system", "ai"],
    allowedTools: [
      "app.status",
      "app.open",
      "system.info",
      "system.time",
      "knowledge.ask",
      "shell.run",
      "workspace.list",
    ],
    auditIdentity: "agent:personal",
  },
  {
    id: "agent.research",
    name: "Research Agent",
    description: "Deep questions and summaries through the knowledge engine.",
    permissions: ["session", "ai"],
    allowedTools: ["knowledge.ask", "system.time", "app.status"],
    auditIdentity: "agent:research",
  },
  {
    id: "agent.file",
    name: "File Agent",
    description: "Lists and reads files inside the VYOM sandboxed file store. Every action requires manual approval.",
    permissions: ["files", "session"],
    allowedTools: ["file.list", "file.read", "system.time"],
    auditIdentity: "agent:file",
  },
  {
    id: "agent.developer",
    name: "Developer Agent",
    description: "Restricted shell queries and telemetry — no writes, no host processes, no autonomous access.",
    permissions: ["system", "session"],
    allowedTools: ["shell.run", "system.info", "system.time", "system.environment", "app.status"],
    auditIdentity: "agent:developer",
  },
  {
    id: "agent.system-assistant",
    name: "System Assistant Agent",
    description: "Answers status questions, opens modules, and manages workspaces.",
    permissions: ["system", "session"],
    allowedTools: ["system.info", "system.time", "system.environment", "app.status", "workspace.list"],
    auditIdentity: "agent:system-assistant",
  },
];

const POLICIES: Record<string, ExecutionPolicy> = {
  "agent.personal": "autonomous",
  "agent.research": "suggest-only",
  "agent.file": "manual",
  "agent.developer": "manual",
  "agent.system-assistant": "autonomous",
};

let initialized = false;

function ensureBuiltins(): void {
  if (initialized) return;
  initialized = true;
  registerBuiltinTools();
  for (const def of AGENT_DEFS) {
    registerAgent({
      ...def,
      resourceLimits: withLimits(
        def.id === "agent.research"
          ? { maxSteps: 4, maxToolCalls: 8, maxTokens: 3000 }
          : def.id === "agent.file"
            ? { maxSteps: 4, maxTokens: 2000 }
            : {}
      ),
      timeoutMs: def.id === "agent.research" || def.id === "agent.file" ? 20_000 : 30_000,
      policy: {
        ...DEFAULT_POLICY,
        execution: POLICIES[def.id] ?? "suggest-only",
        approvalTtlMs: DEFAULT_APPROVAL_TTL_MS,
      },
    });
  }
}

const sessions = new Map<string, AgentSession>();
const queue = new AgentTaskQueue();

function makeEvents(taskId: string): SessionEvents {
  const store = useAgentOSStore.getState;
  return {
    onStatus: (id, status) => store().setStatus(id, status),
    onApproval: (handle) => store().addApproval(handle.approval),
    onApprovalResolved: (approvalId) => store().removeApproval(approvalId),
    onDone: (result) => store().pushHistory(result),
  };
}

export const agentOS = {
  ensureBuiltins,

  agents(): AgentConfig[] {
    ensureBuiltins();
    return listAgents();
  },

  tools() {
    ensureBuiltins();
    return listTools();
  },

  /** Submit a goal to an agent. Resolves with the final TaskResult. Tasks for
   *  the same agent run one at a time (FIFO); extras wait in the queue. */
  submitTask(agentId: string, goal: string, opts: SubmitOptions = {}): Promise<TaskResult> {
    ensureBuiltins();
    const agent = getAgent(agentId);
    if (!agent) return Promise.reject(new Error(`unknown agent '${agentId}'`));
    if (!goal || !goal.trim()) return Promise.reject(new Error("goal is empty"));

    const taskId = `task-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const events = makeEvents(taskId);
    const session = new AgentSession(agent, goal, events, undefined, taskId);
    sessions.set(taskId, session);
    useAgentOSStore.getState().upsertSession({
      taskId,
      agentId: agent.id,
      agentName: agent.name,
      goal,
      status: "queued",
      startedAt: Date.now(),
    });

    const taskPromise = queue
      .enqueue({
        id: taskId,
        agentId: agent.id,
        enqueuedAt: Date.now(),
        startedAt: null,
        status: "queued",
        run: async () => {
          if (opts.useAI) {
            const provider = (await import("./planner")).createAIPlanProvider();
            session.replacePlanProvider(provider);
          }
          const result = await session.run();
          sessions.delete(taskId);
          return result;
        },
      })
      .then((result) => result as TaskResult)
      .catch((err) => {
        sessions.delete(taskId);
        throw err;
      });
    return taskPromise;
  },

  cancelTask(taskId: string): void {
    sessions.get(taskId)?.cancel();
  },

  cancelAllTasks(): number {
    let count = 0;
    for (const session of sessions.values()) {
      session.cancel();
      count += 1;
    }
    if (cancelActiveOrchestration()) count += 1;
    audit("agentos", "emergency-stop-all", { ok: true, severity: "warn", detail: `stopped=${count}` });
    return count;
  },

  specialists(): SpecialistAgent[] {
    ensureBuiltins();
    return listSpecialists();
  },

  orchestrate(goal: string, opts?: { signal?: AbortSignal }): Promise<OrchestrationReport> {
    ensureBuiltins();
    return orchestrateGoal(goal, {
      signal: opts?.signal,
      submitCoreTask: (agentId, stepGoal) => agentOS.submitTask(agentId, stepGoal),
    });
  },

  /** Explicit authorization for a pending approval. Returns false if unknown. */
  resolveApproval(taskId: string, approvalId: string, granted: boolean): boolean {
    return sessions.get(taskId)?.resolveApproval(approvalId, granted) ?? false;
  },

  /** Runtime policy configuration (persisted by the UI, applied on read). */
  setExecutionPolicy(agentId: string, execution: ExecutionPolicy): void {
    if (!["autonomous", "suggest-only", "manual"].includes(execution)) {
      throw new Error(`invalid execution policy '${execution}'`);
    }
    setPolicyOverride(agentId, { execution });
    audit("agentos", `policy:${agentId}`, { ok: true, detail: execution });
  },

  setApprovalTtl(agentId: string, approvalTtlMs: number): void {
    if (!Number.isFinite(approvalTtlMs) || approvalTtlMs < 5_000 || approvalTtlMs > 600_000) {
      throw new Error("approval TTL must be 5s..600s");
    }
    setPolicyOverride(agentId, { approvalTtlMs });
    audit("agentos", `ttl:${agentId}`, { ok: true, detail: `${approvalTtlMs}ms` });
  },

  policyOf(agentId: string): { execution: ExecutionPolicy; approvalTtlMs: number } {
    const agent = getAgent(agentId);
    if (!agent) throw new Error(`unknown agent '${agentId}'`);
    return { ...agent.policy, ...policyOverride(agentId) };
  },

  queueDepth: (agentId: string) => queue.depth(agentId),

  getAgent,
  getTool,
  history: getHistory,
  execution: getExecution,
  clearHistory,
};