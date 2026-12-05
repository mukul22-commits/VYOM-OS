import { describe, expect, it, beforeEach } from "vitest";
import { vault } from "../core/security/vault";
import { personalStore } from "../core/personal/store";
import { createTask, completeTask, cancelTask, isOverdue, isDueOn, dayWindow, parseDueText } from "../core/personal/tasks";
import { createReminder, dueReminders, fireReminder } from "../core/personal/reminders";
import { createNote, updateNote, searchNotes, notesByTag } from "../core/personal/notes";
import { createProject, setProjectStatus, projectProgress, linkTaskToProject } from "../core/personal/projects";
import { addLocalEvent, listDayEvents, registerCalendarProvider } from "../core/personal/calendar";
import { productivityStats } from "../core/personal/analytics";
import { buildDailyBriefing, formatBriefingText } from "../core/personal/briefing";
import { runDocumentOperation } from "../core/personal/document";
import { handlePersonalVoice } from "../core/personal/voice";
import { personalOS } from "../core/personal";
import type { CalendarProvider } from "../core/personal/types";

const SECRET = "test personal secret phrase 42";

beforeEach(async () => {
  await vault.wipe();
  await vault.create(SECRET);
  await personalStore.clearAll();
});

describe("personal tasks", () => {
  it("creates, completes, and cancels tasks with audit", async () => {
    const task = await createTask({ title: "Write report", dueAt: Date.now() + 3600_000 });
    expect(task.status).toBe("open");
    expect(task.autoCreated).toBeUndefined();

    const done = await completeTask(task.id);
    expect(done?.status).toBe("done");
    expect(done?.completedAt).not.toBeNull();

    const cancelled = await cancelTask(task.id);
    expect(cancelled?.status).toBe("cancelled");
  });

  it("rejects empty titles", async () => {
    await expect(createTask({ title: "   " })).rejects.toThrow("title is required");
  });

  it("classifies due/overdue with day windows", async () => {
    const now = new Date();
    const window = dayWindow(now);
    const today = await createTask({ title: "today", dueAt: window.start });
    const overdue = await createTask({ title: "overdue", dueAt: window.start - 1 });
    const later = await createTask({ title: "later", dueAt: window.end + 1 });
    expect(isDueOn(today, window.start, window.end)).toBe(true);
    expect(isOverdue(overdue, window.start)).toBe(true);
    expect(isOverdue(later, window.start)).toBe(false);
  });

  it("parses natural due text", async () => {
    const now = new Date(2026, 0, 15, 10, 0);
    const tomorrow = parseDueText("tomorrow", now);
    expect(tomorrow).toBe(dayWindow(now).end);
    expect(parseDueText("in 2 hours", now)).toBeGreaterThan(now.getTime());
    expect(parseDueText("garbage", now)).toBeNull();
  });

  it("marks auto-created tasks", async () => {
    const task = await createTask({ title: "from voice" }, { auto: true });
    expect(task.autoCreated).toBe(true);
  });
});

describe("personal reminders", () => {
  it("creates, fires once, and lists due reminders", async () => {
    const r = await createReminder({ label: "Standup", at: Date.now() - 1000 });
    const due = await dueReminders();
    expect(due.some((d) => d.id === r.id)).toBe(true);
    await fireReminder(r.id);
    expect((await dueReminders()).some((d) => d.id === r.id)).toBe(false);
  });

  it("requires a label", async () => {
    await expect(createReminder({ label: " ", at: Date.now() })).rejects.toThrow("label is required");
  });
});

describe("personal notes", () => {
  it("creates, updates, searches, tags", async () => {
    const note = await createNote({ title: "Groceries", content: "milk eggs bread", tags: ["home"] });
    const updated = await updateNote(note.id, { content: "milk eggs bread butter" });
    expect(updated?.content).toContain("butter");
    const all = await personalStore.listNotes();
    expect(searchNotes(all, "butter").length).toBe(1);
    expect((await notesByTag("home")).length).toBe(1);
    expect(note.encrypted).toBe(true); // vault unlocked at write time
  });

  it("deletes explicitly", async () => {
    const note = await createNote({ title: "x", content: "y" });
    await personalStore.deleteNote(note.id);
    expect(await personalStore.getNote(note.id)).toBeNull();
  });
});

