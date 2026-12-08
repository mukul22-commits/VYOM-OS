/* Spatial settings core — persistence for user preferences & Home dashboard
   visibility checkboxes grouped by work category. Non-secret, stored in
   IndexedDB ("vyom-settings"). By default, Home shows only the 3D glass cards
   and important basics (Clock, SYS status, AI, Calls/Comms, Apps, Dashboard
   customizer, Settings, Mic). Everything else is organized into checkboxes. */

import { IdbStore } from "@/core/storage/idb";
import type { EnvironmentId, QualityPreference } from "@/stores/session";

const DB_NAME = "vyom-settings";
const STORE_NAME = "settings";
const KEY = "prefs";

export interface DashboardVisibility {
  // Essential basics
  showSystemChip: boolean;
  showLatencyChip: boolean;
  showBatteryChip: boolean;
  // Communication & Personal
  dockPersonal: boolean;
  dockMemory: boolean;
  chipCommsAlert: boolean;
  // Productivity, Apps & Spatial Workspaces
  dockWorkspaces: boolean;
  dockDeveloper: boolean;
  dockAppsManager: boolean;
  dockAgents: boolean;
  dockVision: boolean;
  dockXr: boolean;
  dockMesh: boolean;
  dockEnterprise: boolean;
  dockAutonomy: boolean;
  // System Telemetry & Logs
  telemetryFpsGpu: boolean;
  telemetryLog: boolean;
  telemetryGestureVoice: boolean;
  dockDiagnostics: boolean;
  // Security & Cyber Defense
  dockSecurity: boolean;
  dockCyber: boolean;
  dockSoc: boolean;
  dockDfir: boolean;
  dockIntel: boolean;
  telemetrySecurityChips: boolean;
}

export type DashboardFlag = keyof DashboardVisibility;

export const DEFAULT_DASHBOARD_VISIBILITY: DashboardVisibility = {
  showSystemChip: true,
  showLatencyChip: true,
  showBatteryChip: true,
  dockPersonal: false,
  dockMemory: false,
  chipCommsAlert: false,
  dockWorkspaces: false,
  dockDeveloper: false,
  dockAppsManager: false,
  dockAgents: false,
  dockVision: false,
  dockXr: false,
  dockMesh: false,
  dockEnterprise: false,
  dockAutonomy: false,
  telemetryFpsGpu: false,
  telemetryLog: false,
  telemetryGestureVoice: false,
  dockDiagnostics: false,
  dockSecurity: false,
  dockCyber: false,
  dockSoc: false,
  dockDfir: false,
  dockIntel: false,
  telemetrySecurityChips: false,
};

export interface DashboardCheckboxGroup {
  id: string;
  title: string;
  summary: string;
  items: { key: DashboardFlag; label: string; work: string }[];
}

