"use client";

/* Personal dashboard UI state — thin bridge between core/personal and the
   Personal panel. All mutations go through personalOS (which audits). */

import { create } from "zustand";
import { personalOS } from "@/core/personal";
import type { SandboxFileEntry } from "@/core/personal/types";
import type { DailyBriefing, Note, Project, Reminder, Task, ProductivityStats } from "@/core/personal/types";

interface PersonalState {
  briefing: DailyBriefing | null;
  tasks: Task[];
  reminders: Reminder[];
  notes: Note[];
  projects: Project[];
  stats: ProductivityStats | null;
  files: SandboxFileEntry[];
  loading: boolean;
  refresh(): Promise<void>;
  createTask(title: string, dueText?: string): Promise<void>;
  completeTask(id: string): Promise<void>;
  createReminder(label: string, at: number): Promise<void>;
  createNote(title: string, content: string): Promise<void>;
  deleteNote(id: string): Promise<void>;
  refreshFiles(): Promise<void>;
}

export const usePersonalStore = create<PersonalState>((set, get) => ({
  briefing: null,
  tasks: [],
  reminders: [],
  notes: [],
  projects: [],
  stats: null,
  files: [],
  loading: false,

  refresh: async () => {
    set({ loading: true });
    try {
      const [briefing, tasks, reminders, notes, projects, stats] = await Promise.all([
        personalOS.dashboard(),
        personalOS.tasks.list(),
        personalOS.reminders.list(),
        personalOS.notes.list(),
        personalOS.projects.list(),
        personalOS.analytics(),
      ]);
      set({ briefing, tasks, reminders, notes, projects, stats, loading: false });
    } catch {
      set({ loading: false });
    }
  },

  createTask: async (title, dueText) => {
    const dueAt = dueText ? personalOS.tasks.parseDueText(dueText) : null;
    await personalOS.tasks.create({ title, dueAt });
    await get().refresh();
  },

  completeTask: async (id) => {
    await personalOS.tasks.complete(id);
    await get().refresh();
  },

  createReminder: async (label, at) => {
    await personalOS.reminders.create({ label, at });
    await get().refresh();
  },

  createNote: async (title, content) => {
    await personalOS.notes.create({ title, content });
    await get().refresh();
  },

  deleteNote: async (id) => {
    await personalOS.notes.delete(id);
    await get().refresh();
  },

  refreshFiles: async () => {
    try {
      set({ files: (await personalOS.files.list()) as SandboxFileEntry[] });
    } catch {
      set({ files: [] });
    }
  },
}));