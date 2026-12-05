/* Planner — turns a goal into an ordered, validated list of tool steps.
   Deterministic keyword matching over the tool registry; never invents tools.
   An optional AI plan provider may refine the plan, but every step it proposes
   is validated against the agent's allowed tools and the registry before it
   can execute — the AI can only *propose*. */

import { getTool, listTools } from "@/core/tools/registry";
import { toolNeedsApproval } from "@/core/policies/approval";
import { MODULES, MODULE_INDEX } from "@/modules/registry";
import type { AgentConfig } from "../types";
import type { PlanStep } from "../types";

export interface PlanContext {
  signal?: AbortSignal;
}

export type PlanProvider = (
  agent: AgentConfig,
  goal: string,
  ctx: PlanContext
) => Promise<PlanStep[]>;

/** Deterministic planner: match goal keywords against tool keyword sets. */
export function planGoal(agent: AgentConfig, goal: string, ctx: PlanContext = {}): PlanStep[] {
  if (ctx.signal?.aborted) return [];
  const text = goal.toLowerCase();
  const words = new Set(text.split(/\W+/).filter(Boolean));
  const steps: PlanStep[] = [];
  let id = 0;

  for (const tool of listTools()) {
    if (!agent.allowedTools.includes(tool.id)) continue;
    const hits = tool.keywords.filter(
      (k) => words.has(k.toLowerCase()) || text.includes(k.toLowerCase())
    );
    if (hits.length === 0) continue;
    const step: PlanStep = {
      id: `s${id++}`,
      toolId: tool.id,
      input: inferInput(tool.id, goal),
      rationale: `goal mentions: ${hits.slice(0, 3).join(", ")}`,
      requiresApproval: toolNeedsApproval(tool.risk, agent.policy.execution) !== null,
    };
    steps.push(step);
  }

  // fallback: a pure question with no matched tools → knowledge ask, if allowed
  if (steps.length === 0 && agent.allowedTools.includes("knowledge.ask")) {
    steps.push({
      id: "s0",
      toolId: "knowledge.ask",
      input: { prompt: goal.slice(0, 2000) },
      rationale: "no tool matched; routing as a question",
      requiresApproval: false,
    });
  }
  return steps;
}

/** Validate + finalize steps from any source (deterministic or AI provider). */
export function validateSteps(agent: AgentConfig, proposed: PlanStep[]): PlanStep[] {
  const out: PlanStep[] = [];
  let id = 0;
  for (const step of proposed) {
    const tool = getTool(step.toolId);
    if (!tool || !agent.allowedTools.includes(step.toolId)) continue; // rejected silently here
    out.push({
      ...step,
      id: `s${id++}`,
      requiresApproval: toolNeedsApproval(tool.risk, agent.policy.execution) !== null,
    });
  }
  return out;
}

/** Default AI plan provider — asks the assistant for a step list, then
 *  validates every proposed tool against the agent's allowlist. */
export function createAIPlanProvider(): PlanProvider {
  return async (agent, goal, ctx): Promise<PlanStep[]> => {
    try {
      const res = await fetch("/api/ai/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt:
            "Plan this goal as a short list of tool calls. Reply ONLY as JSON lines: " +
            '{"tool":"<toolId>","input":{...},"why":"<one sentence>"} one per line. ' +
            `Allowed tools: ${agent.allowedTools.join(", ")}. Goal: ${goal}`,
          module: "ai",
        }),
        signal: ctx.signal,
      });
      if (!res.ok || !res.body) return [];
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let text = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        text += decoder.decode(value, { stream: true });
        if (text.length > 4000) break;
      }
      reader.releaseLock();

      const proposed: PlanStep[] = [];
      for (const line of text.split("\n")) {
        const match = line.match(/\{\s*"tool"\s*:\s*"([^"]+)"[\s\S]*?\}/);
        if (!match) continue;
        try {
          const obj = JSON.parse(match[0]) as { tool?: string; input?: Record<string, unknown>; why?: string };
          if (obj.tool) {
            proposed.push({
              id: "x",
              toolId: obj.tool,
              input: obj.input ?? {},
              rationale: obj.why ?? "proposed by assistant",
              requiresApproval: false, // recomputed by validateSteps
            });
          }
        } catch {
          /* skip malformed line */
        }
      }
      return validateSteps(agent, proposed);
    } catch {
      return [];
    }
  };
}

/** Extract a module id from goal text (used by app.open / workspace inputs). */
function inferInput(toolId: string, goal: string): Record<string, unknown> {
  if (toolId === "app.open" || toolId === "knowledge.ask") {
    for (const m of MODULES) {
      if (goal.toLowerCase().includes(m.id) || goal.toLowerCase().includes(m.name.toLowerCase())) {
        return toolId === "app.open" ? { module: m.id } : { prompt: goal };
      }
    }
    return toolId === "app.open" ? {} : { prompt: goal };
  }
  if (toolId === "workspace.save") {
    const quoted = goal.match(/"([^"]+)"/) ?? goal.match(/'([^']+)'/);
    return quoted ? { name: quoted[1].slice(0, 40) } : { name: `Agent workspace ${new Date().toLocaleTimeString()}` };
  }
  if (toolId === "workspace.load") return {};
  if (toolId === "file.read") {
    const quoted = goal.match(/"([^"]+)"/) ?? goal.match(/'([^']+)'/);
    return quoted ? { path: quoted[1].slice(0, 512) } : {};
  }
  return {};
}

/** Resolve module index for tools that accept a module id. */
export { MODULE_INDEX };