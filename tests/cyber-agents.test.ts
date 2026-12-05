/* Cyber agents — registration, operator authorization, scope verification,
   capability gating, approval workflow, audit identity, and safe lab
   workflows. Agents must never operate outside the pipeline. */

import { describe, expect, it, beforeAll } from "vitest";
import { vault } from "../core/security/vault";
import { auditSettled, readAuditLog } from "../core/security/audit-log";
import { cyberAgents } from "../core/cyber-agents";
import { cyberOS } from "../core/cyber";
import { getTool } from "../core/tools/registry";
import * as lab from "../core/cyber-lab";

const SECRET = "cyber agents test secret 55";

beforeAll(async () => {
  await vault.wipe();
  await vault.create(SECRET);
  cyberAgents.ensureRegistered();
});

const toolCtx = (agentId: string, extra: Record<string, unknown> = {}) => ({
  agentId,
  agentName: agentId,
  auditIdentity: `agent:${agentId}`,
  signal: new AbortController().signal,
  audit: () => undefined,
  ...extra,
});

describe("registration", () => {
  it("registers nine least-privilege cyber agents with full identity metadata", () => {
    const agents = cyberAgents.agents();
    expect(agents.length).toBe(9);
    for (const a of agents) {
      expect(a.auditIdentity).toMatch(/^agent:cyber-/);
      expect(a.allowedTools.length).toBeGreaterThan(0);
      expect(a.allowedTools).toContain("cyber.verify-scope");
      expect(a.permissions).toContain("cyber");
      expect(a.resourceLimits.maxSteps).toBeGreaterThan(0);
      expect(a.policy.execution).toMatch(/^(autonomous|suggest-only|manual)$/);
      const profile = cyberAgents.profileOf(a.id);
      expect(profile).toBeDefined();
      expect(profile?.role.length).toBeGreaterThan(0);
      expect(profile?.capabilities.length).toBeGreaterThan(0);
      expect(profile?.labIds).toBeDefined();
      expect(["agent.cyber-soc", "agent.cyber-ti", "agent.cyber-dfir", "agent.cyber-vm", "agent.cyber-detection", "agent.cyber-malware", "agent.cyber-cloud", "agent.cyber-assessment", "agent.cyber-report"]).toContain(a.id);
    }
  });

  it("registers cyber tools usable only through the pipeline", () => {
    for (const id of ["cyber.verify-scope", "cyber.soc-list-alerts", "cyber.dfir-register-evidence", "cyber.lab-flag-check"]) {
      expect(getTool(id)).toBeDefined();
    }
  });
});

describe("authorization", () => {
  it("denies a cyber tool call when the agent has no operator-issued grant", async () => {
    const scope = cyberOS.defineScope({
      id: "agents-scope-1",
      name: "agents scope 1",
      kind: "owned",
      description: "test",
      rulesOfEngagement: ["test only"],
      targets: [{ id: "agents-target-1", label: "webapp", kind: "owned" }],
    });
    const tool = getTool("cyber.soc-list-alerts")!;
    const result = await tool.execute(
      { targetId: scope.targets[0].id },
      toolCtx("agent.cyber-soc")
    );
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/no operator-issued grant/);
  });

  it("authorizes an agent for a declared scope and runs an op", async () => {
    const scope = cyberOS.defineScope({
      id: "agents-scope-2",
      name: "agents scope 2",
      kind: "owned",
      description: "test",
      rulesOfEngagement: ["test only"],
      targets: [{ id: "agents-target-2", label: "webapp", kind: "owned" }],
    });
    const grant = cyberAgents.authorizeAgent("agent.cyber-soc", scope.id);
    expect(cyberAgents.activeGrant("agent.cyber-soc")?.id).toBe(grant.id);

    const tool = getTool("cyber.soc-list-alerts")!;
    const result = await tool.execute(
      { targetId: scope.targets[0].id },
      toolCtx("agent.cyber-soc")
    );
    expect(result.ok).toBe(true);
  });

  it("denies a target outside the agent's declared scope", async () => {
    const scope = cyberOS.defineScope({
      id: "agents-scope-3",
      name: "agents scope 3",
      kind: "owned",
      description: "test",
      rulesOfEngagement: ["test only"],
      targets: [{ id: "agents-target-3", label: "webapp", kind: "owned" }],
    });
    cyberAgents.authorizeAgent("agent.cyber-ti", scope.id);
    const tool = getTool("cyber.ti-enrich")!;
    const result = await tool.execute(
      { targetId: "completely-unknown-target", value: "evil.example.com" },
      toolCtx("agent.cyber-ti")
    );
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/scope denied/);
  });

  it("denies when the grant's capability does not cover the tool's op", async () => {
    const scope = cyberOS.defineScope({
      id: "agents-scope-4",
      name: "agents scope 4",
      kind: "owned",
      description: "test",
      rulesOfEngagement: ["test only"],
      targets: [{ id: "agents-target-4", label: "webapp", kind: "owned" }],
    });
    cyberAgents.authorizeAgent("agent.cyber-soc", scope.id);
    const tool = getTool("cyber.dfir-create-case")!;
    const result = await tool.execute(
      { targetId: scope.targets[0].id, title: "t", investigator: "agent" },
      toolCtx("agent.cyber-soc")
    );
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/capability/);
  });

  it("revoking the authorization stops further operations", async () => {
    const scope = cyberOS.defineScope({
      id: "agents-scope-5",
      name: "agents scope 5",
      kind: "owned",
      description: "test",
      rulesOfEngagement: ["test only"],
      targets: [{ id: "agents-target-5", label: "webapp", kind: "owned" }],
    });
    cyberAgents.authorizeAgent("agent.cyber-vm", scope.id);
    expect(cyberAgents.revokeAgentAuthorization("agent.cyber-vm")).toBe(true);
    expect(cyberAgents.activeGrant("agent.cyber-vm")).toBeUndefined();
    const tool = getTool("cyber.assess-config")!;
    const result = await tool.execute(
      { targetId: scope.targets[0].id, baseline: {}, current: {}, target: "t" },
      toolCtx("agent.cyber-vm")
    );
    expect(result.ok).toBe(false);
  });
});

