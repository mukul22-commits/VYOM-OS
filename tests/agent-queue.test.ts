import { describe, expect, it } from "vitest";
import { AgentTaskQueue, MAX_QUEUE_DEPTH } from "../core/agents/runtime/queue";
import { agentOS } from "../core/agents";
import { registerAgent } from "../core/agents/registry";
import { _replaceTool } from "../core/tools/registry";
import { useAgentOSStore } from "../core/agents/store";
import { withLimits } from "../core/policies/defaults";
import type { Tool, ToolResult } from "../core/tools/types";
import type { AgentConfig } from "../core/agents/types";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("AgentTaskQueue", () => {
  it("serializes tasks of the same agent (FIFO)", async () => {
    const q = new AgentTaskQueue();
    const order: string[] = [];
    const mk = (id: string, ms: number) =>
      q.enqueue({
        id,
        agentId: "a",
        enqueuedAt: 0,
        startedAt: null,
        status: "queued",
        run: async () => {
          order.push(`${id}-start`);
          await sleep(ms);
          order.push(`${id}-end`);
        },
      });
    const p1 = mk("t1", 30);
    const p2 = mk("t2", 1);
    await Promise.all([p1, p2]);
    expect(order).toEqual(["t1-start", "t1-end", "t2-start", "t2-end"]);
  });

  it("runs different agents concurrently", async () => {
    const q = new AgentTaskQueue();
    const order: string[] = [];
    const mk = (agentId: string, ms: number) =>
      q.enqueue({
        id: `${agentId}-1`,
        agentId,
        enqueuedAt: 0,
        startedAt: null,
        status: "queued",
        run: async () => {
          order.push(`${agentId}-start`);
          await sleep(ms);
          order.push(`${agentId}-end`);
        },
      });
    const pa = mk("a", 30);
    const pb = mk("b", 1);
    await Promise.all([pa, pb]);
    expect(order).toEqual(["a-start", "b-start", "b-end", "a-end"]);
  });

  it("a failed task never blocks the queue", async () => {
    const q = new AgentTaskQueue();
    const p1 = q.enqueue({
      id: "bad",
      agentId: "a",
      enqueuedAt: 0,
      startedAt: null,
      status: "queued",
      run: async () => {
        throw new Error("boom");
      },
    });
    const p2 = q.enqueue({
      id: "good",
      agentId: "a",
      enqueuedAt: 0,
      startedAt: null,
      status: "queued",
      run: async () => "ok",
    });
    await expect(p1).rejects.toThrow("boom");
    await expect(p2).resolves.toBe("ok");
  });

  it("rejects beyond the max queue depth", async () => {
    const q = new AgentTaskQueue();
    const gate = () => new Promise(() => undefined); // never settles
    for (let i = 0; i < MAX_QUEUE_DEPTH; i++) {
      void q.enqueue({
        id: `t${i}`,
        agentId: "a",
        enqueuedAt: 0,
        startedAt: null,
        status: "queued",
        run: gate,
      });
    }
    await expect(
      q.enqueue({ id: "t-over", agentId: "a", enqueuedAt: 0, startedAt: null, status: "queued", run: gate })
    ).rejects.toThrow(/queue full/);
    expect(q.depth("a")).toBe(MAX_QUEUE_DEPTH);
  });
});

describe("agentOS queue integration", () => {
  it("queues a second task for the same agent and lets a queued task be cancelled", async () => {
    agentOS.ensureBuiltins();
    const slow: Tool = {
      id: "system.time",
      name: "Slow Time",
      description: "slow time tool",
      keywords: ["time"],
      risk: "safe",
      requiresScope: "system",
      execute: (): Promise<ToolResult> => new Promise((res) => setTimeout(() => res({ ok: true, data: { iso: "x" } }), 300)),
    };
    _replaceTool(slow);
    const agent: AgentConfig = {
      id: "agent.slow",
      name: "Slow Agent",
      description: "test agent",
      permissions: ["system", "session"],
      allowedTools: ["system.time"],
      resourceLimits: withLimits({ maxSteps: 2, maxTokens: 2000, maxWallMs: 10_000 }),
      timeoutMs: 5000,
      policy: { execution: "autonomous", approvalTtlMs: 500 },
      auditIdentity: "agent:slow",
    };
    registerAgent(agent);

    const p1 = agentOS.submitTask("agent.slow", "what time is it?");
    await sleep(60); // let the first task start running
    const p2 = agentOS.submitTask("agent.slow", "second goal");

    const sessions = useAgentOSStore.getState().sessions;
    const second = Object.values(sessions).find((s) => s.goal === "second goal");
    expect(second?.status).toBe("queued");

    agentOS.cancelTask(second!.taskId);
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.status).toBe("completed");
    expect(r2.status).toBe("cancelled");
  });
});