/* App tools — interact with the spatial carousel and module UI. */

import { MODULES, MODULE_INDEX } from "@/modules/registry";
import { useSceneStore } from "@/stores/scene";
import { useSessionStore } from "@/stores/session";
import type { Tool, ToolContext, ToolResult } from "./types";

export const appStatusTool: Tool = {
  id: "app.status",
  name: "App Status",
  description: "Read which module is focused, expanded, or selected in the carousel.",
  keywords: ["module", "focused", "selected", "expanded", "current", "carousel"],
  risk: "safe",
  requiresScope: "session",
  execute: (_input, _ctx): ToolResult => {
    const scene = useSceneStore.getState();
    const session = useSessionStore.getState();
    return {
      ok: true,
      data: {
        activeModule: session.activeModule,
        focusedModule: scene.focusedModule,
        expandedModule: scene.expandedModule,
        selectedCard: scene.selectedCard,
      },
    };
  },
};

export const appOpenTool: Tool = {
  id: "app.open",
  name: "Open Module",
  description:
    "Open a module by id (ai, comms, personal, calendar, projects, memory, agents, stocks, weather, music, news, instagram, sports, vision, cyber, system).",
  keywords: ["open", "launch", "show", "start", "go to", "module"],
  risk: "low",
  requiresScope: "session",
  execute: (input, ctx): ToolResult => {
    const { module } = (input ?? {}) as { module?: string };
    if (!module) return { ok: false, error: "input.module is required" };
    const index = MODULE_INDEX.get(module);
    if (index === undefined) {
      const known = MODULES.map((m) => m.id).join(", ");
      return { ok: false, error: `unknown module '${module}'; known: ${known}` };
    }
    useSceneStore.getState().openModule(index);
    ctx.audit(`app.open:${module}`, { ok: true });
    return { ok: true, data: { opened: module } };
  },
};