describe("personal projects", () => {
  it("tracks progress from linked tasks", async () => {
    const project = await createProject({ name: "Launch" });
    const t1 = await createTask({ title: "a" });
    const t2 = await createTask({ title: "b" });
    await linkTaskToProject(project.id, t1.id);
    await linkTaskToProject(project.id, t2.id);
    await completeTask(t1.id);
    const fresh = (await personalStore.listProjects()).find((p) => p.id === project.id);
    expect(fresh).toBeTruthy();
    const statuses = new Map<string, "open" | "done" | "cancelled">([
      [t1.id, "done"],
      [t2.id, "open"],
    ]);
    expect(projectProgress(fresh as never, statuses)).toBeCloseTo(0.5);
    await setProjectStatus(project.id, "archived");
    const archived = (await personalStore.listProjects()).find((p) => p.id === project.id);
    expect(archived?.status).toBe("archived");
  });
});

describe("personal calendar", () => {
  it("reads day events through the configured provider", async () => {
    const now = new Date(2026, 0, 15, 9, 0);
    const start = now.getTime();
    await addLocalEvent({ id: "e1", title: "Sync", startAt: start + 1000, endAt: start + 3600_000, source: "local" });
    const events = await listDayEvents(start, start + 86_400_000);
    expect(events.some((e) => e.id === "e1")).toBe(true);
  });

  it("supports provider registration (no hardcoded credentials)", async () => {
    const fake: CalendarProvider = {
      id: "test-proxy",
      displayName: "Test Proxy",
      listEvents: async () => [{ id: "x", title: "External", startAt: 1, endAt: 2, source: "test-proxy" }],
    };
    registerCalendarProvider(fake);
    const providers = personalOS.calendar.providers();
    expect(providers.some((p) => p.id === "test-proxy")).toBe(true);
  });
});

describe("personal analytics + briefing", () => {
  it("computes stats and builds a briefing", async () => {
    const now = new Date();
    const t = await createTask({ title: "Ship it", dueAt: dayWindow(now).start + 1000 });
    await completeTask(t.id);
    const stats = await productivityStats(now);
    expect(stats.completedToday).toBe(1);
    expect(stats.streakDays).toBeGreaterThanOrEqual(1);

    const briefing = await buildDailyBriefing(now);
    expect(briefing.dueToday.length).toBe(0); // completed
    expect(briefing.date).toBe(
      `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`
    );
    expect(formatBriefingText(briefing)).toContain("today");
  });
});

describe("personal document operations", () => {
  it("summarizes locally when no AI provider is configured", async () => {
    const old = { ...process.env };
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    const result = await runDocumentOperation({
      op: "summarize",
      title: "Memo",
      content: "First sentence of the memo. Second sentence. Third sentence. Fourth sentence.",
      sourceRef: "sandbox/memo.txt",
    });
    expect(result.viaAI).toBe(false);
    expect(result.output.length).toBeGreaterThan(10);
    expect(result.sourceRef).toBe("sandbox/memo.txt");
    process.env.GEMINI_API_KEY = old.GEMINI_API_KEY;
  });

  it("extracts keywords", async () => {
    const result = await runDocumentOperation({
      op: "keywords",
      title: "t",
      content: "security sandbox security audit sandbox",
    });
    expect(result.output).toContain("security");
  });
});

describe("personal voice workflows", () => {
  it("answers 'what do I have today' with a briefing", async () => {
    const action = await handlePersonalVoice(
      "what do I have today",
      { createTask: async () => undefined, openWorkspace: () => undefined, summarizeDocument: async () => "" },
      new Date(2026, 0, 15, 9, 0)
    );
    expect(action.kind).toBe("briefing");
    expect(action.reply).toContain("Good morning");
  });

  it("creates a task for tomorrow", async () => {
    const action = await handlePersonalVoice(
      "create a task for tomorrow: finish the report",
      { createTask: async () => undefined, openWorkspace: () => undefined, summarizeDocument: async () => "" },
      new Date(2026, 0, 15, 9, 0)
    );
    expect(action.kind).toBe("create-task");
    if (action.kind === "create-task") {
      expect(action.title).toContain("finish the report");
      expect(action.dueAt).not.toBeNull();
    }
  });

  it("never executes destructive intents by voice", async () => {
    const action = await handlePersonalVoice(
      "delete my task report",
      { createTask: async () => undefined, openWorkspace: () => undefined, summarizeDocument: async () => "" },
      new Date(2026, 0, 15, 9, 0)
    );
    expect(action.kind).toBe("needs-confirmation");
  });
});

describe("personal export", () => {
  it("exports all personal data explicitly", async () => {
    await createTask({ title: "exported task" });
    await createNote({ title: "n", content: "c" });
    const raw = await personalStore.exportAll();
    const parsed = JSON.parse(raw) as { tasks: unknown[]; notes: unknown[] };
    expect(parsed.tasks.length).toBe(1);
    expect(parsed.notes.length).toBe(1);
  });
});