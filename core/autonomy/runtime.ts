/* Phase 18 — governed autonomy runtime. Drives goals to completion by
   repeatedly: picking ready tasks → executing through the governed tool
   executor → verifying outputs → recording outcomes for the learning loop.
   The runtime NEVER bypasses the executor's policy gates, and pauses on
   failure or when only approval-gated work remains. */

import { audit } from "../security/audit-log";
import { execute, ExecutionRefusedError, type ToolPolicy } from "./tools";
import { getTask, refreshGoalStatus, readyTasks, type PlannedTask } from "./goals";

export interface RuntimeOptions {
  /** Max tasks executed per tick — bounded autonomy. */
  maxTasksPerTick: number;
  /** Tool policy (defaults to the global one). */
  policy?: ToolPolicy;
  /** Called when a task needs human approval; returns an approval token or null. */
  requestApproval?: (task: PlannedTask) => string | null;
}

export interface TickReport {
  executed: Array<{ taskId: string; ok: boolean; dryRun: boolean }>;
  skippedForApproval: string[];
  goalStatuses: Record<string, string>;
  pausedReason: string | null;
}

export async function runTick(goalIds: string[], opts: Partial<RuntimeOptions> = {}): Promise<TickReport> {
  const maxTasks = opts.maxTasksPerTick ?? 3;
  const report: TickReport = { executed: [], skippedForApproval: [], goalStatuses: {}, pausedReason: null };

  for (const goalId of goalIds) {
    if (report.executed.length >= maxTasks) {
      report.pausedReason = report.pausedReason ?? "tick budget exhausted";
      break;
    }
    // re-poll readiness after each completion so dependents can run in the same tick
    for (;;) {
      if (report.executed.length >= maxTasks) {
        report.pausedReason = report.pausedReason ?? "tick budget exhausted";
        break;
      }
      const next = readyTasks(goalId)[0];
      if (!next) break;
      const outcome = await runTask(next, opts);
      if (outcome.kind === "approval-needed") {
        report.skippedForApproval.push(next.id);
        break; // don't spin on the same blocked task
      }
      report.executed.push({ taskId: next.id, ok: outcome.ok, dryRun: outcome.dryRun });
      if (!outcome.ok) {
        report.pausedReason = `task '${next.title}' failed — runtime paused`;
        break;
      }
    }
    report.goalStatuses[goalId] = refreshGoalStatus(goalId);
  }

  audit("autonomy", "runtime:tick", {
    ok: !report.pausedReason,
    detail: `executed=${report.executed.length} approvalNeeded=${report.skippedForApproval.length}${report.pausedReason ? ` paused=${report.pausedReason}` : ""}`,
  });
  return report;
}

type TaskOutcome = { kind: "executed"; ok: boolean; dryRun: boolean } | { kind: "approval-needed" };

async function runTask(task: PlannedTask, opts: Partial<RuntimeOptions>): Promise<TaskOutcome> {
  const current = getTask(task.id)!;

  // manual-verification tasks always need a human sign-off to complete
  const manualToken = current.verify.kind === "manual" ? (opts.requestApproval?.(current) ?? null) : null;
  if (current.verify.kind === "manual" && !manualToken) {
    return { kind: "approval-needed" };
  }

  let record;
  try {
    record = await execute(current.action.tool, current.action.args, {
      taskId: current.id,
      requestedRisk: current.risk,
      approval: manualToken ?? (opts.requestApproval ? (opts.requestApproval(current) ?? undefined) : undefined),
      policy: opts.policy,
    });
  } catch (e) {
    if (e instanceof ExecutionRefusedError && /approval/.test(e.message)) {
      // leave pending; a human can approve and the next tick retries
      return { kind: "approval-needed" };
    }
    current.status = "failed";
    current.error = (e as Error).message;
    return { kind: "executed", ok: false, dryRun: false };
  }

  if (!record.ok) {
    current.status = "failed";
    current.error = record.error ?? "execution failed";
    return { kind: "executed", ok: false, dryRun: record.dryRun };
  }

  if (!verifyOutput(current, record.output)) {
    current.status = "failed";
    current.error = "output failed verification criteria";
    return { kind: "executed", ok: false, dryRun: record.dryRun };
  }

  current.status = "done";
  current.output = record.output;
  delete current.error;
  return { kind: "executed", ok: true, dryRun: record.dryRun };
}

function verifyOutput(task: PlannedTask, output: unknown): boolean {
  switch (task.verify.kind) {
    case "output-nonempty":
      return !(output === undefined || output === null || output === "");
    case "predicate":
      try {
        return !!task.verify.predicate?.(output);
      } catch {
        return false;
      }
    case "manual":
      return true; // human sign-off was already required to reach execution
  }
}