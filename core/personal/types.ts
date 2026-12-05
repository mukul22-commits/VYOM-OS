/* VYOM Personal OS — domain model. All personal data is permission-controlled
   (Scope "personal"), never silently modified or deleted, and every important
   automated action is audited. */

export type TaskStatus = "open" | "done" | "cancelled";

export interface Task {
  id: string;
  title: string;
  detail?: string;
  dueAt: number | null; // ms epoch
  status: TaskStatus;
  priority: "low" | "normal" | "high";
  projectId?: string;
  createdAt: number;
  completedAt: number | null;
  /** Set when the task was created by an automated actor (voice/AI). */
  autoCreated?: boolean;
}

export interface Reminder {
  id: string;
  label: string;
  at: number; // ms epoch
  fired: boolean;
  createdAt: number;
  /** Set when the reminder was created by an automated actor. */
  autoCreated?: boolean;
}

export interface Note {
  id: string;
  title: string;
  content: string;
  tags: string[];
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
  /** Source reference when the note was produced from a document. */
  sourceRef?: string;
  /** True when content is stored encrypted (vault unlocked at write time). */
  encrypted: boolean;
}

export type ProjectStatus = "active" | "paused" | "archived";

export interface Project {
  id: string;
  name: string;
  description?: string;
  status: ProjectStatus;
  workspaceId?: string; // linked spatial workspace
  taskIds: string[];
  createdAt: number;
}

/** External calendar events arrive through a provider — never hardcoded. */
export interface CalendarEvent {
  id: string;
  title: string;
  startAt: number;
  endAt: number;
  location?: string;
  source: string; // provider id
  allDay?: boolean;
}

export interface CalendarProvider {
  readonly id: string;
  readonly displayName: string;
  /** Read events in [from, to]. Providers must be user-authorized. */
  listEvents(from: number, to: number): Promise<CalendarEvent[]>;
}

export interface SandboxFileEntry {
  name: string;
  isDir: boolean;
}

export interface QuickAction {
  id: string;
  label: string;
  hint: string;
  kind: "briefing" | "task" | "note" | "files" | "analytics" | "open";
  payload?: Record<string, unknown>;
}

export interface Preference {
  wakeWordEnabled: boolean;
  dailyBriefingTime: string; // "HH:mm"
  remindersChannel: "toast" | "voice" | "both";
  autoFileSearch: boolean;
  analyticsEnabled: boolean;
  calendarProviderId: string | null;
}

export interface ProductivityStats {
  completedToday: number;
  completed7d: number;
  completionRate: number; // 0..1 over the last 7d window
  streakDays: number; // consecutive days with ≥1 completed task
  openCount: number;
  overdueCount: number;
  topProjects: { projectId: string; done: number }[];
}

export interface DailyBriefing {
  date: string; // ISO yyyy-mm-dd
  greeting: string;
  dueToday: Task[];
  overdue: Task[];
  reminders: Reminder[];
  events: CalendarEvent[];
  recentNotes: Note[];
  openProjects: Project[];
  stats: ProductivityStats;
  builtAt: number;
}

/** Result of an AI-assisted document operation (never edits the file). */
export interface DocumentOperationResult {
  op: "summarize" | "extract" | "keywords";
  title: string;
  output: string;
  sourceRef?: string;
  viaAI: boolean; // true when produced by the model provider
  /** Where the content went: "none" = stayed local, "cloud-provider" = explicit-consent egress. */
  dataEgress: "none" | "cloud-provider";
}