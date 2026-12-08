/* Shell UI state — single owner of active overlay panel and selected app card view. */

import { create } from "zustand";

export type ShellPanel =
  | "none"
  | "assistant"
  | "comms"
  | "launcher"
  | "workspaces"
  | "settings"
  | "dashboard"
  | "module-app"
  | "agents"
  | "personal"
  | "memory"
  | "cyber"
  | "soc"
  | "dfir"
  | "threat-intel"
  | "developer"
  | "apps"
  | "vision"
  | "distributed"
  | "xr"
  | "enterprise"
  | "autonomy"
  | "security"
  | "diagnostics"
  | "phone";

interface ShellState {
  panel: ShellPanel;
  activeAppModuleId: string | null;
  openPanel: (p: ShellPanel) => void;
  openModuleApp: (moduleId: string) => void;
  closePanel: () => void;
  togglePanel: (p: ShellPanel) => void;
}

export const useShellStore = create<ShellState>((set, get) => ({
  panel: "none",
  activeAppModuleId: null,
  openPanel: (panel) => set({ panel }),
  openModuleApp: (moduleId) => set({ panel: "module-app", activeAppModuleId: moduleId }),
  closePanel: () => set({ panel: "none" }),
  togglePanel: (panel) => set({ panel: get().panel === panel ? "none" : panel }),
}));