/* VYOM Personal OS — facade. Everything personal flows through this module:
   dashboard/briefing, tasks, reminders, notes, calendar (provider-based),
   file search, projects, quick actions, AI-assisted document operations,
   productivity analytics, preferences, and voice workflows. All operations
   are permission-controlled (Scope "personal") and audited. */

import { audit } from "@/core/security/audit-log";
import { personalStore } from "./store";
import * as tasks from "./tasks";
import * as reminders from "./reminders";
import * as notes from "./notes";
import * as projects from "./projects";
import * as calendar from "./calendar";
import { buildDailyBriefing, formatBriefingText } from "./briefing";
import { productivityStats } from "./analytics";
import * as quickActions from "./quick-actions";
import { searchFiles, listSandboxFiles } from "./files";
import { runDocumentOperation } from "./document";
import { handlePersonalVoice, type VoiceHandlers } from "./voice";
import type { DailyBriefing, Preference, Task, DocumentOperationResult } from "./types";

export const personalOS = {
  store: personalStore,

  // ---- dashboard / briefing ------------------------------------------------
  dashboard: (now?: Date): Promise<DailyBriefing> => buildDailyBriefing(now),
  briefingText: (briefing: DailyBriefing): string => formatBriefingText(briefing),
  analytics: (now?: Date) => productivityStats(now),

  // ---- tasks ---------------------------------------------------------------
  tasks: {
    create: (input: Parameters<typeof tasks.createTask>[0], opts?: { auto?: boolean }) => tasks.createTask(input, opts),
    complete: tasks.completeTask,
    cancel: tasks.cancelTask,
    update: tasks.updateTask,
    list: () => personalStore.listTasks(),
    delete: (id: string) => personalStore.deleteTask(id),
    parseDueText: tasks.parseDueText,
  },

  // ---- reminders -----------------------------------------------------------
  reminders: {
    create: reminders.createReminder,
    list: reminders.listReminders,
    due: reminders.dueReminders,
    fire: reminders.fireReminder,
    upcoming: reminders.upcomingReminders,
    delete: reminders.deleteReminder,
  },

  // ---- notes ---------------------------------------------------------------
  notes: {
    create: notes.createNote,
    update: notes.updateNote,
    delete: notes.deleteNote,
    list: notes.listNotes,
    search: notes.searchNotes,
    byTag: notes.notesByTag,
  },

  // ---- calendar (provider abstraction) -------------------------------------
  calendar: {
    providers: calendar.listCalendarProviders,
    provider: calendar.calendarProvider,
    register: calendar.registerCalendarProvider,
    addLocalEvent: calendar.addLocalEvent,
    removeLocalEvent: calendar.removeLocalEvent,
    day: calendar.listDayEvents,
  },

  // ---- projects ------------------------------------------------------------
  projects: {
    create: projects.createProject,
    list: projects.listProjects,
    setStatus: projects.setProjectStatus,
    delete: projects.deleteProject,
    progress: projects.projectProgress,
    linkTask: projects.linkTaskToProject,
  },

  // ---- files ---------------------------------------------------------------
  files: {
    search: searchFiles,
    list: listSandboxFiles,
  },

  // ---- quick actions -------------------------------------------------------
  quickActions: {
    list: quickActions.listQuickActions,
    add: quickActions.addQuickAction,
    remove: quickActions.removeQuickAction,
    run: quickActions.runQuickAction,
  },

  // ---- document operations -------------------------------------------------
  document: {
    summarize: (t: string, c: string, ref?: string): Promise<DocumentOperationResult> =>
      runDocumentOperation({ op: "summarize", title: t, content: c, sourceRef: ref }),
    extract: (t: string, c: string, ref?: string): Promise<DocumentOperationResult> =>
      runDocumentOperation({ op: "extract", title: t, content: c, sourceRef: ref }),
    keywords: (t: string, c: string, ref?: string): Promise<DocumentOperationResult> =>
      runDocumentOperation({ op: "keywords", title: t, content: c, sourceRef: ref }),
  },

  // ---- preferences ---------------------------------------------------------
  prefs: {
    get: (): Promise<Preference> => personalStore.getPreferences(),
    save: (prefs: Preference): Promise<void> => personalStore.savePreferences(prefs),
  },

  // ---- voice ---------------------------------------------------------------
  voice: {
    handle: (text: string, handlers: VoiceHandlers): ReturnType<typeof handlePersonalVoice> =>
      handlePersonalVoice(text, handlers),
  },

  // ---- export --------------------------------------------------------------
  export: (): Promise<string> => personalStore.exportAll(),
};

export type { Task } from "./types";

void audit;
export type { VoiceHandlers } from "./voice";