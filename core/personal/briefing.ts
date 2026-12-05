/* Daily briefing — one aggregate view of the day: due tasks, overdue items,
   upcoming reminders, calendar events (via the configured provider), recent
   notes, open projects, and productivity stats. */

import { personalStore } from "./store";
import { listDayEvents } from "./calendar";
import { productivityStats } from "./analytics";
import { isDueOn, isOverdue, dayWindow } from "./tasks";
import { upcomingReminders } from "./reminders";
import type { DailyBriefing } from "./types";

function greetingFor(now: Date): string {
  const h = now.getHours();
  if (h < 5) return "Good night";
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

export async function buildDailyBriefing(now = new Date()): Promise<DailyBriefing> {
  const window = dayWindow(now);
  const [tasks, reminders, notes, projects, stats, events] = await Promise.all([
    personalStore.listTasks(),
    personalStore.listReminders(),
    personalStore.listNotes(),
    personalStore.listProjects(),
    productivityStats(now),
    listDayEvents(window.start, window.end),
  ]);

  const sorted = [...tasks].sort((a, b) => (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity));
  const dueToday = sorted.filter((t) => isDueOn(t, window.start, window.end));
  const overdue = sorted.filter((t) => isOverdue(t, now.getTime()));

  return {
    date: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`,
    greeting: greetingFor(now),
    dueToday,
    overdue,
    reminders: await upcomingReminders(window.start, window.end, now.getTime()),
    events,
    recentNotes: notes.slice(0, 5),
    openProjects: projects.filter((p) => p.status === "active"),
    stats,
    builtAt: now.getTime(),
  };
}

export function formatBriefingText(briefing: DailyBriefing): string {
  const lines: string[] = [];
  lines.push(`${briefing.greeting}. Here is your day:`);
  if (briefing.dueToday.length === 0 && briefing.overdue.length === 0) {
    lines.push("No tasks due today.");
  } else {
    if (briefing.dueToday.length > 0) {
      lines.push(`Due today (${briefing.dueToday.length}):`);
      for (const t of briefing.dueToday) lines.push(`- ${t.title}${t.priority === "high" ? " (high)" : ""}`);
    }
    if (briefing.overdue.length > 0) {
      lines.push(`Overdue (${briefing.overdue.length}):`);
      for (const t of briefing.overdue.slice(0, 5)) lines.push(`- ${t.title}`);
    }
  }
  if (briefing.reminders.length > 0) {
    lines.push(`Reminders (${briefing.reminders.length}):`);
    for (const r of briefing.reminders) lines.push(`- ${r.label}`);
  }
  if (briefing.events.length > 0) {
    lines.push(`Calendar (${briefing.events.length}):`);
    for (const e of briefing.events) lines.push(`- ${e.title}`);
  }
  lines.push(
    `Progress: ${briefing.stats.completedToday} done today, ${briefing.stats.streakDays}-day streak, ${briefing.stats.openCount} open.`
  );
  return lines.join("\n");
}