/* Reminder domain — due/overdue classification and fire-once semantics.
   Firing a reminder raises a notification; it is never sent silently. */

import { audit } from "../security/audit-log";
import { personalStore } from "./store";
import type { Reminder } from "./types";

let seq = 0;

export function newReminderId(): string {
  seq += 1;
  return `rem-${Date.now().toString(36)}-${seq}`;
}

export async function createReminder(
  input: { label: string; at: number },
  opts: { auto?: boolean } = {}
): Promise<Reminder> {
  if (!input.label.trim()) throw new Error("reminder label is required");
  if (!Number.isFinite(input.at)) throw new Error("reminder time is required");
  const reminder: Reminder = {
    id: newReminderId(),
    label: input.label.trim(),
    at: input.at,
    fired: false,
    createdAt: Date.now(),
    autoCreated: opts.auto,
  };
  await personalStore.saveReminder(reminder);
  return reminder;
}

export async function listReminders(): Promise<Reminder[]> {
  return personalStore.listReminders();
}

/** Reminders whose time has passed and that have not fired yet. */
export async function dueReminders(now = Date.now()): Promise<Reminder[]> {
  const all = await personalStore.listReminders();
  return all.filter((r) => !r.fired && r.at <= now);
}

/** Mark a reminder as fired — the caller dispatches the user-visible channel. */
export async function fireReminder(id: string): Promise<Reminder | null> {
  const all = await personalStore.listReminders();
  const reminder = all.find((r) => r.id === id);
  if (!reminder) return null;
  const updated: Reminder = { ...reminder, fired: true };
  await personalStore.saveReminder(updated);
  audit("personal", "reminder:fired", { ok: true, detail: reminder.label.slice(0, 60) });
  return updated;
}

export async function deleteReminder(id: string): Promise<void> {
  await personalStore.deleteReminder(id);
}

export async function upcomingReminders(from: number, to: number, now = Date.now()): Promise<Reminder[]> {
  const all = await personalStore.listReminders();
  return all.filter((r) => !r.fired && r.at >= from && r.at <= to && r.at > now);
}