import { describe, expect, it, afterEach } from "vitest";
import { AgentSession } from "../core/agents/executor";
import { registerAgent } from "../core/agents/registry";
import { registerBuiltinTools } from "../core/tools";
import { registerTool, _replaceTool, getTool } from "../core/tools/registry";
import type { AgentConfig } from "../core/agents/types";
import type { Tool, ToolContext, ToolResult } from "../core/tools/types";
import { withLimits } from "../core/policies/defaults";

registerBuiltinTools();
const originalTimeTool = getTool("system.time")!;

afterEach(() => {
  _replaceTool(originalTimeTool);
});

let seq = 0;

function makeAgent(overrides: Partial<AgentConfig> = {}): AgentConfig {
  seq += 1;
  return {
    id: `agent.test-${seq}`,
    name: `Test Agent ${seq}`,
    description: "test agent",
    permissions: ["system", "session"],
    allowedTools: ["system.time"],
    resourceLimits: withLimits({ maxSteps: 4, maxToolCalls: 8, maxTokens: 4000, maxWallMs: 5000 }),
    timeoutMs: 3000,
    policy: { execution: "autonomous", approvalTtlMs: 250 },
    auditIdentity: `agent:test-${seq}`,
    ...overrides,
  };
}

function collectApprovals(resolveAll: boolean) {
  return {
    onApproval: (h: { resolve(granted: boolean): void }) => h.resolve(resolveAll),
  };
}

describe("AgentSession sandbox boundary", () => {
  it("runs allowed tools to completion under autonomous policy", async () => {
    const session = new AgentSession(makeAgent(), "what time is it?");
    const result = await session.run();
    expect(result.status).toBe("completed");
    expect(result.steps).toHaveLength(1);
    expect(result.steps[0].toolId).toBe("system.time");
    expect(result.steps[0].ok).toBe(true);
  });

  it("retries a timed-out step once, then succeeds", async () => {
    let calls = 0;
    const flaky: Tool = {
      id: "system.time",
      name: "Time",
      description: "time",
      keywords: ["time"],
      risk: "safe",
      requiresScope: "system",
      execute: (): ToolResult | Promise<ToolResult> => {
        calls++;
        if (calls === 1) return new Promise(() => undefined); // hangs → timeout
        return { ok: true, data: { iso: "retried" } };
      },
    };
    _replaceTool(flaky);
    const session = new AgentSession(makeAgent({ timeoutMs: 150 }), "what time is it?");
    const result = await session.run();
    expect(calls).toBe(2);
    expect(result.status).toBe("completed");
    expect(result.steps[0].ok).toBe(true);
  });

  it("fails the task when a step times out twice", async () => {
    const hang: Tool = {
      id: "system.time",
      name: "Time",
      description: "time",
      keywords: ["time"],
      risk: "safe",
      requiresScope: "system",
      execute: (): Promise<ToolResult> => new Promise(() => undefined),
    };
    _replaceTool(hang);
    const session = new AgentSession(makeAgent({ timeoutMs: 150 }), "what time is it?");
    const result = await session.run();
    expect(result.status).toBe("failed");
    expect(result.steps[0].ok).toBe(false);
    expect(result.error).toContain("timed out");
  });

  it("records a failed tool as a failed step without killing the audit trail", async () => {
    const broken: Tool = {
      id: "system.time",
      name: "Time",
      description: "time",
      keywords: ["time"],
      risk: "safe",
      requiresScope: "system",
      execute: () => ({ ok: false, error: "provider down" }),
    };
    _replaceTool(broken);
    const session = new AgentSession(makeAgent(), "what time is it?");
    const result = await session.run();
    expect(result.status).toBe("failed");
    expect(result.steps[0].ok).toBe(false);
    expect(result.steps[0].detail).toContain("provider down");
  });

  it("suggest-only policy gates the whole plan until approved", async () => {
    const agent = makeAgent({ policy: { execution: "suggest-only", approvalTtlMs: 250 } });
    const approvals: string[] = [];
    const session = new AgentSession(agent, "what time is it?", {
      onApproval: (h) => {
        approvals.push(h.approval.reason);
        h.resolve(true);
      },
    });
    const result = await session.run();
    expect(result.status).toBe("completed");
    expect(approvals).toEqual(["PLAN APPROVAL"]);
  });

  it("denies the task when the plan is not approved", async () => {
    const agent = makeAgent({ policy: { execution: "suggest-only", approvalTtlMs: 250 } });
    const session = new AgentSession(agent, "what time is it?", collectApprovals(false));
    const result = await session.run();
    expect(result.status).toBe("denied");
    expect(result.error).toContain("denied");
    expect(result.steps).toHaveLength(0);
  });

  it("auto-expires a pending approval after the TTL", async () => {
    const agent = makeAgent({ policy: { execution: "manual", approvalTtlMs: 30 } });
    const session = new AgentSession(agent, "what time is it?");
    const result = await session.run();
    expect(result.status).toBe("denied");
    expect(result.error).toContain("expired");
  });

  it("rejects tools outside the agent allowlist at planning time", async () => {
    const agent = makeAgent({ allowedTools: ["system.time"] });
    const session = new AgentSession(agent, "open the instagram module");
    const result = await session.run();
    expect(result.status).toBe("failed");
    expect(result.error).toContain("no tool steps");
  });

  it("rejects an allowed tool when the agent lacks its permission scope", async () => {
    const agent = makeAgent({ allowedTools: ["system.time"], permissions: ["session"] });
    const session = new AgentSession(agent, "what time is it?");
    const result = await session.run();
    expect(result.status).toBe("failed");
    expect(result.error).toContain("scope");
    expect(result.steps[0].ok).toBe(false);
  });

  it("rejects a file tool when the agent lacks the files scope", async () => {
    const agent = makeAgent({ allowedTools: ["file.read"], permissions: ["session"] });
    const session = new AgentSession(agent, "read the file \"notes.md\"");
    const result = await session.run();
    expect(result.status).toBe("failed");
    expect(result.error).toContain("scope 'files'");
    expect(result.steps[0].ok).toBe(false);
  });

  it("enforces the step budget before executing", async () => {
    const agent = makeAgent({ resourceLimits: withLimits({ maxSteps: 0 }) });
    const session = new AgentSession(agent, "what time is it?");
    const result = await session.run();
    expect(result.status).toBe("failed");
    expect(result.error).toContain("resource limit (steps)");
  });

  it("denies the task when cancelled while awaiting plan approval", async () => {
    const agent = makeAgent({ policy: { execution: "manual", approvalTtlMs: 60_000 } });
    const session = new AgentSession(agent, "what time is it?");
    const running = session.run();
    session.cancel();
    const result = await running;
    expect(result.status).toBe("denied");
  });

  it("never executes a tool whose id is unknown", async () => {
    const fake: Tool = {
      id: "system.time",
      name: "Time",
      description: "time",
      keywords: ["time"],
      risk: "safe",
      execute: () => ({ ok: true, data: { ran: true } }),
    };
    _replaceTool(fake);
    const agent = makeAgent({ allowedTools: ["system.nope"], policy: { execution: "autonomous", approvalTtlMs: 250 } });
    const session = new AgentSession(agent, "time");
    const result = await session.run();
    expect(result.status).toBe("failed");
  });

  it("tracks every executed step in the audit trail", async () => {
    const session = new AgentSession(makeAgent(), "what time is it?");
    const result = await session.run();
    expect(result.auditIdentity).toMatch(/^agent:test-/);
    expect(result.summary.steps).toBe(1);
  });
});

