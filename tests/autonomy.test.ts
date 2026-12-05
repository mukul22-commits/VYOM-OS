/* Phase 18 — governed autonomy. Goal DAGs (deps, cycles, readiness), the
   governed tool executor (policy gates, dry-run, approvals), the runtime
   tick loop (bounded, pauses on failure, approval-needed handling), and
   the learning loop's honest local statistics. */

import { describe, expect, it } from "vitest";
import {
  addTask,
  cancelGoal,
  createGoal,
  detectCycle,
  getTask,
  listTasks,
  readyTasks,
  refreshGoalStatus,
} from "../core/autonomy/goals";
import {
  defaultToolPolicy,
  execute,
  ExecutionRefusedError,
  executionHistory,
  issueApproval,
  registerTool,
  type ToolPolicy,
} from "../core/autonomy/tools";
import { runTick } from "../core/autonomy/runtime";
import { learnFromHistory } from "../core/autonomy/learning";

function freshPolicy(patch: Partial<ToolPolicy> = {}): ToolPolicy {
  return { ...defaultToolPolicy, ...patch, toolOverrides: new Map([...(patch.toolOverrides ?? [])]) };
}

describe("goal graphs", () => {
  it("plans tasks with dependencies and computes readiness", () => {
    const g = createGoal(`g-${Date.now()}`, "test");
    const t1 = addTask(g.id, { title: "first", action: { tool: "t.query", args: {} } });
    const t2 = addTask(g.id, { title: "second", action: { tool: "t.analyze", args: {} }, dependsOn: [t1.id] });
    expect(readyTasks(g.id).map((t) => t.id)).toEqual([t1.id]);
    getTask(t1.id)!.status = "done";
    expect(readyTasks(g.id).map((t) => t.id)).toEqual([t2.id]);
  });

  it("rejects dependencies from other goals and detects cycles", () => {
    const gA = createGoal(`a-${Date.now()}`, "");
    const gB = createGoal(`b-${Date.now()}`, "");
    const foreign = addTask(gA.id, { title: "in A", action: { tool: "x", args: {} } });
    expect(() => addTask(gB.id, { title: "steals dep", action: { tool: "x", args: {} }, dependsOn: [foreign.id] })).toThrow(/not in goal/);

    const g = createGoal(`c-${Date.now()}`, "");
    const t1 = addTask(g.id, { title: "1", action: { tool: "x", args: {} } });
    const t2 = addTask(g.id, { title: "2", action: { tool: "x", args: {} }, dependsOn: [t1.id] });
    // forge a cycle by making t1 depend on t2
    getTask(t1.id)!.dependsOn.push(t2.id);
    expect(detectCycle(g.id)).toBe(true);
  });

  it("goal status derives from tasks; cancel kills pending work only", () => {
    const g = createGoal(`st-${Date.now()}`, "");
    const t1 = addTask(g.id, { title: "1", action: { tool: "x", args: {} } });
    const t2 = addTask(g.id, { title: "2", action: { tool: "x", args: {} }, dependsOn: [t1.id] });
    getTask(t1.id)!.status = "done";
    getTask(t2.id)!.status = "done";
    expect(refreshGoalStatus(g.id)).toBe("achieved");

    const g2 = createGoal(`cx-${Date.now()}`, "");
    addTask(g2.id, { title: "pending", action: { tool: "x", args: {} } });
    getTask(g2.taskIds[0])!.status = "running";
    cancelGoal(g2.id);
    expect(getTask(g2.taskIds[0])!.status).toBe("running"); // running not touched
  });
});

