/* Execution history — bounded, in-memory record of every task. The durable
   record is the audit log; this is the queryable surface for UI and tests. */

import type { TaskResult } from "./types";

const MAX_ENTRIES = 200;
const history: TaskResult[] = [];

export function recordExecution(result: TaskResult): void {
  history.unshift(result);
  if (history.length > MAX_ENTRIES) history.pop();
}

export function getExecution(taskId: string): TaskResult | undefined {
  return history.find((h) => h.taskId === taskId);
}

export function getHistory(agentId?: string): TaskResult[] {
  return agentId ? history.filter((h) => h.agentId === agentId) : [...history];
}

export function clearHistory(): void {
  history.length = 0;
}

export function historySize(): number {
  return history.length;
}