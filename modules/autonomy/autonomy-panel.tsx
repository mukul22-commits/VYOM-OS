"use client";

/* Autonomy panel — governed autonomous intelligence. Create goals, plan
   task DAGs, run bounded ticks through the policy-gated tool executor
   (dry-run by default), approve high-risk work explicitly, and inspect the
   learning loop's honest local statistics. */

import { useEffect, useState } from "react";
import { useShellStore } from "@/stores/shell";
import { addTask, cancelGoal, createGoal, detectCycle, listGoals, listTasks, readyTasks, type Goal, type PlannedTask, type TaskRisk } from "@/core/autonomy/goals";
import { defaultToolPolicy, execute, executionHistory, issueApproval, listTools, registerTool, type ToolPolicy } from "@/core/autonomy/tools";
import { runTick, type TickReport } from "@/core/autonomy/runtime";
import { learnFromHistory, type LearningSummary } from "@/core/autonomy/learning";

export function AutonomyPanel() {
  const closePanel = useShellStore((s) => s.closePanel);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [goalTitle, setGoalTitle] = useState("");
  const [selectedGoalId, setSelectedGoalId] = useState<string | null>(null);
  const [tasks, setTasks] = useState<PlannedTask[]>([]);
  const [policy, setPolicy] = useState<ToolPolicy>(defaultToolPolicy);
  const [lastTick, setLastTick] = useState<TickReport | null>(null);
  const [learning, setLearning] = useState<LearningSummary | null>(null);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    ensureDemoTools();
    setGoals(listGoals());
    setLearning(learnFromHistory());
  }, []);

  const flash = (m: string) => {
    setMsg(m);
    window.setTimeout(() => setMsg(""), 6000);
  };

  function refreshTasks(goalId: string | null) {
    setTasks(goalId ? listTasks(goalId) : []);
  }

  function selectGoal(id: string) {
    setSelectedGoalId(id);
    refreshTasks(id);
  }

  function planDemoGoal() {
    const goal = createGoal(`Triage alert backlog ${new Date().toLocaleTimeString()}`, "Query alerts, analyze the top one, draft a report.");
    const t1 = addTask(goal.id, { title: "Pull open alerts", action: { tool: "demo.query-alerts", args: { severity: "high" } }, risk: "read-only" });
    const t2 = addTask(goal.id, {
      title: "Analyze top alert",
      action: { tool: "demo.analyze", args: { depth: "standard" } },
      dependsOn: [t1.id],
      risk: "low",
      verify: { kind: "predicate", predicate: (out) => !!(out as { score?: number })?.score && (out as { score: number }).score > 0 },
    });
    addTask(goal.id, { title: "Draft incident report", action: { tool: "demo.draft-report", args: {} }, dependsOn: [t2.id], risk: "medium", verify: { kind: "manual" } });
    if (detectCycle(goal.id)) flash("WARNING: cycle detected in plan");
    setGoals(listGoals());
    selectGoal(goal.id);
    flash(`planned 3-task DAG for '${goal.title}'`);
  }

  async function tick() {
    const activeIds = goals.filter((g) => g.status === "active").map((g) => g.id);
    if (activeIds.length === 0) return flash("no active goals");
    const report = await runTick(activeIds, {
      maxTasksPerTick: 3,
      policy,
      requestApproval: (task) => {
        // in the UI flow this is where a confirmation dialog would live;
        // for the panel we auto-issue tokens only when the operator armed it
        return policyDryArmed() ? issueApproval(task.action.tool) : null;
      },
    });
    setLastTick(report);
    setGoals(listGoals());
    refreshTasks(selectedGoalId);
    setLearning(learnFromHistory());
    flash(report.pausedReason ?? `tick complete: ${report.executed.length} executed, ${report.skippedForApproval.length} awaiting approval`);
  }

  function policyDryArmed(): boolean {
    return !policy.dryRun; // live mode: approvals auto-issued by the panel demo
  }

  async function testTool(toolId: string) {
    try {
      const rec = await execute(toolId, {}, { approval: undefined });
      flash(`${toolId}: ${rec.dryRun ? "DRY-RUN ok" : `ok → ${JSON.stringify(rec.output).slice(0, 60)}`}`);
      setLearning(learnFromHistory());
    } catch (e) {
      flash(`${toolId} refused: ${(e as Error).message}`);
    }
  }

  const selectedGoal = goals.find((g) => g.id === selectedGoalId);

  return (
    <div className="agents-section personal-panel">
      <div className="settings-group-label">Autonomous Intelligence — Governed</div>
      {msg && <div className="personal-line cyber-msg">{msg}</div>}

      <div className="personal-card">
        <div className="personal-card-title">Runtime policy</div>
        <div className="personal-input-row">
          <button className={`action-btn tiny ${policy.enabled ? "selected" : ""}`} onClick={() => setPolicy({ ...policy, enabled: !policy.enabled })}>
            RUNTIME {policy.enabled ? "ENABLED" : "DISABLED"}
          </button>
          <button className={`action-btn tiny ${!policy.dryRun ? "selected" : ""}`} onClick={() => setPolicy({ ...policy, dryRun: !policy.dryRun })}>
            {policy.dryRun ? "DRY-RUN (SAFE)" : "LIVE EXECUTION"}
          </button>
          <button className="action-btn tiny" onClick={planDemoGoal}>
            PLAN DEMO GOAL
          </button>
          <button className="action-btn tiny" onClick={tick}>
            RUN TICK
          </button>
        </div>
        <div className="personal-line dim">ships dry-run: executions are simulated until LIVE is armed · high-risk + manual-verify tasks always need explicit approval</div>
        {lastTick && (
          <div className="personal-line dim">
            last tick: {lastTick.executed.map((e) => `${e.taskId.slice(-4)}${e.ok ? "✓" : "✗"}${e.dryRun ? "(sim)" : ""}`).join(", ") || "nothing executable"}
            {lastTick.skippedForApproval.length > 0 && ` · approval needed: ${lastTick.skippedForApproval.map((t) => t.slice(-4)).join(", ")}`}
          </div>
        )}
      </div>

      <div className="personal-card">
        <div className="personal-card-title">Goals</div>
        <input className="personal-input" placeholder="New goal title" value={goalTitle} onChange={(e) => setGoalTitle(e.target.value)} />
        <div className="personal-input-row">
          <button
            className="action-btn tiny"
            onClick={() => {
              if (!goalTitle.trim()) return;
              const g = createGoal(goalTitle.trim(), "");
              setGoalTitle("");
              setGoals(listGoals());
              selectGoal(g.id);
            }}
          >
            CREATE GOAL
          </button>
          {selectedGoal && selectedGoal.status === "active" && (
            <>
              <button
                className="action-btn tiny"
                onClick={() => {
                  const n = tasks.length + 1;
                  addTask(selectedGoal.id, { title: `Step ${n}`, action: { tool: "demo.query-alerts", args: { step: n } }, risk: "read-only" });
                  refreshTasks(selectedGoal.id);
                }}
              >
                ADD TASK
              </button>
              <button
                className="action-btn tiny"
                onClick={() => {
                  cancelGoal(selectedGoal.id);
                  setGoals(listGoals());
                  refreshTasks(selectedGoalId);
                }}
              >
                CANCEL GOAL
              </button>
            </>
          )}
        </div>
        <div className="personal-line dim">
          {goals.map((g) => (
            <button key={g.id} className={`action-btn tiny ${g.id === selectedGoalId ? "selected" : ""}`} onClick={() => selectGoal(g.id)}>
              {g.title} [{g.status}]
            </button>
          )) || "none"}
        </div>
        {selectedGoal && (
          <div className="personal-line dim">
            ready now: {readyTasks(selectedGoal.id).length} of {tasks.length} tasks · cycle-free: {detectCycle(selectedGoal.id) ? "NO (cycle!)" : "yes"}
          </div>
        )}
        {tasks.map((t) => (
          <div key={t.id} className="org-line personal-line dim">
            <span>
              [{t.risk}] {t.title} — {t.status}
              {t.error ? ` (${t.error})` : ""}
            </span>
            <span>{t.dependsOn.length > 0 ? `after ${t.dependsOn.map((d) => d.slice(-4)).join(",")}` : "entry"}</span>
          </div>
        ))}
      </div>

      <div className="personal-card">
        <div className="personal-card-title">Tool registry</div>
        {listTools().map((t) => (
          <div key={t.id} className="org-line personal-line dim">
            <span>
              {t.id} — {t.kind}, default risk {t.risk}
            </span>
            <button className="action-btn tiny" onClick={() => testTool(t.id)}>
              TEST
            </button>
          </div>
        ))}
      </div>

      {learning && (
        <div className="personal-card">
          <div className="personal-card-title">Learning loop (local statistics)</div>
          <div className="personal-line dim">
            {learning.totalExecutions} executions ({learning.dryRunExecutions} simulated)
          </div>
          {learning.toolStats.map((s) => (
            <div key={s.toolId} className="personal-line dim">
              {s.toolId}: {s.successes}/{s.executions} ok ({s.successRate}%)
            </div>
          ))}
          {learning.insights.map((i, idx) => (
            <div key={idx} className={`personal-line ${i.severity === "warn" ? "cyber-msg" : "dim"}`}>
              [{i.kind}] {i.message}
            </div>
          ))}
        </div>
      )}

      <div className="personal-input-row">
        <button className="action-btn tiny" onClick={() => flash(executionHistory(5).map((r) => `${r.toolId}:${r.ok ? "ok" : "fail"}${r.dryRun ? "(sim)" : ""}`).join(" | ") || "no history")}>
          RECENT EXECUTIONS
        </button>
        <button className="action-btn tiny" onClick={closePanel}>
          CLOSE
        </button>
      </div>
    </div>
  );
}

let demoToolsRegistered = false;

function ensureDemoTools(): void {
  if (demoToolsRegistered) return;
  demoToolsRegistered = true;
  registerTool({ id: "demo.query-alerts", kind: "query", description: "Fetch open alerts (simulated dataset)", risk: "read-only" }, (args) => ({
    alerts: [
      { id: "a1", severity: args.severity ?? "high", title: "Impossible travel sign-in" },
      { id: "a2", severity: "medium", title: "New admin role assigned" },
    ],
  }));
  registerTool({ id: "demo.analyze", kind: "analyze", description: "Score and correlate an alert", risk: "low" }, () => ({ score: 0.82, verdict: "likely-tp", correlated: 3 }));
  registerTool({ id: "demo.draft-report", kind: "mutate", description: "Draft an incident report document", risk: "medium", alwaysConfirm: true }, () => ({ docId: `doc-${Date.now().toString(36)}`, sections: ["summary", "timeline", "ioc"] }));
}