describe("governed tool executor", () => {
  it("registers tools and refuses unknown ones", async () => {
    registerTool({ id: `probe-${Date.now()}`, kind: "query", description: "", risk: "read-only" }, () => 42);
    await expect(execute("no-such-tool", {})).rejects.toThrow(ExecutionRefusedError);
  });

  it("dry-run is the default — no handler runs, output marked simulated", async () => {
    let ran = false;
    const id = `dry-${Date.now()}`;
    registerTool({ id, kind: "mutate", description: "", risk: "low" }, () => {
      ran = true;
      return "real effect";
    });
    const rec = await execute(id, {});
    expect(ran).toBe(false);
    expect(rec.dryRun).toBe(true);
    expect((rec.output as { simulated: boolean }).simulated).toBe(true);
  });

  it("risk resolution takes the stricter of task vs tool risk", async () => {
    const id = `strict-${Date.now()}`;
    registerTool({ id, kind: "external", description: "", risk: "high" }, () => "x");
    await expect(execute(id, {}, { requestedRisk: "read-only" })).rejects.toThrow(/approval required for risk 'high'/);
  });

  it("high-risk requires a valid single-use approval token bound to the tool", async () => {
    const id = `hi-${Date.now()}`;
    registerTool({ id, kind: "mutate", description: "", risk: "high" }, (args) => `did:${args.x ?? ""}`);
    await expect(execute(id, {})).rejects.toThrow(/approval required/);
    await expect(execute(id, {}, { approval: "approve:forged:1" })).rejects.toThrow(/invalid approval token/);
    const token = issueApproval(id);
    const rec = await execute(id, { x: 1 }, { approval: token });
    expect(rec.approved).toBe(true);
    // token was single-use
    await expect(execute(id, {}, { approval: token })).rejects.toThrow(/invalid approval token/);
    // tokens are tool-bound
    const other = issueApproval(`other-${Date.now()}`);
    await expect(execute(id, {}, { approval: other })).rejects.toThrow();
  });

  it("disabled runtime and per-tool overrides refuse everything", async () => {
    const id = `off-${Date.now()}`;
    registerTool({ id, kind: "query", description: "", risk: "read-only" }, () => "y");
    await expect(execute(id, {}, { policy: freshPolicy({ enabled: false }) })).rejects.toThrow(/runtime is disabled/);
    const override = new Map([[id, { enabled: false }]]);
    await expect(execute(id, {}, { policy: freshPolicy({ toolOverrides: override }) })).rejects.toThrow(/tool disabled by policy/);
  });

  it("live mode runs handlers and records failures honestly", async () => {
    const okId = `live-ok-${Date.now()}`;
    const badId = `live-bad-${Date.now()}`;
    registerTool({ id: okId, kind: "analyze", description: "", risk: "read-only" }, () => ({ result: 7 }));
    registerTool({ id: badId, kind: "analyze", description: "", risk: "read-only" }, () => {
      throw new Error("boom");
    });
    const good = await execute(okId, {}, { policy: freshPolicy({ dryRun: false }) });
    expect(good.ok).toBe(true);
    expect(good.output).toEqual({ result: 7 });
    const bad = await execute(badId, {}, { policy: freshPolicy({ dryRun: false }) });
    expect(bad.ok).toBe(false);
    expect(bad.error).toBe("boom");
    expect(executionHistory(2)[0].toolId).toBe(badId);
  });
});

