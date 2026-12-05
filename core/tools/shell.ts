/* Restricted shell — the sandbox boundary for agents.
   There is NO unrestricted shell execution, ever. `shell.run` accepts only a
   fixed allowlist of safe virtual commands (module list, status, clock, safe
   echo). Anything else — including any command containing shell metacharacters
   (`; | & $ \` ( ) > < * ?`) — is denied and audited. No host process is ever
   spawned; the "shell" is a pure function over OS state. */

import { useSessionStore } from "@/stores/session";
import { MODULES } from "@/modules/registry";
import type { Tool, ToolContext, ToolResult } from "./types";

const ALLOWED = new Set(["help", "modules", "status", "time", "whoami", "echo", "env"]);

/** Reject shell metacharacters — injection is impossible by construction. */
const META = /[;|&`$()<>*?\\]/;

function parseCommand(line: string): { cmd: string; args: string[] } | { error: string } {
  if (typeof line !== "string" || line.trim().length === 0) {
    return { error: "empty command" };
  }
  if (META.test(line)) {
    return { error: "shell metacharacters are not allowed" };
  }
  const parts = line.trim().split(/\s+/);
  return { cmd: parts[0].toLowerCase(), args: parts.slice(1) };
}

export function runRestrictedShell(line: string, ctx: ToolContext): ToolResult {
  const parsed = parseCommand(line);
  if ("error" in parsed) {
    ctx.audit("shell.denied", { ok: false, detail: parsed.error });
    return { ok: false, error: parsed.error };
  }
  const { cmd, args } = parsed;

  if (!ALLOWED.has(cmd)) {
    ctx.audit("shell.denied", { ok: false, detail: `command not in allowlist: ${cmd}` });
    return { ok: false, error: `command not allowed: '${cmd}'` };
  }

  switch (cmd) {
    case "help":
      return { ok: true, data: { commands: [...ALLOWED] } };
    case "modules": {
      return {
        ok: true,
        data: MODULES.map((m) => `${m.id} — ${m.name} (${m.tagline})`),
      };
    }
    case "status": {
      const s = useSessionStore.getState();
      return {
        ok: true,
        data: {
          stage: s.stage,
          fps: s.fps,
          environment: s.environment,
          frozen: s.frozen,
          privacyLocked: s.privacyLocked,
          activeModule: s.activeModule,
        },
      };
    }
    case "time":
      return { ok: true, data: { time: new Date().toISOString() } };
    case "whoami":
      return { ok: true, data: { agent: ctx.agentName, identity: ctx.auditIdentity } };
    case "echo": {
      const text = args.join(" ");
      if (META.test(text)) {
        ctx.audit("shell.denied", { ok: false, detail: "metacharacters in echo" });
        return { ok: false, error: "shell metacharacters are not allowed" };
      }
      return { ok: true, data: { echoed: text } };
    }
    case "env":
      return {
        ok: true,
        data: {
          environment: useSessionStore.getState().environment,
          quality: useSessionStore.getState().effectiveQuality,
        },
      };
    default:
      return { ok: false, error: `unreachable: ${cmd}` };
  }
}

export const shellRunTool: Tool = {
  id: "shell.run",
  name: "Restricted Shell",
  description:
    "Run a command in the restricted VYOM shell. Allowed: help, modules, status, time, whoami, env, echo. No other command is ever executed.",
  keywords: ["shell", "command", "terminal", "cli", "run", "execute", "list"],
  risk: "safe",
  requiresScope: "system",
  execute: (input, ctx): ToolResult => {
    const { command } = (input ?? {}) as { command?: string };
    if (!command) return { ok: false, error: "input.command is required" };
    const result = runRestrictedShell(command, ctx);
    if (result.ok) ctx.audit(`shell.run:${command.split(/\s+/)[0]}`, { ok: true });
    return result;
  },
};