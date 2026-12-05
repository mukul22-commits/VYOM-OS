/* Tool registry — builtins. Register once (idempotent) so hot module reloads
   and tests can re-enter safely. */

import { registerTool } from "./registry";
import { systemInfoTool, systemTimeTool, systemEnvironmentTool } from "./system";
import { appStatusTool, appOpenTool } from "./app";
import { workspaceListTool, workspaceSaveTool, workspaceLoadTool } from "./workspace";
import { knowledgeAskTool } from "./knowledge";
import { shellRunTool } from "./shell";
import { fileListTool, fileReadTool } from "./file";

let registered = false;

export function registerBuiltinTools(): void {
  if (registered) return;
  registered = true;
  for (const tool of [
    systemInfoTool,
    systemTimeTool,
    systemEnvironmentTool,
    appStatusTool,
    appOpenTool,
    workspaceListTool,
    workspaceSaveTool,
    workspaceLoadTool,
    knowledgeAskTool,
    shellRunTool,
    fileListTool,
    fileReadTool,
  ]) {
    registerTool(tool);
  }
}

export * from "./types";
export { getTool, listTools, _replaceTool, _resetTools } from "./registry";
export { runRestrictedShell } from "./shell";