import type { Scope } from "@/core/security/permissions";
import type { ShellPanel } from "@/stores/shell";

export type ModuleVisualKind =
  | "bars"
  | "candles"
  | "worlds"
  | "timeline"
  | "weather"
  | "scoreboard"
  | "stacks"
  | "equalizer"
  | "diagnostics"
  | "cortex";

export type ModuleCategory =
  | "Assistant & Comms"
  | "Personal & Productivity"
  | "Media & Feeds"
  | "System & Security";

export interface ModuleConfig {
  id: string;
  name: string;
  tagline: string;
  /** Clear, plain-language statement shown on the glass card & launcher about what this card does. */
  work: string;
  category: ModuleCategory;
  panel: ShellPanel;
  accent: string; // holographic accent color
  scope: Scope;
  visual: ModuleVisualKind;
  live: boolean;
  securityNote: string;
}

/** All spatial glass cards in the VYOM OS carousel, each stating its explicit work/purpose. */
export const MODULES: ModuleConfig[] = [
  {
    id: "ai",
    name: "AI Assistant",
    tagline: "Personal assistant & replies",
    work: "Answers questions, drafts replies & plans work",
    category: "Assistant & Comms",
    panel: "assistant",
    accent: "#c9d6ff",
    scope: "ai",
    visual: "cortex",
    live: true,
    securityNote: "Prompt-sandboxed, AI voice ibbx9zDYGvLgtYzRbqqG",
  },
  {
    id: "comms",
    name: "Calls & Comms",
    tagline: "Calls, SMS & receptionist",
    work: "Screens calls, reads messages & sends replies",
    category: "Assistant & Comms",
    panel: "comms",
    accent: "#5ee0ff",
    scope: "comms",
    visual: "timeline",
    live: true,
    securityNote: "Encrypted threads, human approval gate",
  },
  {
    id: "personal",
    name: "Personal Home",
    tagline: "Tasks, notes & reminders",
    work: "Daily briefing, tasks, reminders & vault notes",
    category: "Personal & Productivity",
    panel: "personal",
    accent: "#7ee787",
    scope: "personal",
    visual: "stacks",
    live: true,
    securityNote: "Encrypted IndexedDB store",
  },
  {
    id: "calendar",
    name: "Calendar",
    tagline: "Schedule & agenda",
    work: "Manages daily meetings, deadlines & agenda",
    category: "Personal & Productivity",
    panel: "module-app",
    accent: "#9bb8ff",
    scope: "calendar",
    visual: "timeline",
    live: true,
    securityNote: "Encrypted at rest, burn on close",
  },
  {
    id: "projects",
    name: "Projects & Dev",
    tagline: "Codebase, repos & prompts",
    work: "Analyzes repositories, code symbols & builds",
    category: "Personal & Productivity",
    panel: "developer",
    accent: "#8ea2ff",
    scope: "projects",
    visual: "worlds",
    live: true,
    securityNote: "Sandboxed workspace analyzer",
  },
  {
    id: "memory",
    name: "Memory",
    tagline: "Knowledge & context vault",
    work: "Stores long-term facts & context for AI",
    category: "Personal & Productivity",
    panel: "memory",
    accent: "#b57bff",
    scope: "memory",
    visual: "cortex",
    live: true,
    securityNote: "Vault-encrypted knowledge graph",
  },
  {
    id: "agents",
    name: "Agents",
    tagline: "Autonomous task workers",
    work: "Runs multi-step agents under permission gates",
    category: "Assistant & Comms",
    panel: "agents",
    accent: "#4dd7ff",
    scope: "agents",
    visual: "worlds",
    live: true,
    securityNote: "Per-tool explicit operator approval",
  },
  {
    id: "stocks",
    name: "Stocks",
    tagline: "Portfolio & markets",
    work: "Tracks watchlist quotes, alerts & holdings",
    category: "Media & Feeds",
    panel: "module-app",
    accent: "#3fd1c7",
    scope: "stocks",
    visual: "candles",
    live: false,
    securityNote: "OAuth token never leaves the vault",
  },
  {
    id: "weather",
    name: "Weather",
    tagline: "Forecast & atmosphere",
    work: "Displays local conditions & hourly outlook",
    category: "Media & Feeds",
    panel: "module-app",
    accent: "#5ee0ff",
    scope: "weather",
    visual: "weather",
    live: false,
    securityNote: "Public data only",
  },
  {
    id: "music",
    name: "Music",
    tagline: "Audio & focus soundscapes",
    work: "Controls ambient spatial audio & tracks",
    category: "Media & Feeds",
    panel: "module-app",
    accent: "#8ab8ff",
    scope: "music",
    visual: "equalizer",
    live: true,
    securityNote: "Local WebAudio synthesizer",
  },
  {
    id: "news",
    name: "News",
    tagline: "Verified daily digest",
    work: "Summarizes headlines with untrusted-source tags",
    category: "Media & Feeds",
    panel: "module-app",
    accent: "#7fd4ff",
    scope: "news",
    visual: "stacks",
    live: false,
    securityNote: "Sources tagged before LLM",
  },
  {
    id: "instagram",
    name: "Instagram",
    tagline: "Creator reach & DMs",
    work: "Monitors reel reach, growth & message replies",
    category: "Media & Feeds",
    panel: "module-app",
    accent: "#7aa2ff",
    scope: "instagram",
    visual: "bars",
    live: false,
    securityNote: "OAuth/PKCE, encrypted token, burn on close",
  },
  {
    id: "sports",
    name: "Sports",
    tagline: "Scores & standings",
    work: "Follows live match scores & team schedules",
    category: "Media & Feeds",
    panel: "module-app",
    accent: "#4dd7ff",
    scope: "sports",
    visual: "scoreboard",
    live: false,
    securityNote: "Sanitized feeds, TLS pinned",
  },
  {
    id: "vision",
    name: "Vision & XR",
    tagline: "Hand tracking & 3D scene",
    work: "Camera privacy guard, gestures & XR deck",
    category: "System & Security",
    panel: "vision",
    accent: "#7ee7ff",
    scope: "vision",
    visual: "worlds",
    live: true,
    securityNote: "Explicit consent + live capture pill",
  },
  {
    id: "cyber",
    name: "Cyber Ops",
    tagline: "SOC, DFIR & defense",
    work: "Threat intel, incident response & audit posture",
    category: "System & Security",
    panel: "cyber",
    accent: "#ffb347",
    scope: "cyber",
    visual: "diagnostics",
    live: true,
    securityNote: "Authorized scope enforcement",
  },
  {
    id: "diagnostics",
    name: "System Diagnostics",
    tagline: "CPU, memory & process health",
    work: "Monitors CPU utilization, memory usage & background workers",
    category: "System & Security",
    panel: "diagnostics",
    accent: "#38e8b0",
    scope: "system",
    visual: "diagnostics",
    live: true,
    securityNote: "Sanitized local & runtime telemetry, no secrets",
  },
  {
    id: "system",
    name: "System & Apps",
    tagline: "App store, vault & telemetry",
    work: "Manages installed apps, permissions & device health",
    category: "System & Security",
    panel: "apps",
    accent: "#aee3ff",
    scope: "system",
    visual: "diagnostics",
    live: true,
    securityNote: "Aggregated client-side, signed apps",
  },
];

export const MODULE_INDEX = new Map(MODULES.map((m, i) => [m.id, i]));

export function moduleById(id: string): ModuleConfig | undefined {
  return MODULES.find((m) => m.id === id);
}