describe("autonomy runtime", () => {
  it("executes ready tasks in dependency order within the tick budget", async () => {
    const g = createGoal(`rt-${Date.now()}`, "");
    const order: string[] = [];
    const toolId = `ord-${Date.now()}`;
    registerTool({ id: toolId, kind: "query", description: "", risk: "read-only" }, () => {
      order.push("ran");
      return { step: order.length };
    });
    const t1 = addTask(g.id, { title: "one", action: { tool: toolId, args: {} } });
    const t2 = addTask(g.id, { title: "two", action: { tool: toolId, args: {} }, dependsOn: [t1.id] });
    const t3 = addTask(g.id, { title: "three", action: { tool: toolId, args: {} }, dependsOn: [t2.id] });

    const report = await runTick([g.id], { maxTasksPerTick: 2, policy: freshPolicy({ dryRun: false }) });
    expect(report.executed.map((e) => e.taskId)).toEqual([t1.id, t2.id]);
    expect(report.pausedReason).toBe("tick budget exhausted");
    expect(getTask(t1.id)!.status).toBe("done");
    expect(getTask(t3.id)!.status).toBe("pending");
  });

  it("pauses on failure and marks the task failed with the error", async () => {
    const g = createGoal(`fail-${Date.now()}`, "");
    const badTool = `bad-${Date.now()}`;
    registerTool({ id: badTool, kind: "query", description: "", risk: "read-only" }, () => {
      throw new Error("sensor offline");
    });
    addTask(g.id, { title: "will fail", action: { tool: badTool, args: {} } });
    const report = await runTick([g.id], { maxTasksPerTick: 5, policy: freshPolicy({ dryRun: false }) });
    expect(report.pausedReason).toContain("failed — runtime paused");
    expect(getTask(g.taskIds[0])!.status).toBe("failed");
    expect(refreshGoalStatus(g.id)).toBe("failed");
  });

  it("verification predicates gate completion; manual tasks need approval", async () => {
    const g = createGoal(`ver-${Date.now()}`, "");
    const scoreTool = `score-${Date.now()}`;
    registerTool({ id: scoreTool, kind: "analyze", description: "", risk: "read-only" }, () => ({ score: -1 }));
    addTask(g.id, {
      title: "strict verify",
      action: { tool: scoreTool, args: {} },
      verify: { kind: "predicate", predicate: (out) => (out as { score: number }).score > 0 },
    });
    const report = await runTick([g.id], { maxTasksPerTick: 5, policy: freshPolicy({ dryRun: false }) });
    expect(report.executed[0].ok).toBe(false);
    expect(getTask(g.taskIds[0])!.error).toContain("verification");

    const g2 = createGoal(`man-${Date.now()}`, "");
    const qTool = `q-${Date.now()}`;
    registerTool({ id: qTool, kind: "query", description: "", risk: "read-only" }, () => "data");
    addTask(g2.id, { title: "needs human", action: { tool: qTool, args: {} }, verify: { kind: "manual" } });
    const noApproval = await runTick([g2.id], { maxTasksPerTick: 5, policy: freshPolicy({ dryRun: false }) });
    expect(noApproval.skippedForApproval).toHaveLength(1);
    expect(getTask(g2.taskIds[0])!.status).toBe("pending");

    const withApproval = await runTick([g2.id], {
      maxTasksPerTick: 5,
      policy: freshPolicy({ dryRun: false }),
      requestApproval: (task) => issueApproval(task.action.tool),
    });
    expect(withApproval.executed[0].ok).toBe(true);
    expect(getTask(g2.taskIds[0])!.status).toBe("done");
  });

  it("high-risk tasks are skipped for approval when no approver is wired", async () => {
    const g = createGoal(`hr-${Date.now()}`, "");
    const risky = `risky-${Date.now()}`;
    registerTool({ id: risky, kind: "external", description: "", risk: "medium" }, () => "sent");
    addTask(g.id, { title: "send it", action: { tool: risky, args: {} }, risk: "medium" });
    const report = await runTick([g.id], { maxTasksPerTick: 5, policy: freshPolicy({ dryRun: false, autoRunRisks: ["read-only"] }) });
    expect(report.skippedForApproval).toHaveLength(1);
    expect(report.executed).toHaveLength(0);
  });

  it("dry-run ticks complete tasks with simulated outputs and never touch handlers", async () => {
    const g = createGoal(`sim-${Date.now()}`, "");
    let ran = false;
    const sim = `sim-${Date.now()}`;
    registerTool({ id: sim, kind: "mutate", description: "", risk: "low" }, () => {
      ran = true;
      return null;
    });
    addTask(g.id, { title: "simulated", action: { tool: sim, args: {} } });
    const report = await runTick([g.id], { maxTasksPerTick: 5 }); // default policy = dry-run
    expect(ran).toBe(false);
    expect(report.executed[0].dryRun).toBe(true);
    expect(getTask(g.taskIds[0])!.status).toBe("done");
    expect((getTask(g.taskIds[0])!.output as { simulated: boolean }).simulated).toBe(true);
  });
});

describe("learning loop", () => {
  it("summarizes honest statistics and flags unreliable tools + simulated completions", async () => {
    const flaky = `flaky-${Date.now()}`;
    let calls = 0;
    registerTool({ id: flaky, kind: "query", description: "", risk: "read-only" }, () => {
      calls += 1;
      if (calls <= 2) throw new Error("flaky");
      return "ok";
    });
    const p = freshPolicy({ dryRun: false });
    await execute(flaky, {}, { policy: p });
    await execute(flaky, {}, { policy: p });
    await execute(flaky, {}, { policy: p });

    const g = createGoal(`learn-${Date.now()}`, "");
    const simTool = `simt-${Date.now()}`;
    registerTool({ id: simTool, kind: "mutate", description: "", risk: "low" }, () => null);
    addTask(g.id, { title: "sim", action: { tool: simTool, args: {} } });
    await runTick([g.id], { maxTasksPerTick: 5 }); // dry-run

    const summary = learnFromHistory();
    const stat = summary.toolStats.find((s) => s.toolId === flaky)!;
    expect(stat.executions).toBe(3);
    expect(stat.successRate).toBe(33);
    expect(summary.insights.some((i) => i.kind === "tool-reliability" && i.message.includes(flaky))).toBe(true);
    expect(summary.insights.some((i) => i.kind === "verification-gap")).toBe(true);
  });
});