describe("tool registry integrity", () => {
  it("registerTool rejects duplicate ids", async () => {
    const tool: Tool = {
      id: "dup.test",
      name: "Dup",
      description: "dup",
      keywords: ["dup"],
      risk: "safe",
      execute: (): ToolResult => ({ ok: true, data: null }),
    };
    registerTool(tool);
    expect(() => registerTool({ ...tool })).toThrow(/already registered/);
  });
});

describe("agent registration integrity", () => {
  it("registerAgent validates id prefix, tools, and identity", async () => {
    expect(() => registerAgent(makeAgent({ id: "bad-id" }))).toThrow(/agent\./);
    expect(() => registerAgent(makeAgent({ allowedTools: [] }))).toThrow(/no allowed tools/);
    expect(() => registerAgent(makeAgent({ auditIdentity: "" }))).toThrow(/audit identity/);
  });
});

describe("agent session tool context", () => {
  it("binds the audit identity to every step audit call", async () => {
    const agent = makeAgent();
    const ctxAudits: string[] = [];
    const session = new AgentSession(agent, "what time is it?");
    const spyTool: Tool = {
      id: "system.time",
      name: "Time",
      description: "time",
      keywords: ["time"],
      risk: "safe",
      execute: (_i, ctx: ToolContext) => {
        ctx.audit("ran", { ok: true, detail: "x" });
        ctxAudits.push(ctx.auditIdentity);
        return { ok: true, data: null };
      },
    };
    _replaceTool(spyTool);
    await session.run();
    expect(ctxAudits).toContain(agent.auditIdentity);
  });
});