/* Workspace layout model — pure types shared by the layout core, the scene
   store, and the workspace store. No runtime imports from stores. */

import type { EnvironmentId } from "@/stores/session";

export interface WorkspaceLayout {
  rigTarget: number;
  selectedCard: number | null;
  expandedModule: string | null;
  focusedModule: string | null;
  environment: EnvironmentId;
}

export interface Workspace {
  id: string;
  name: string;
  layout: WorkspaceLayout;
  createdAt: number;
  updatedAt: number;
}

export const DEFAULT_ENVIRONMENT: EnvironmentId = "minimal-studio";
export const MAX_WORKSPACES = 12;