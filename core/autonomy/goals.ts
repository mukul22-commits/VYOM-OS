/* Phase 18 — goal graphs and task planning. A goal decomposes into a DAG of
   tasks with explicit dependencies, risk classification, and verification
   criteria. Nothing here executes anything — planning only. */

import { audit } from "../security/audit-log";

export type TaskRisk = "read-only" | "low" | "medium" | "high";
export type TaskStatus = "pending" | "blocked" | "ready" | "running" | "done" | "failed" | "cancelled";

export interface PlannedTask {
  id: string;
  goalId: string;
  title: string;
  /** Tool id + args; executed only through the governed tool executor. */
  action: { tool: string; args: Record<string, unknown> };
  dependsOn: string[];
  risk: TaskRisk;
  /** How completion is verified before the task counts as done. */
  verify: { kind: "output-nonempty" | "predicate" | "manual"; predicate?: (output: unknown) => boolean };
  status: TaskStatus;
  output?: unknown;
  error?: string;
}

export interface Goal {
  id: string;
  title: string;
  description: string;
  status: "active" | "achieved" | "failed" | "paused" | "cancelled";
  taskIds: string[];
  createdAt: number;
}

const goals = new Map<string, Goal>();
const tasks = new Map<string, PlannedTask>();

let seq = 0;

function nid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${++seq}`;
}

export function createGoal(title: string, description: string): Goal {
  const goal: Goal = { id: nid("goal"), title, description, status: "active", taskIds: [], createdAt: Date.now() };
  goals.set(goal.id, goal);
  audit("autonomy", "goal:create", { ok: true, detail: `${goal.id} '${title}'` });
  return goal;
}

export function addTask(
  goalId: string,
  input: { title: string; action: PlannedTask["action"]; dependsOn?: string[]; risk?: TaskRisk; verify?: PlannedTask["verify"] }
): PlannedTask {
  const goal = goals.get(goalId);
  if (!goal) throw new Error(`unknown goal '${goalId}'`);
  // dependency sanity: deps must belong to the same goal
  for (const dep of input.dependsOn ?? []) {
    const depTask = tasks.get(dep);
    if (!depTask || depTask.goalId !== goalId) throw new Error(`dependency '${dep}' is not in goal '${goalId}'`);
  }
  const task: PlannedTask = {
    id: nid("task"),
    goalId,
    title: input.title,
    action: input.action,
    dependsOn: [...(input.dependsOn ?? [])],
    risk: input.risk ?? "read-only",
    verify: input.verify ?? { kind: "output-nonempty" },
    status: "pending",
  };
  tasks.set(task.id, task);
  goal.taskIds.push(task.id);
  audit("autonomy", "task:add", { ok: true, detail: `${task.id} risk=${task.risk} → ${goalId}` });
  return task;
}

/** Cycle detection over the goal's task DAG (DFS with colors). */
export function detectCycle(goalId: string): boolean {
  const goal = goals.get(goalId);
  if (!goal) return false;
  const color = new Map<string, 0 | 1 | 2>();
  const visit = (id: string): boolean => {
    const c = color.get(id) ?? 0;
    if (c === 1) return true; // back edge → cycle
    if (c === 2) return false;
    color.set(id, 1);
    const task = tasks.get(id);
    for (const dep of task?.dependsOn ?? []) if (visit(dep)) return true;
    color.set(id, 2);
    return false;
  };
  for (const tid of goal.taskIds) if (visit(tid)) return true;
  return false;
}

/**
 * The scheduler's view: a pending task becomes READY when all dependencies
 * are done. Everything else stays blocked/pending.
 */
export function readyTasks(goalId: string): PlannedTask[] {
  const goal = goals.get(goalId);
  if (!goal || goal.status !== "active") return [];
  return goal.taskIds
    .map((tid) => tasks.get(tid)!)
    .filter(
      (t) =>
        t.status === "pending" &&
        t.dependsOn.every((dep) => tasks.get(dep)?.status === "done")
    );
}

export function getGoal(goalId: string): Goal | undefined {
  return goals.get(goalId);
}

export function getTask(taskId: string): PlannedTask | undefined {
  return tasks.get(taskId);
}

export function listGoals(): Goal[] {
  return [...goals.values()].sort((a, b) => a.createdAt - b.createdAt);
}

export function listTasks(goalId: string): PlannedTask[] {
  const goal = goals.get(goalId);
  if (!goal) return [];
  return goal.taskIds.map((tid) => tasks.get(tid)!);
}

/** Recompute goal status from its tasks. */
export function refreshGoalStatus(goalId: string): Goal["status"] {
  const goal = goals.get(goalId);
  if (!goal) throw new Error(`unknown goal '${goalId}'`);
  const all = goal.taskIds.map((tid) => tasks.get(tid)!);
  if (all.length > 0 && all.every((t) => t.status === "done")) goal.status = "achieved";
  else if (all.some((t) => t.status === "failed")) goal.status = "failed";
  else if (goal.status === "active") goal.status = "active";
  return goal.status;
}

export function cancelGoal(goalId: string): boolean {
  const goal = goals.get(goalId);
  if (!goal) return false;
  goal.status = "cancelled";
  for (const tid of goal.taskIds) {
    const t = tasks.get(tid)!;
    if (t.status === "pending" || t.status === "blocked" || t.status === "ready") t.status = "cancelled";
  }
  audit("autonomy", "goal:cancel", { ok: true, detail: goalId });
  return true;
}