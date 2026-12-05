/* Productivity analytics — local, aggregated, never transmitted. Derived
   purely from task history and completion timestamps. */

import { personalStore } from "./store";
import type { ProductivityStats } from "./types";

function dayStartOffset(daysAgo: number, now = new Date()): number {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return d.getTime() - daysAgo * 86_400_000;
}

export async function productivityStats(now = new Date()): Promise<ProductivityStats> {
  const tasks = await personalStore.listTasks();
  const todayStart = dayStartOffset(0, now);
  const weekStart = dayStartOffset(6, now);

  const completedToday = tasks.filter((t) => t.completedAt !== null && t.completedAt >= todayStart).length;
  const window = tasks.filter((t) => t.createdAt <= now.getTime());
  const completed7d = tasks.filter((t) => t.completedAt !== null && t.completedAt >= weekStart).length;
  const open = tasks.filter((t) => t.status === "open");
  const done = tasks.filter((t) => t.status === "done" && t.completedAt !== null);

  const completionRate =
    window.length === 0 ? 0 : tasks.filter((t) => t.status === "done").length / Math.max(window.length, 1);

  // streak: consecutive days ending today (or yesterday) with ≥1 completion
  let streakDays = 0;
  let cursor = dayStartOffset(0, now);
  const completedDays = new Set(
    done.map((t) => {
      const c = new Date(t.completedAt as number);
      return new Date(c.getFullYear(), c.getMonth(), c.getDate()).getTime();
    })
  );
  if (!completedDays.has(cursor)) cursor -= 86_400_000; // allow streak anchored on yesterday
  while (completedDays.has(cursor)) {
    streakDays += 1;
    cursor -= 86_400_000;
  }

  const projectDone = new Map<string, number>();
  for (const t of done) {
    if (t.projectId) projectDone.set(t.projectId, (projectDone.get(t.projectId) ?? 0) + 1);
  }
  const topProjects = [...projectDone.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([projectId, doneCount]) => ({ projectId, done: doneCount }));

  return {
    completedToday,
    completed7d,
    completionRate,
    streakDays,
    openCount: open.length,
    overdueCount: open.filter((t) => t.dueAt !== null && t.dueAt < now.getTime()).length,
    topProjects,
  };
}