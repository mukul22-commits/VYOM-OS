/* Spatial window manager — spatial windows, virtual monitors, spatial
   workspaces, and spatial notifications. All state is in-module and audited;
   the desktop shell is unaffected unless something is explicitly opened here. */

import { audit } from "../security/audit-log";
import type { NotificationPriority, SpatialNotification, SpatialWindow, VirtualMonitor } from "./types";

export interface SpatialWorkspace {
  id: string;
  name: string;
  windowIds: string[];
  active: boolean;
  createdAt: number;
}

export type { SpatialNotification, SpatialWindow, VirtualMonitor, NotificationPriority };

const spatialWindows = new Map<string, SpatialWindow>();
const monitors = new Map<string, VirtualMonitor>();
const workspaces = new Map<string, SpatialWorkspace>();
const notifications = new Map<string, SpatialNotification>();

let seq = 0;
let defaultWorkspaceId: string | null = null;

function id(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${++seq}`;
}

function ensureDefaultWorkspace(): string {
  if (defaultWorkspaceId && workspaces.has(defaultWorkspaceId)) return defaultWorkspaceId;
  const ws: SpatialWorkspace = { id: id("ws"), name: "Primary", windowIds: [], active: true, createdAt: Date.now() };
  workspaces.set(ws.id, ws);
  defaultWorkspaceId = ws.id;
  return ws.id;
}

// ---- windows ------------------------------------------------------------------

export function openWindow(input: { title: string; kind?: SpatialWindow["kind"]; position?: [number, number, number]; size?: [number, number]; workspaceId?: string }, by: string): SpatialWindow {
  const workspaceId = input.workspaceId ?? ensureDefaultWorkspace();
  const win: SpatialWindow = {
    id: id("win"),
    title: input.title,
    kind: input.kind ?? "panel",
    position: input.position ?? [0, 1.6, -2],
    size: input.size ?? [1.2, 0.8],
    rotationY: 0,
    workspaceId,
    minimized: false,
    createdAt: Date.now(),
  };
  spatialWindows.set(win.id, win);
  workspaces.get(workspaceId)?.windowIds.push(win.id);
  audit("xr", "window:open", { ok: true, detail: `${win.title} in ${workspaceId} by ${by}` });
  return win;
}

export function moveWindow(windowId: string, position: [number, number, number], rotationY?: number): SpatialWindow | null {
  const win = spatialWindows.get(windowId);
  if (!win) return null;
  const updated: SpatialWindow = { ...win, position, rotationY: rotationY ?? win.rotationY };
  spatialWindows.set(windowId, updated);
  return updated;
}

export function setMinimized(windowId: string, minimized: boolean): SpatialWindow | null {
  const win = spatialWindows.get(windowId);
  if (!win) return null;
  const updated = { ...win, minimized };
  spatialWindows.set(windowId, updated);
  return updated;
}

export function closeWindow(windowId: string, by: string): boolean {
  const win = spatialWindows.get(windowId);
  if (!win) return false;
  spatialWindows.delete(windowId);
  const ws = workspaces.get(win.workspaceId);
  if (ws) ws.windowIds = ws.windowIds.filter((w) => w !== windowId);
  audit("xr", "window:close", { ok: true, detail: `${win.title} by ${by}` });
  return true;
}

export function listWindows(workspaceId?: string): SpatialWindow[] {
  const all = [...spatialWindows.values()];
  return workspaceId ? all.filter((w) => w.workspaceId === workspaceId) : all;
}

export function getWindow(windowId: string): SpatialWindow | undefined {
  return spatialWindows.get(windowId);
}

// ---- virtual monitors ----------------------------------------------------------

export function addMonitor(input: { label: string; resolution: [number, number]; sourcePanelId: string; position?: [number, number, number]; curvature?: number }, by: string): VirtualMonitor {
  const monitor: VirtualMonitor = {
    id: id("mon"),
    label: input.label,
    resolution: input.resolution,
    position: input.position ?? [-1.5, 1.8, -2.5],
    curvature: input.curvature ?? 0,
    sourcePanelId: input.sourcePanelId,
    createdAt: Date.now(),
  };
  monitors.set(monitor.id, monitor);
  audit("xr", "monitor:add", { ok: true, detail: `${monitor.label} ${input.resolution.join("x")} by ${by}` });
  return monitor;
}

export function removeMonitor(monitorId: string, by: string): boolean {
  const existed = monitors.delete(monitorId);
  if (existed) audit("xr", "monitor:remove", { ok: true, detail: `${monitorId} by ${by}` });
  return existed;
}

export function listMonitors(): VirtualMonitor[] {
  return [...monitors.values()].sort((a, b) => a.createdAt - b.createdAt);
}

// ---- workspaces -----------------------------------------------------------------

export function createWorkspace(name: string, by: string): SpatialWorkspace {
  const ws: SpatialWorkspace = { id: id("ws"), name, windowIds: [], active: false, createdAt: Date.now() };
  workspaces.set(ws.id, ws);
  audit("xr", "workspace:create", { ok: true, detail: `${name} by ${by}` });
  return ws;
}

export function activateWorkspace(workspaceId: string): SpatialWorkspace | null {
  const target = workspaces.get(workspaceId);
  if (!target) return null;
  for (const ws of workspaces.values()) ws.active = ws.id === workspaceId;
  return target;
}

export function closeWorkspace(workspaceId: string, by: string): boolean {
  const ws = workspaces.get(workspaceId);
  if (!ws || ws.id === defaultWorkspaceId) return false;
  for (const winId of ws.windowIds) spatialWindows.delete(winId);
  workspaces.delete(workspaceId);
  audit("xr", "workspace:close", { ok: true, detail: `${ws.name} by ${by}` });
  return true;
}

export function listWorkspaces(): SpatialWorkspace[] {
  return [...workspaces.values()].sort((a, b) => a.createdAt - b.createdAt);
}

// ---- spatial notifications -------------------------------------------------------

const MAX_NOTIFICATIONS = 20;
const PRIORITY_LIFETIME_MS: Record<NotificationPriority, number> = { low: 8_000, normal: 20_000, critical: 120_000 };

export function notify(input: { title: string; body: string; priority?: NotificationPriority }): SpatialNotification {
  const priority = input.priority ?? "normal";
  const now = Date.now();
  const note: SpatialNotification = {
    id: id("note"),
    title: input.title,
    body: input.body,
    priority,
    createdAt: now,
    expiresAt: now + PRIORITY_LIFETIME_MS[priority],
    acknowledged: false,
  };
  notifications.set(note.id, note);
  // evict oldest acknowledged/expired first, then oldest low-priority
  if (notifications.size > MAX_NOTIFICATIONS) {
    const candidates = [...notifications.values()]
      .filter((n) => n.acknowledged || n.expiresAt <= now)
      .sort((a, b) => a.createdAt - b.createdAt);
    const victim = candidates[0] ?? [...notifications.values()].sort((x, y) => x.createdAt - y.createdAt)[0];
    notifications.delete(victim.id);
  }
  audit("xr", "notify", { ok: true, detail: `${priority}: ${input.title}` });
  return note;
}

export function acknowledge(notificationId: string): boolean {
  const note = notifications.get(notificationId);
  if (!note) return false;
  notifications.set(notificationId, { ...note, acknowledged: true });
  return true;
}

/** Expire notifications whose lifetime has passed. Call from the render loop. */
export function tickNotifications(now = Date.now()): SpatialNotification[] {
  for (const [nid, note] of notifications) {
    if (!note.acknowledged && note.expiresAt <= now) notifications.delete(nid);
  }
  return activeNotifications();
}

export function activeNotifications(): SpatialNotification[] {
  return [...notifications.values()]
    .filter((n) => !n.acknowledged)
    .sort((a, b) => {
      const rank: Record<NotificationPriority, number> = { critical: 0, normal: 1, low: 2 };
      return rank[a.priority] - rank[b.priority] || b.createdAt - a.createdAt;
    });
}