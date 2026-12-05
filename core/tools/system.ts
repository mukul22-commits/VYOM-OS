/* System tools — read-only telemetry and status. Risk: safe. */

import { useSessionStore } from "@/stores/session";
import { MODULES } from "@/modules/registry";
import { permissionMatrix } from "@/core/security/permissions";
import type { Tool, ToolContext, ToolResult } from "./types";

export const systemInfoTool: Tool = {
  id: "system.info",
  name: "System Info",
  description: "Read VYOM system status: stage, fps, environment, quality, lock state, module count.",
  keywords: ["status", "info", "health", "system", "telemetry", "fps", "state"],
  risk: "safe",
  requiresScope: "system",
  execute: (_input, _ctx): ToolResult => {
    const s = useSessionStore.getState();
    return {
      ok: true,
      data: {
        stage: s.stage,
        fps: s.fps,
        gpu: s.gpuName,
        environment: s.environment,
        quality: s.effectiveQuality,
        frozen: s.frozen,
        privacyLocked: s.privacyLocked,
        vaultUnlocked: s.vaultUnlocked,
        activeModule: s.activeModule,
        modules: MODULES.length,
      },
    };
  },
};

export const systemTimeTool: Tool = {
  id: "system.time",
  name: "System Time",
  description: "Read the current local date and time.",
  keywords: ["time", "date", "clock", "when"],
  risk: "safe",
  requiresScope: "system",
  execute: (_input, _ctx): ToolResult => ({
    ok: true,
    data: { iso: new Date().toISOString(), local: new Date().toString() },
  }),
};

export const systemEnvironmentTool: Tool = {
  id: "system.environment",
  name: "Environment",
  description: "List the available spatial environment presets.",
  keywords: ["environment", "preset", "theme", "room"],
  risk: "safe",
  requiresScope: "system",
  execute: (_input, _ctx): ToolResult => ({
    ok: true,
    data: permissionMatrix.moduleScopes.length > 0 ? { environments: ["minimal-studio", "dark-lab", "glass-observatory", "industrial-command", "ocean-platform", "fog-chamber"] } : { environments: [] },
  }),
};