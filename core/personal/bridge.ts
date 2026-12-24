/* Personal Work Cross-App Integration Bridge.
   Connects every VYOM app (Calendar, Stocks, Weather, Music, News, Instagram,
   Sports, Comms, Developer, Agents, Memory) directly into Personal OS tasks,
   reminders, notes, calendar events, and AI Assistant sandboxed context. */

import { personalOS } from "./index";
import { audit } from "@/core/security/audit-log";
import type { SandboxedContext } from "@/core/ai/types";
import { usePersonalStore } from "@/stores/personal";
import { useCommsStore } from "@/stores/comms";
import { useMemoryStore } from "@/stores/memory";
import { useAgentOSStore } from "@/core/agents/store";
import { useSettingsStore } from "@/stores/settings";
import { useSessionStore } from "@/stores/session";
import { useLocationStore } from "@/stores/location";
import { listRepositories } from "@/core/developer/repository";

export interface AppTicker {
  symbol: string;
  price: number | null;
  change: number | null;
}

export interface PersistedAppWorkspaceState {
  tickers: AppTicker[];
  weatherCity: string;
  sportsTeam: string;
  newsTopic: string;
}

const APP_STATE_KEY = "vyom.app.state.v1";

export const DEFAULT_APP_WORKSPACE_STATE: PersistedAppWorkspaceState = {
  tickers: [
    { symbol: "NVDA", price: null, change: null },
    { symbol: "GOOGL", price: null, change: null },
    { symbol: "MSFT", price: null, change: null },
    { symbol: "AAPL", price: null, change: null },
  ],
  weatherCity: "San Francisco",
  sportsTeam: "",
  newsTopic: "Spatial Computing & On-Device AI",
};

export function readAppWorkspaceState(): PersistedAppWorkspaceState {
  if (typeof localStorage === "undefined") {
    return { ...DEFAULT_APP_WORKSPACE_STATE };
  }
  try {
    const raw = localStorage.getItem(APP_STATE_KEY);
    if (!raw) return { ...DEFAULT_APP_WORKSPACE_STATE };
    const parsed = JSON.parse(raw) as Partial<PersistedAppWorkspaceState>;
    return {
      tickers: Array.isArray(parsed.tickers) && parsed.tickers.length > 0
        ? parsed.tickers
        : DEFAULT_APP_WORKSPACE_STATE.tickers,
      weatherCity: typeof parsed.weatherCity === "string" && parsed.weatherCity.trim()
        ? parsed.weatherCity
        : DEFAULT_APP_WORKSPACE_STATE.weatherCity,
      sportsTeam: typeof parsed.sportsTeam === "string" && parsed.sportsTeam.trim()
        ? parsed.sportsTeam
        : DEFAULT_APP_WORKSPACE_STATE.sportsTeam,
      newsTopic: typeof parsed.newsTopic === "string" && parsed.newsTopic.trim()
        ? parsed.newsTopic
        : DEFAULT_APP_WORKSPACE_STATE.newsTopic,
    };
  } catch {
    return { ...DEFAULT_APP_WORKSPACE_STATE };
  }
}

export function writeAppWorkspaceState(patch: Partial<PersistedAppWorkspaceState>): PersistedAppWorkspaceState {
  const next = { ...readAppWorkspaceState(), ...patch };
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(APP_STATE_KEY, JSON.stringify(next));
    } catch {
      /* ignore storage quota errors */
    }
  }
  return next;
}

export async function addWorkTaskFromApp(
  sourceApp: string,
  title: string,
  opts?: { detail?: string; dueText?: string; priority?: "low" | "normal" | "high" }
): Promise<void> {
  const cleanTitle = title.trim();
  if (!cleanTitle) return;
  const dueAt = opts?.dueText ? personalOS.tasks.parseDueText(opts.dueText) : null;
  await personalOS.tasks.create({
    title: cleanTitle,
    detail: opts?.detail ?? `Created from ${sourceApp}`,
    dueAt,
    priority: opts?.priority ?? "normal",
  });
  await usePersonalStore.getState().refresh();
  audit("personal", `app-task:${sourceApp}`, { ok: true, detail: cleanTitle.slice(0, 80) });
}

export async function addWorkNoteFromApp(
  sourceApp: string,
  title: string,
  content: string,
  tags: string[] = []
): Promise<void> {
  const cleanBody = content.trim();
  if (!cleanBody) return;
  await personalOS.notes.create({
    title: title.trim() || `${sourceApp} note`,
    content: cleanBody,
    tags: Array.from(new Set([sourceApp, ...tags])),
    sourceRef: `app:${sourceApp}`,
  });
  await usePersonalStore.getState().refresh();
  audit("personal", `app-note:${sourceApp}`, { ok: true, detail: title.slice(0, 80) });
}

export async function addWorkReminderFromApp(
  sourceApp: string,
  label: string,
  minutesFromNow = 60
): Promise<void> {
  const cleanLabel = label.trim();
  if (!cleanLabel) return;
  const mins = Number.isFinite(minutesFromNow) && minutesFromNow > 0 ? minutesFromNow : 60;
  await personalOS.reminders.create({
    label: cleanLabel,
    at: Date.now() + mins * 60_000,
  });
  await usePersonalStore.getState().refresh();
  audit("personal", `app-reminder:${sourceApp}`, { ok: true, detail: cleanLabel.slice(0, 80) });
}