export const DASHBOARD_GROUPS: DashboardCheckboxGroup[] = [
  {
    id: "personal-comms",
    title: "Personal & Communication",
    summary: "Daily tasks, notes, memory vault & live call/inbox alerts",
    items: [
      { key: "dockPersonal", label: "HOME · Personal OS", work: "Dock button for tasks, reminders, notes & daily briefing" },
      { key: "dockMemory", label: "MEM · Memory Vault", work: "Dock button for long-term encrypted facts & context" },
      { key: "chipCommsAlert", label: "Comms Alert Badge", work: "Shows unread & escalated call/message count on Home" },
    ],
  },
  {
    id: "productivity-spatial",
    title: "Apps, Agents & Spatial Workspaces",
    summary: "Developer tools, multi-agent workers, XR & spatial layouts",
    items: [
      { key: "dockWorkspaces", label: "SPACES · Workspaces", work: "Save & restore 3D spatial glass card arrangements" },
      { key: "dockDeveloper", label: "DEV · Developer OS", work: "Codebase indexer, repo search & verification tools" },
      { key: "dockAppsManager", label: "PKG · App Permissions", work: "Install signed apps and manage per-app security grants" },
      { key: "dockAgents", label: "AGENTS · Agent Workers", work: "Run autonomous multi-step agents & approve tool actions" },
      { key: "dockVision", label: "VISION · Camera & Privacy", work: "Hand tracking, visual inspection & capture controls" },
      { key: "dockXr", label: "XR · Spatial Deck", work: "Extended reality headset & 3D telemetry calibration" },
      { key: "dockMesh", label: "MESH · Distributed Sync", work: "Multi-device control plane & local loopback mesh" },
      { key: "dockEnterprise", label: "ORG · Enterprise", work: "Organization workspace roles & policy management" },
      { key: "dockAutonomy", label: "AUTO · Autonomy Engine", work: "Long-horizon goal scheduling under policy bounds" },
    ],
  },
  {
    id: "telemetry",
    title: "System Telemetry & Diagnostics",
    summary: "Frame rate, GPU renderer, rolling logs & AI/voice status chips",
    items: [
      { key: "showSystemChip", label: "SYS · System Ready Chip", work: "Compact top-left READY / LOCKED status indicator" },
      { key: "showLatencyChip", label: "NET · Backend Latency Chip", work: "Shows real-time backend connection speed & service RTT" },
      { key: "showBatteryChip", label: "BAT · Hardware Battery Chip", work: "Reads device Battery Status API & displays power health %" },
      { key: "dockDiagnostics", label: "DIAG · System Diagnostics", work: "Dock button for CPU, memory & background process health" },
      { key: "telemetryFpsGpu", label: "FPS, Tracking & GPU Chips", work: "Shows live FPS, hand tracker state & WebGL renderer" },
      { key: "telemetryLog", label: "Rolling System Audit Log", work: "Shows live bottom-left kernel & module activity stream" },
      { key: "telemetryGestureVoice", label: "Gesture, Voice & AI Status Chips", work: "Shows active gesture confidence, STT state & AI status" },
    ],
  },
  {
    id: "security-cyber",
    title: "Security Vault & Cyber Operations",
    summary: "Security posture, SOC, DFIR forensics & threat intelligence",
    items: [
      { key: "dockSecurity", label: "SEC · Security Center", work: "Dock button for vault lock, lockdown & audit chain" },
      { key: "dockCyber", label: "CYBER · Cyber Ops", work: "Authorized security testing & red/blue defense pipelines" },
      { key: "dockSoc", label: "SOC · Command Center", work: "Live alert triage & security event provenance monitor" },
      { key: "dockDfir", label: "DFIR · Forensics Lab", work: "Digital forensics & incident investigation cases" },
      { key: "dockIntel", label: "INTEL · Threat Intel", work: "IOC classification, adversary patterns & watchlists" },
      { key: "telemetrySecurityChips", label: "Vault, Integrity & Capture Badges", work: "Shows Vault lock, build integrity, passkey & camera status" },
    ],
  },
];

export interface VyomSettings {
  quality: QualityPreference;
  motionEnabled: boolean;
  notificationsEnabled: boolean;
  autosaveWorkspace: boolean;
  geolocationEnabled: boolean;
  environment: EnvironmentId;
  dashboard: DashboardVisibility;
}

export const DEFAULT_SETTINGS: VyomSettings = {
  quality: "auto",
  motionEnabled: true,
  notificationsEnabled: true,
  autosaveWorkspace: false,
  geolocationEnabled: false,
  environment: "minimal-studio",
  dashboard: { ...DEFAULT_DASHBOARD_VISIBILITY },
};

const store = new IdbStore(DB_NAME, 1, [STORE_NAME]);

export async function readSettings(): Promise<VyomSettings> {
  const saved = await store.get<Partial<VyomSettings>>(STORE_NAME, KEY);
  const osReducedMotion =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return {
    ...DEFAULT_SETTINGS,
    ...(saved ?? {}),
    motionEnabled:
      typeof saved?.motionEnabled === "boolean"
        ? saved.motionEnabled
        : !osReducedMotion,
    dashboard: {
      ...DEFAULT_DASHBOARD_VISIBILITY,
      ...(saved?.dashboard ?? {}),
    },
  };
}

export async function writeSettings(settings: VyomSettings): Promise<void> {
  await store.put(STORE_NAME, KEY, settings);
}