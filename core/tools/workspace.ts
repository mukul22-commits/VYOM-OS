/* Workspace tools — list/save/load spatial layouts. Save and load change
   persistent + scene state → medium risk (approval-gated unless autonomous). */

import {
  captureLayout,
  listWorkspaces,
  loadWorkspace,
  saveWorkspace,
} from "@/core/layout/workspace";
import type { Tool, ToolContext, ToolResult } from "./types";

export const workspaceListTool: Tool = {
  id: "workspace.list",
  name: "List Workspaces",
  description: "List saved spatial workspaces (names and update times).",
  keywords: ["workspace", "list", "saved", "layout", "spaces"],
  risk: "safe",
  requiresScope: "session",
  execute: async (_input, ctx): Promise<ToolResult> => {
    try {
      const workspaces = await listWorkspaces();
      ctx.audit("workspace.list", { ok: true, detail: `${workspaces.length} entries` });
      return {
        ok: true,
        data: workspaces.map((w) => ({ id: w.id, name: w.name, updatedAt: new Date(w.updatedAt).toISOString() })),
      };
    } catch (err) {
      return { ok: false, error: String(err) };
    }
  },
};

export const workspaceSaveTool: Tool = {
  id: "workspace.save",
  name: "Save Workspace",
  description: "Save the current spatial layout (rig angle, selection, environment) under a name.",
  keywords: ["save", "workspace", "snapshot", "remember"],
  risk: "medium",
  requiresScope: "session",
  execute: async (input, ctx): Promise<ToolResult> => {
    const { name } = (input ?? {}) as { name?: string };
    if (!name || !name.trim()) return { ok: false, error: "input.name is required" };
    try {
      const ws = await saveWorkspace(name);
      ctx.audit(`workspace.save:${ws.name}`, { ok: true });
      return { ok: true, data: { id: ws.id, name: ws.name } };
    } catch (err) {
      return { ok: false, error: String(err) };
    }
  },
};

export const workspaceLoadTool: Tool = {
  id: "workspace.load",
  name: "Load Workspace",
  description: "Load a saved workspace by id, restoring its spatial layout.",
  keywords: ["load", "workspace", "restore", "switch", "open layout"],
  risk: "medium",
  requiresScope: "session",
  execute: async (input, ctx): Promise<ToolResult> => {
    const { id } = (input ?? {}) as { id?: string };
    if (!id) {
      return { ok: false, error: "input.id is required (use workspace.list first)" };
    }
    const ws = await loadWorkspace(id);
    if (!ws) return { ok: false, error: `workspace '${id}' not found` };
    ctx.audit(`workspace.load:${ws.name}`, { ok: true });
    return { ok: true, data: { id: ws.id, name: ws.name } };
  },
};

/** Snapshot helper for tools that report the current layout shape. */
export { captureLayout };