/* Quick actions — one-tap personal workflows. Actions are declarative and
   audited when run; nothing destructive is ever a quick action. */

import { audit } from "../security/audit-log";
import { personalStore } from "./store";
import type { QuickAction } from "./types";

let seq = 0;

export const DEFAULT_QUICK_ACTIONS: QuickAction[] = [
  { id: "qa-briefing", label: "Today briefing", hint: "What's on today", kind: "briefing" },
  { id: "qa-task", label: "New task", hint: "Capture a task", kind: "task" },
  { id: "qa-note", label: "New note", hint: "Capture a note", kind: "note" },
  { id: "qa-files", label: "Find file", hint: "Search the sandbox", kind: "files" },
  { id: "qa-analytics", label: "My productivity", hint: "Streaks and stats", kind: "analytics" },
];

export async function listQuickActions(): Promise<QuickAction[]> {
  const custom = await personalStore.listQuickActions();
  return [...DEFAULT_QUICK_ACTIONS, ...custom];
}

export async function addQuickAction(action: QuickAction): Promise<void> {
  if (!action.label.trim()) throw new Error("quick action label is required");
  await personalStore.saveQuickAction({ ...action, id: action.id || `qa-${Date.now().toString(36)}-${++seq}` });
  audit("personal", "quick-action:add", { ok: true, detail: action.label });
}

export async function removeQuickAction(id: string): Promise<void> {
  await personalStore.deleteQuickAction(id);
  audit("personal", "quick-action:remove", { ok: true, detail: id });
}

export function runQuickAction(
  action: QuickAction,
  dispatch: (kind: QuickAction["kind"], payload?: Record<string, unknown>) => void
): void {
  audit("personal", "quick-action:run", { ok: true, detail: `${action.id}:${action.kind}` });
  dispatch(action.kind, action.payload);
}