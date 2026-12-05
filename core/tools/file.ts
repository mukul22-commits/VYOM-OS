/* File tools — the File Agent's read-only window into the VYOM sandboxed
   file store. All filesystem access happens server-side behind path
   confinement (/api/agents/files); the browser only ever receives file
   contents through the authenticated, sandbox-checked API. */

import type { Tool, ToolResult } from "./types";

export const fileListTool: Tool = {
  id: "file.list",
  name: "List Files",
  description: "List files and directories in the VYOM sandboxed file store.",
  keywords: ["files", "list", "browse", "directory", "folder", "store"],
  risk: "safe",
  requiresScope: "files",
  execute: async (_input, ctx): Promise<ToolResult> => {
    try {
      const res = await fetch("/api/agents/files", { signal: ctx.signal });
      if (!res.ok) {
        return { ok: false, error: `file service unavailable (${res.status})` };
      }
      const data = (await res.json()) as { files?: { name: string; isDir: boolean }[] };
      ctx.audit("file.list", { ok: true });
      return { ok: true, data: { files: data.files ?? [] } };
    } catch (err) {
      if (ctx.signal.aborted) return { ok: false, error: "cancelled" };
      return { ok: false, error: String(err) };
    }
  },
};

export const fileReadTool: Tool = {
  id: "file.read",
  name: "Read File",
  description: "Read a text file (max 256 KB) from the VYOM sandboxed file store, by relative path.",
  keywords: ["read", "file", "open file", "view file", "contents", "show file"],
  risk: "low",
  requiresScope: "files",
  execute: async (input, ctx): Promise<ToolResult> => {
    const { path: rel } = (input ?? {}) as { path?: string };
    if (!rel || typeof rel !== "string") {
      return { ok: false, error: "input.path is required" };
    }
    try {
      const res = await fetch("/api/agents/files", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: rel.slice(0, 512) }),
        signal: ctx.signal,
      });
      const data = (await res.json()) as {
        error?: string;
        path?: string;
        content?: string;
        bytes?: number;
      };
      if (!res.ok) {
        return { ok: false, error: data.error ?? `file service (${res.status})` };
      }
      ctx.audit("file.read", { ok: true, detail: `${rel.slice(0, 80)} (${data.bytes} bytes)` });
      return { ok: true, data: { path: data.path, content: data.content, bytes: data.bytes } };
    } catch (err) {
      if (ctx.signal.aborted) return { ok: false, error: "cancelled" };
      return { ok: false, error: String(err) };
    }
  },
};

export function isSandboxedTool(tool: Tool): boolean {
  return tool.requiresScope === "files";
}