describe("approval workflow", () => {
  it("refuses confirmation-gated ops unless the step was operator-approved", async () => {
    const scope = cyberOS.defineScope({
      id: "agents-scope-6",
      name: "agents scope 6",
      kind: "owned",
      description: "test",
      rulesOfEngagement: ["test only"],
      targets: [{ id: "agents-target-6", label: "webapp", kind: "owned" }],
    });
    cyberAgents.authorizeAgent("agent.cyber-dfir", scope.id);
    const c = cyberOS.dfir.createCase({ title: "agent case", investigator: "agent.cyber-dfir" });
    const tool = getTool("cyber.dfir-register-evidence")!;

    const unapproved = await tool.execute(
      { targetId: scope.targets[0].id, caseId: c.id, name: "e", content: "artifact", actor: "agent.cyber-dfir" },
      toolCtx("agent.cyber-dfir")
    );
    expect(unapproved.ok).toBe(false);
    expect(unapproved.error).toMatch(/confirmation/);

    const approved = await tool.execute(
      { targetId: scope.targets[0].id, caseId: c.id, name: "e", content: "artifact", actor: "agent.cyber-dfir" },
      toolCtx("agent.cyber-dfir", { operatorApproved: true })
    );
    expect(approved.ok).toBe(true);
  });
});

describe("audit identity", () => {
  it("records every agent action under the agent's audit identity", async () => {
    const scope = cyberOS.defineScope({
      id: "agents-scope-7",
      name: "agents scope 7",
      kind: "owned",
      description: "test",
      rulesOfEngagement: ["test only"],
      targets: [{ id: "agents-target-7", label: "webapp", kind: "owned" }],
    });
    cyberAgents.authorizeAgent("agent.cyber-ti", scope.id);
    const tool = getTool("cyber.ti-enrich")!;
    await tool.execute(
      { targetId: scope.targets[0].id, value: "audited.example.com" },
      toolCtx("agent.cyber-ti")
    );
    await auditSettled();
    const entries = await readAuditLog();
    expect(entries.some((e) => e.action === "scope:verified" && e.detail?.includes("agent.cyber-ti"))).toBe(true);
  });
});

describe("safe lab workflow", () => {
  it("runs a confined lab session with flag validation end to end", async () => {
    const labDef = {
      id: "agents-lab-1",
      name: "Agent lab bench",
      description: "isolated bench",
      targetIds: ["agents-lab-target-1"],
      rulesOfEngagement: ["lab only"],
      flagFormat: /^VYOM\{[a-z0-9_-]{4,}\}$/i,
      flagDescription: "VYOM{...}",
    };
    lab.defineLab(labDef);

    const scope = cyberOS.defineScope({
      id: "agents-scope-8",
      name: "agents scope 8",
      kind: "lab",
      description: "lab scope",
      rulesOfEngagement: ["lab only"],
      targets: [{ id: "agents-lab-target-1", label: "bench box", kind: "lab" }],
    });

    const grant = cyberAgents.authorizeAgent("agent.cyber-assessment", scope.id, { labIds: ["agents-lab-1"] });
    expect(grant.capabilities).toContain("web.assess");

    const start = getTool("cyber.lab-session-start")!;
    const denied = await start.execute(
      { targetId: "agents-lab-target-1", labId: "agents-lab-1" },
      toolCtx("agent.cyber-assessment")
    );
    expect(denied.ok).toBe(false); // confirmation-gated op without operator approval
    expect(denied.error).toMatch(/confirmation/);

    const started = await start.execute(
      { targetId: "agents-lab-target-1", labId: "agents-lab-1" },
      toolCtx("agent.cyber-assessment", { operatorApproved: true })
    );
    expect(started.ok).toBe(true);
    expect((started.data as { sessionId: string }).sessionId).toBeDefined();

    const flag = getTool("cyber.lab-flag-check")!;
    const badFlag = await flag.execute(
      { targetId: "agents-lab-target-1", labId: "agents-lab-1", flag: "CTF{wrong}" },
      toolCtx("agent.cyber-assessment", { operatorApproved: true })
    );
    expect(badFlag.ok).toBe(false);
    const goodFlag = await flag.execute(
      { targetId: "agents-lab-target-1", labId: "agents-lab-1", flag: "VYOM{agent_ok}" },
      toolCtx("agent.cyber-assessment", { operatorApproved: true })
    );
    expect(goodFlag.ok).toBe(true);
  });
});