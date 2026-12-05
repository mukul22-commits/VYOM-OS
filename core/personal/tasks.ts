/* Task domain — CRUD with due-date semantics. Destructive actions
   (delete, cancel) require explicit confirmation at the caller. */

import { audit } from "../security/audit-log";
import { personalStore } from "./store";
import type { Task } from "./types";

let seq = 0;

export function newTaskId(): string {
  seq += 1;
  return `task-${Date.now().toString(36)}-${seq}`;
}

export async function createTask(
  input: { title: string; detail?: string; dueAt?: number | null; priority?: Task["priority"]; projectId?: string },
  opts: { auto?: boolean } = {}
): Promise<Task> {
  const task: Task = {
    id: newTaskId(),
    title: input.title.trim(),
    detail: input.detail?.trim() || undefined,
    dueAt: input.dueAt ?? null,
    priority: input.priority ?? "normal",
    projectId: input.projectId,
    status: "open",
    createdAt: Date.now(),
    completedAt: null,
    autoCreated: opts.auto,
  };
  if (!task.title) throw new Error("task title is required");
  await personalStore.saveTask(task);
  return task;
}

export async function completeTask(id: string): Promise<Task | null> {
  const task = await personalStore.getTask(id);
  if (!task) return null;
  if (task.status !== "open") throw new Error(`cannot complete task in status '${task.status}'`);
  const updated: Task = { ...task, status: "done", completedAt: Date.now() };
  await personalStore.saveTask(updated);
  audit("personal", "task:complete", { ok: true, detail: id });
  return updated;
}

export async function cancelTask(id: string): Promise<Task | null> {
  const task = await personalStore.getTask(id);
  if (!task) return null;
  const updated: Task = { ...task, status: "cancelled", completedAt: Date.now() };
  await personalStore.saveTask(updated);
  audit("personal", "task:cancel", { ok: true, detail: id });
  return updated;
}

export async function updateTask(id: string, patch: Partial<Omit<Task, "id">>): Promise<Task | null> {
  const task = await personalStore.getTask(id);
  if (!task) return null;
  const updated: Task = { ...task, ...patch, id: task.id };
  await personalStore.saveTask(updated);
  return updated;
}

export function isOverdue(task: Task, now = Date.now()): boolean {
  return task.status === "open" && task.dueAt !== null && task.dueAt < now;
}

export function isDueOn(task: Task, dayStart: number, dayEnd: number): boolean {
  return task.status === "open" && task.dueAt !== null && task.dueAt >= dayStart && task.dueAt <= dayEnd;
}

export function dayWindow(day: Date): { start: number; end: number } {
  const start = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
  return { start, end: start + 86_400_000 };
}

export function parseDueText(text: string, now = new Date()): number | null {
  const t = text.toLowerCase().trim();
  const day = dayWindow(now);
  if (t === "today") return day.start;
  if (t === "tomorrow") return day.end;
  if (/^in \d+ (minute|minutes|hour|hours|day|days)$/.test(t)) {
    const n = parseInt(t.match(/\d+/)?.[0] ?? "0", 10);
    const unit = /minute/.test(t) ? 60_000 : /hour/.test(t) ? 3_600_000 : 86_400_000;
    return Date.now() + n * unit;
  }
  return null;
}