export async function addCalendarItemFromApp(
  title: string,
  dueText = "today"
): Promise<void> {
  const clean = title.trim();
  if (!clean) return;
  const targetAt = personalOS.tasks.parseDueText(dueText) ?? Date.now() + 3_600_000;
  await personalOS.calendar.addLocalEvent({
    id: `cal-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    title: clean,
    startAt: targetAt,
    endAt: targetAt + 3_600_000,
    source: "local",
  });
  await personalOS.tasks.create({
    title: clean,
    detail: "Scheduled from Calendar workspace",
    dueAt: targetAt,
  });
  await usePersonalStore.getState().refresh();
  audit("personal", "app-calendar-sync", { ok: true, detail: clean.slice(0, 80) });
}

/** Collect live fenced context across Personal OS, Comms, Memory, Agents,
 *  Developer repositories, and user app preferences for the AI Assistant. */
export function buildUnifiedAppContext(): SandboxedContext[] {
  const blocks: SandboxedContext[] = [];

  const personal = usePersonalStore.getState();
  const openTasks = personal.tasks.filter((t) => t.status === "open").slice(0, 10);
  const events = personal.briefing?.events ?? [];
  if (
    openTasks.length > 0 ||
    personal.reminders.length > 0 ||
    personal.notes.length > 0 ||
    personal.projects.length > 0 ||
    events.length > 0
  ) {
    blocks.push({
      source: "personal-os",
      untrusted: true,
      text: [
        `Open tasks (${openTasks.length}): ${openTasks.map((t) => t.title).join("; ") || "none"}`,
        `Reminders (${personal.reminders.length}): ${personal.reminders.slice(0, 5).map((r) => r.label).join("; ") || "none"}`,
        `Calendar events today (${events.length}): ${events.slice(0, 5).map((e) => e.title).join("; ") || "none"}`,
        `Projects (${personal.projects.length}): ${personal.projects.slice(0, 5).map((p) => `${p.name} [${p.status}]`).join("; ") || "none"}`,
        `Recent notes (${personal.notes.length}): ${personal.notes.slice(0, 4).map((n) => n.title).join("; ") || "none"}`,
      ].join("\n"),
    });
  }

  const comms = useCommsStore.getState();
  const activeMsgs = comms.messages
    .filter((m) => m.folder === "inbox" || m.folder === "escalated")
    .slice(0, 8);
  if (activeMsgs.length > 0) {
    blocks.push({
      source: "comms-inbox",
      untrusted: true,
      text: activeMsgs
        .map(
          (m) =>
            `[${m.channel.toUpperCase()} · ${m.folder.toUpperCase()} · ${m.urgency}] ${m.senderName} (${m.senderHandle}): ${m.subject} — ${m.body.slice(0, 140)}`
        )
        .join("\n"),
    });
  }

  const mem = useMemoryStore.getState();
  const approvedMem = mem.entries.filter((e) => e.approved).slice(0, 6);
  if (approvedMem.length > 0) {
    blocks.push({
      source: "memory-vault",
      untrusted: true,
      text: approvedMem
        .map((m) => `[${m.kind}] ${m.summary ?? m.content.slice(0, 120)}`)
        .join("\n"),
    });
  }

  const agents = useAgentOSStore.getState();
  const activeSessions = Object.values(agents.sessions);
  if (activeSessions.length > 0 || agents.approvals.length > 0) {
    blocks.push({
      source: "agent-os",
      untrusted: true,
      text: [
        `Active agent sessions: ${activeSessions.map((s) => `${s.agentId} (${s.status}): ${s.goal}`).slice(0, 4).join("; ") || "none"}`,
        `Pending tool approvals: ${agents.approvals.length}`,
      ].join("\n"),
    });
  }

  const repos = listRepositories();
  if (repos.length > 0) {
    blocks.push({
      source: "developer-os",
      untrusted: true,
      text: `Workspaces (${repos.length}): ${repos.slice(0, 4).map((r) => `${r.name} (${r.files.length} files)`).join("; ")}`,
    });
  }

  const appState = readAppWorkspaceState();
  blocks.push({
    source: "connected-apps",
    untrusted: true,
    text: [
      `Stocks watchlist: ${appState.tickers
        .map((t) =>
          typeof t.price === "number" && typeof t.change === "number"
            ? `${t.symbol} $${t.price.toFixed(2)} (${t.change >= 0 ? "+" : ""}${t.change.toFixed(2)}%)`
            : `${t.symbol} (quote unavailable)`
        )
        .join(", ")}`,
      `Weather location: ${appState.weatherCity}`,
      `Sports focus: ${appState.sportsTeam || "not set"}`,
      `News topic: ${appState.newsTopic}`,
    ].join("\n"),
  });

  const geoAllowed = useSettingsStore.getState().geolocationEnabled;
  const privacyLocked = useSessionStore.getState().privacyLocked;
  const coords = useLocationStore.getState().coords;
  if (geoAllowed && !privacyLocked && coords) {
    blocks.push({
      source: "device-geolocation",
      untrusted: true,
      text: [
        `Approximate coordinates: ${coords.latitude}, ${coords.longitude}`,
        `Accuracy: ${coords.accuracyMeters !== null ? `~${coords.accuracyMeters} m` : "standard"}`,
        `Timezone: ${coords.timezone}`,
      ].join("\n"),
    });
  }

  return blocks;
}
