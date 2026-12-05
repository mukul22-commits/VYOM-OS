/* Workspace store — thin zustand wrapper over the layout core. Exposes
   save/load/delete with async hydration, plus an autosave slot. */

import { create } from "zustand";
import {
  captureLayout,
  deleteWorkspace,
  listWorkspaces,
  loadWorkspace,
  saveWorkspace,
} from "@/core/layout/workspace";
import type { Workspace } from "@/core/layout/types";

interface WorkspaceState {
  workspaces: Workspace[];
  hydrated: boolean;
  lastSavedAt: number | null;
  refresh: () => Promise<void>;
  saveCurrent: (name: string) => Promise<Workspace | null>;
  load: (id: string) => Promise<boolean>;
  remove: (id: string) => Promise<void>;
}

export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
  workspaces: [],
  hydrated: false,
  lastSavedAt: null,

  refresh: async () => {
    const workspaces = await listWorkspaces();
    set({ workspaces, hydrated: true });
  },

  saveCurrent: async (name) => {
    const workspace = await saveWorkspace(name);
    await get().refresh();
    set({ lastSavedAt: Date.now() });
    return workspace;
  },

  load: async (id) => {
    const workspace = await loadWorkspace(id);
    if (workspace) {
      await get().refresh();
      return true;
    }
    return false;
  },

  remove: async (id) => {
    await deleteWorkspace(id);
    await get().refresh();
  },
}));

/** Autosave slot used when "autosave workspace" is enabled. */
export function captureAutosave() {
  return captureLayout();
}