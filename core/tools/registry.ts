/* Tool registry — every tool an agent may invoke is registered here and
   resolved by id. Unknown ids are rejected before any execution. */

import type { Tool } from "./types";

const tools = new Map<string, Tool>();

export function registerTool(tool: Tool): void {
  if (tools.has(tool.id)) {
    throw new Error(`tool already registered: ${tool.id}`);
  }
  tools.set(tool.id, tool);
}

export function getTool(id: string): Tool | undefined {
  return tools.get(id);
}

export function listTools(): Tool[] {
  return [...tools.values()];
}

/** Overwrite an existing tool (used by tests to inject fakes). */
export function _replaceTool(tool: Tool): void {
  tools.set(tool.id, tool);
}

export function _resetTools(): void {
  tools.clear();
}