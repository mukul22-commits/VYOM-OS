/* Workspace manager core — persistence + capture/apply of spatial layouts.
   Pure logic on top of the scene/session stores; no React, no components.
   Persists to IndexedDB ("vyom-workspaces") so layouts survive reloads without
   touching the encrypted vault (layout data is non-secret). */

import { IdbStore } from "@/core/storage/idb";
import { useSceneStore } from "@/stores/scene";
import { useSessionStore } from "@/stores/session";
import { DEFAULT_ENVIRONMENT, MAX_WORKSPACES, type Workspace, type WorkspaceLayout } from "./types";

const DB_NAME = "vyom-workspaces";
const STORE_NAME = "workspaces";
const KEY = "list";

const store = new IdbStore(DB_NAME, 1, [STORE_NAME]);

export async function listWorkspaces(): Promise<Workspace[]> {
  const all = await store.get<Workspace[]>(STORE_NAME, KEY);
  return all ?? [];
}

export async function saveWorkspace(name: string): Promise<Workspace> {
  const clean = name.trim() || `Workspace ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
  const layout = captureLayout();
  const existing = await listWorkspaces();
  const id = existing.find((w) => w.name === clean)?.id ?? crypto.randomUUID();
  const now = Date.now();
  const workspace: Workspace = {
    id,
    name: clean,
    layout,
    createdAt: existing.find((w) => w.id === id)?.createdAt ?? now,
    updatedAt: now,
  };
  const next = [workspace, ...existing.filter((w) => w.id !== id)].slice(0, MAX_WORKSPACES);
  await store.put(STORE_NAME, KEY, next);
  return workspace;
}

export async function loadWorkspace(id: string): Promise<Workspace | null> {
  const all = await listWorkspaces();
  const workspace = all.find((w) => w.id === id) ?? null;
  if (workspace) applyLayout(workspace.layout);
  return workspace;
}

export async function deleteWorkspace(id: string): Promise<void> {
  const all = await listWorkspaces();
  await store.put(STORE_NAME, KEY, all.filter((w) => w.id !== id));
}

/** Snapshot the current spatial state into a layout record. */
export function captureLayout(): WorkspaceLayout {
  const scene = useSceneStore.getState();
  const session = useSessionStore.getState();
  return {
    rigTarget: scene.rigTarget,
    selectedCard: scene.selectedCard,
    expandedModule: scene.expandedModule,
    focusedModule: scene.focusedModule,
    environment: session.environment,
  };
}

/** Apply a saved layout to the live scene. */
export function applyLayout(layout: WorkspaceLayout): void {
  useSceneStore.getState().applyLayout(layout);
  useSessionStore.getState().setEnvironment(layout.environment ?? DEFAULT_ENVIRONMENT);
}

export function applyAutosave(layout: WorkspaceLayout): void {
  useSceneStore.getState().applyLayout(layout);
}