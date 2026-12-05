/* Permission matrix & capability registry — Sections 1.3, 2.10, 4.3.
   Every capability (module scope, command, gesture) must be registered here
   before it can act. The command engine validates every action against this
   matrix; the AI can only *request*, never execute. */

export type Scope =
  | "session"
  | "vault"
  | "camera"
  | "microphone"
  | "integrity"
  | "calendar"
  | "stocks"
  | "instagram"
  | "projects"
  | "sports"
  | "weather"
  | "news"
  | "music"
  | "system"
  | "ai"
  | "network"
  | "export"
  | "files"
  | "personal"
  | "comms"
  | "memory"
  | "cyber"
  | "agents"
  | "vision"
  | "apps";

export type CommandType =
  | "open"
  | "rotate"
  | "expand"
  | "collapse"
  | "query"
  | "search"
  | "explain"
  | "freeze"
  | "lock"
  | "unlock"
  | "wipe"
  | "gesture"
  | "settings"
  | "export"
  | "rephrase"
  | "launcher"
  | "workspace-save"
  | "workspace-load";

export type GestureName =
  | "swipe-left"
  | "swipe-right"
  | "pinch-hold"
  | "pinch-release"
  | "pull"
  | "push"
  | "freeze"
  | "fist"
  | "circle"
  | "two-hand-zoom"
  | "two-hand-throw"
  | "cluster"
  | "split"
  | "two-hand-tap";

export interface ModuleScope {
  module: string;
  scope: Scope;
  description: string;
  burnOnClose: boolean;
  connectors?: ("oauth" | "websocket" | "file")[];
}

export interface PermissionMatrix {
  moduleScopes: ModuleScope[];
  commands: Record<CommandType, { requiresUnlock: boolean; minSeverity?: string }>;
  gestures: Record<GestureName, { action: CommandType | null; whitelisted: boolean }>;
}

const MODULE_SCOPES: ModuleScope[] = [
  { module: "instagram", scope: "instagram", description: "read own social metrics", burnOnClose: true, connectors: ["oauth"] },
  { module: "stocks", scope: "stocks", description: "read own portfolio positions", burnOnClose: false, connectors: ["oauth"] },
  { module: "projects", scope: "projects", description: "read own project assets", burnOnClose: false, connectors: ["file"] },
  { module: "calendar", scope: "calendar", description: "read/write own schedule", burnOnClose: true, connectors: ["oauth"] },
  { module: "weather", scope: "weather", description: "read public weather data", burnOnClose: false, connectors: ["websocket"] },
  { module: "sports", scope: "sports", description: "read public sports data", burnOnClose: false, connectors: ["websocket"] },
  { module: "news", scope: "news", description: "read public news feeds", burnOnClose: false, connectors: ["websocket"] },
  { module: "music", scope: "music", description: "read local playback state", burnOnClose: false, connectors: ["file"] },
  { module: "system", scope: "system", description: "read device telemetry", burnOnClose: false, connectors: [] },
  { module: "ai", scope: "ai", description: "query knowledge engine", burnOnClose: false, connectors: [] },
  { module: "files", scope: "files", description: "read sandboxed local files", burnOnClose: false, connectors: ["file"] },
  { module: "personal", scope: "personal", description: "read/write own tasks, notes, reminders, projects", burnOnClose: false, connectors: ["file"] },
  { module: "comms", scope: "comms", description: "manage unified inbox, calls, contacts, and AI receptionist policies", burnOnClose: false, connectors: ["oauth"] },
  { module: "memory", scope: "memory", description: "read/write/delete approved long-term memory", burnOnClose: false, connectors: [] },
  { module: "cyber", scope: "cyber", description: "authorized security operations within declared scopes", burnOnClose: true, connectors: [] },
  { module: "agents", scope: "agents", description: "dispatch autonomous agents and manage approvals", burnOnClose: false, connectors: [] },
  { module: "vision", scope: "vision", description: "manage multimodal camera vision and spatial XR telemetry", burnOnClose: true, connectors: [] },
  { module: "apps", scope: "apps", description: "install, verify, grant permissions, and launch apps", burnOnClose: false, connectors: [] },
];

const COMMANDS: PermissionMatrix["commands"] = {
  open: { requiresUnlock: true },
  rotate: { requiresUnlock: true },
  expand: { requiresUnlock: true },
  collapse: { requiresUnlock: true },
  query: { requiresUnlock: true, minSeverity: "confirm" },
  search: { requiresUnlock: true },
  explain: { requiresUnlock: true },
  freeze: { requiresUnlock: true },
  lock: { requiresUnlock: false }, // privacy lock always allowed
  unlock: { requiresUnlock: false },
  wipe: { requiresUnlock: true, minSeverity: "reauthenticate" },
  gesture: { requiresUnlock: true },
  settings: { requiresUnlock: true, minSeverity: "confirm" },
  export: { requiresUnlock: true, minSeverity: "confirm" },
  rephrase: { requiresUnlock: true },
  launcher: { requiresUnlock: true },
  "workspace-save": { requiresUnlock: true, minSeverity: "confirm" },
  "workspace-load": { requiresUnlock: true, minSeverity: "confirm" },
};

const GESTURES: PermissionMatrix["gestures"] = {
  "swipe-left": { action: "rotate", whitelisted: true },
  "swipe-right": { action: "rotate", whitelisted: true },
  "pinch-hold": { action: "gesture", whitelisted: true },
  "pinch-release": { action: "gesture", whitelisted: true },
  pull: { action: "expand", whitelisted: true },
  push: { action: "collapse", whitelisted: true },
  freeze: { action: "freeze", whitelisted: true },
  fist: { action: "lock", whitelisted: true },
  circle: { action: "open", whitelisted: true },
  "two-hand-zoom": { action: "gesture", whitelisted: true },
  "two-hand-throw": { action: "gesture", whitelisted: true },
  cluster: { action: "gesture", whitelisted: true },
  split: { action: "gesture", whitelisted: true },
  "two-hand-tap": { action: "gesture", whitelisted: true },
};

export const permissionMatrix: PermissionMatrix = {
  moduleScopes: MODULE_SCOPES,
  commands: COMMANDS,
  gestures: GESTURES,
};

export type CommandSeverity = "casual" | "confirm" | "reauthenticate";

export function commandSeverity(type: CommandType): CommandSeverity {
  return (COMMANDS[type]?.minSeverity as CommandSeverity | undefined) ?? "casual";
}

export function isWhitelistedGesture(name: GestureName): boolean {
  return GESTURES[name]?.whitelisted ?? false;
}

export function gestureCommand(name: GestureName): CommandType | null {
  return GESTURES[name]?.action ?? null;
}

export function moduleScope(module: string): Scope | undefined {
  return MODULE_SCOPES.find((m) => m.module === module)?.scope;
}

/** AI may request only these commands without a second confirmation gesture. */
export const AI_REQUESTABLE: CommandType[] = [
  "open",
  "rotate",
  "expand",
  "collapse",
  "search",
  "explain",
  "query",
];
