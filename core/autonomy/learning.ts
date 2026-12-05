/* Phase 18 — learning loop. Records task outcomes and derives honest,
   local-only insights: tool reliability, risk calibration, and planning
   suggestions. No hidden model training — everything is inspectable
   statistics over the operator's own history. */

import { audit } from "../security/audit-log";
import { listGoals, listTasks, type PlannedTask } from "./goals";
import { executionHistory } from "./tools";

export interface ToolStat {
  toolId: string;
  executions: number;
  successes: number;
  failures: number;
  successRate: number;
}

export interface LearningInsight {
  kind: "tool-reliability" | "risk-distribution" | "planning-suggestion" | "verification-gap";
  message: string;
  severity: "info" | "warn";
}

export interface LearningSummary {
  totalExecutions: number;
  dryRunExecutions: number;
  toolStats: ToolStat[];
  insights: LearningInsight[];
}

export function learnFromHistory(): LearningSummary {
  const records = executionHistory(500);
  const byTool = new Map<string, ToolStat>();
  let dryRun = 0;

  for (const r of records) {
    if (r.dryRun) dryRun += 1;
    const stat = byTool.get(r.toolId) ?? { toolId: r.toolId, executions: 0, successes: 0, failures: 0, successRate: 0 };
    stat.executions += 1;
    if (r.ok) stat.successes += 1;
    else stat.failures += 1;
    stat.successRate = stat.executions === 0 ? 0 : Math.round((stat.successes / stat.executions) * 100);
    byTool.set(r.toolId, stat);
  }

  const toolStats = [...byTool.values()].sort((a, b) => b.executions - a.executions);
  const insights = deriveInsights(toolStats, records);

  audit("autonomy", "learning:summary", { ok: true, detail: `executions=${records.length} tools=${toolStats.length} insights=${insights.length}` });
  return { totalExecutions: records.length, dryRunExecutions: dryRun, toolStats, insights };
}

function deriveInsights(toolStats: ToolStat[], records: Array<{ ok: boolean; dryRun: boolean; risk: string; toolId: string }>): LearningInsight[] {
  const insights: LearningInsight[] = [];

  // unreliable tools
  for (const t of toolStats) {
    if (t.executions >= 3 && t.successRate < 60) {
      insights.push({ kind: "tool-reliability", message: `tool '${t.toolId}' succeeded only ${t.successRate}% (${t.failures}/${t.executions}) — review its handler or stop planning with it`, severity: "warn" });
    }
  }

  // risk distribution of real (non-dry-run) work
  const real = records.filter((r) => !r.dryRun);
  const highRiskReal = real.filter((r) => r.risk === "high").length;
  if (real.length > 0 && highRiskReal / real.length > 0.3) {
    insights.push({ kind: "risk-distribution", message: `${Math.round((highRiskReal / real.length) * 100)}% of real executions were high-risk — consider decomposing into smaller read-only steps`, severity: "warn" });
  }

  // planning suggestions from goal history
  const allTasks = listAllTasks();
  const failedWithNoVerify = allTasks.filter((t) => t.status === "failed" && t.verify.kind === "output-nonempty");
  if (failedWithNoVerify.length >= 2) {
    insights.push({ kind: "planning-suggestion", message: `${failedWithNoVerify.length} failures used weak verification ('output-nonempty') — plan stricter predicates for those steps`, severity: "info" });
  }

  // verification gaps: done tasks whose output was only simulated
  const simulatedDone = allTasks.filter((t) => {
    const out = t.output as { simulated?: boolean } | undefined;
    return t.status === "done" && !!out?.simulated;
  });
  if (simulatedDone.length > 0) {
    insights.push({ kind: "verification-gap", message: `${simulatedDone.length} tasks 'completed' in dry-run mode — outcomes are simulated until the runtime is armed`, severity: "info" });
  }

  return insights;
}

function listAllTasks(): PlannedTask[] {
  return listGoals().flatMap((g) => listTasks(g.id));
}
