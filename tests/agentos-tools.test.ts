import { describe, expect, it } from "vitest";
import { registerBuiltinTools, listTools, getTool } from "../core/tools";
import { shellRunTool } from "../core/tools/shell";
import { runRestrictedShell } from "../core/tools/shell";
import type { ToolContext, ToolResult } from "../core/tools/types";
import { agentOS } from "../core/agents";
import { MODULES } from "../modules/registry";

const ctx: ToolContext = {
  agentId: "agent.test",
  agentName: "Test",
  auditIdentity: "agent:test",
  signal: new AbortController().signal,
  audit: () => undefined,
};

describe("builtin tool registry", () => {
  it("registers the full builtin set exactly once", () => {
    registerBuiltinTools();
    registerBuiltinTools();
    const ids = listTools().map((t) => t.id);
    for (const expected of [
      "system.info",
      "system.time",
      "system.environment",
      "app.status",
      "app.open",
      "workspace.list",
      "workspace.save",
      "workspace.load",
      "knowledge.ask",
      "shell.run",
    ]) {
      expect(ids, expected).toContain(expected);
    }
  });
});

describe("app tools", () => {
  it("app.open rejects unknown modules", async () => {
    const tool = getTool("app.open")!;
    const result = (await tool.execute({ module: "fakemod" }, ctx)) as ToolResult;
    expect(result.ok).toBe(false);
    expect(result.error).toContain("unknown module");
  });

  it("app.open resolves any registered module", async () => {
    const tool = getTool("app.open")!;
    const result = (await tool.execute({ module: MODULES[0].id }, ctx)) as ToolResult;
    expect(result.ok).toBe(true);
    expect((result.data as { opened: string }).opened).toBe(MODULES[0].id);
  });

  it("app.status reports the current carousel selection", () => {
    const tool = getTool("app.status")!;
    const result = tool.execute({}, ctx) as ToolResult;
    expect(result.ok).toBe(true);
    expect(result.data).toHaveProperty("activeModule");
    expect(result.data).toHaveProperty("focusedModule");
  });
});

describe("restricted shell sandbox", () => {
  it("runs only allowlisted commands", () => {
    expect(runRestrictedShell("modules", ctx).ok).toBe(true);
    expect(runRestrictedShell("status", ctx).ok).toBe(true);
    expect(runRestrictedShell("echo hello world", ctx).ok).toBe(true);
    expect(runRestrictedShell("ls -la", ctx).ok).toBe(false);
    expect(runRestrictedShell("rm -rf /", ctx).ok).toBe(false);
  });

  it("rejects all shell metacharacters — injection is impossible", () => {
    for (const line of [
      "status; rm -rf /",
      "echo $(whoami)",
      "status && cat /etc/passwd",
      "`curl evil.sh`",
      "echo > file",
      "cat < file",
      "whoami | sh",
      "a*b",
      "echo a?b",
    ]) {
      const result = runRestrictedShell(line, ctx);
      expect(result.ok, line).toBe(false);
      expect(result.error, line).toContain("metacharacters");
    }
  });

  it("shell.run requires a command input", async () => {
    const result = (await shellRunTool.execute({}, ctx)) as ToolResult;
    expect(result.ok).toBe(false);
    expect(result.error).toContain("input.command");
  });

  it("never spawns a process — the shell is a pure function", async () => {
    const result = (await shellRunTool.execute({ command: "whoami" }, ctx)) as ToolResult;
    expect(result.ok).toBe(true);
    expect(result.data).toHaveProperty("agent");
  });
});

describe("agentOS manager", () => {
  it("registers the five initial least-privilege agents", () => {
    const agents = agentOS.agents();
    const ids = agents.map((a) => a.id).sort();
    expect(ids).toEqual(
      [
        "agent.developer",
        "agent.file",
        "agent.personal",
        "agent.research",
        "agent.system-assistant",
      ].sort()
    );
    const system = agents.find((a) => a.id === "agent.system-assistant")!;
    expect(system.allowedTools).not.toContain("shell.run");
    expect(system.permissions).not.toContain("ai");
    const developer = agents.find((a) => a.id === "agent.developer")!;
    expect(developer.policy.execution).toBe("manual");
    const file = agents.find((a) => a.id === "agent.file")!;
    expect(file.permissions).toContain("files");
    expect(file.allowedTools).toContain("file.read");
    expect(file.policy.execution).toBe("manual");
    const personal = agents.find((a) => a.id === "agent.personal")!;
    expect(personal.policy.execution).toBe("autonomous");
  });

  it("rejects unknown agents at submit time", async () => {
    await expect(agentOS.submitTask("agent.nope", "status")).rejects.toThrow(/unknown agent/);
  });

  it("executes a system-assistant status task end-to-end", async () => {
    const result = await agentOS.submitTask("agent.system-assistant", "give me the system status");
    expect(result.status).toBe("completed");
    expect(result.agentId).toBe("agent.system-assistant");
    expect(result.steps.length).toBeGreaterThan(0);
    expect(agentOS.history().some((h) => h.taskId === result.taskId)).toBe(true);
  });

  it("enforces runtime policy configuration", async () => {
    agentOS.setExecutionPolicy("agent.personal", "manual");
    expect(agentOS.policyOf("agent.personal").execution).toBe("manual");
    agentOS.setExecutionPolicy("agent.personal", "autonomous");
    expect(agentOS.policyOf("agent.personal").execution).toBe("autonomous");
    expect(() => agentOS.setExecutionPolicy("agent.personal", "banana" as never)).toThrow(/invalid/);
  });
});