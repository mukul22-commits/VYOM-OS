/* Cyber core — safety pipeline, authorization, scopes, capabilities,
   confirmation gate, SOC/DFIR/TI/lab domains, and verification. All fixtures
   are deterministic; nothing here attacks anything. */

import { describe, expect, it, beforeAll } from "vitest";
import { vault } from "../core/security/vault";
import { auditSettled, readAuditLog } from "../core/security/audit-log";
import { cyberOS } from "../core/cyber";
import * as soc from "../core/soc";
import * as dfir from "../core/dfir";
import * as ti from "../core/threat-intelligence";
import * as lab from "../core/cyber-lab";
import type { ScopeDefinition } from "../core/cyber/types";

beforeAll(async () => {
  await vault.wipe();
  await vault.create("cyber test secret 77");
  cyberOS.registerStandardOperations();
});

let seq = 0;

function makeScope(overrides: Partial<ScopeDefinition> = {}): ScopeDefinition {
  const id = `scope-${++seq}`;
  return cyberOS.defineScope({
    id,
    name: id,
    kind: "owned",
    description: "test scope",
    rulesOfEngagement: ["authorized test targets only"],
    targets: [{ id: `${id}-target`, label: "webapp", kind: "owned" }],
    ...overrides,
  });
}

function makeGrant(scopeId: string, capabilities: string[], operator = `operator-${++seq}`) {
  return cyberOS.issueGrant({ operator, scopeId, capabilities });
}

const run = (req: Parameters<typeof cyberOS.runOp>[0]) => cyberOS.runOp(req);

describe("safety pipeline", () => {
  it("denies when no grant is supplied", async () => {
    const result = await run({ op: "soc.list-alerts", targetId: "nope", operator: "x" });
    expect(result.ok).toBe(false);
    expect(result.stage).toBe("authorization");
  });

  it("denies unknown operations at the authorization stage", async () => {
    const scope = makeScope();
    const grant = makeGrant(scope.id, ["soc.read"]);
    const result = await run({ op: "nonsense.op", targetId: scope.targets[0].id, operator: grant.operator, grantId: grant.id });
    expect(result.ok).toBe(false);
    expect(result.stage).toBe("authorization");
  });

  it("denies targets outside the grant's scope", async () => {
    const scopeA = makeScope();
    const scopeB = makeScope();
    const grant = makeGrant(scopeA.id, ["soc.read"]);
    const result = await run({
      op: "soc.list-alerts",
      targetId: scopeB.targets[0].id,
      operator: grant.operator,
      grantId: grant.id,
    });
    expect(result.ok).toBe(false);
    expect(result.stage).toBe("scope");
  });

  it("denies operations whose capability the grant does not carry", async () => {
    const scope = makeScope();
    const grant = makeGrant(scope.id, ["soc.read"]);
    const result = await run({
      op: "assess.tls",
      targetId: scope.targets[0].id,
      operator: grant.operator,
      grantId: grant.id,
      input: { config: { protocol: "TLS1.2", ciphers: [] }, target: "t" },
    });
    expect(result.ok).toBe(false);
    expect(result.stage).toBe("permission");
  });

  it("requires explicit confirmation for high-impact ops", async () => {
    const scope = makeScope();
    const grant = makeGrant(scope.id, ["dfir.write"]);
    const c = dfir.createCase({ title: "case-confirm", investigator: grant.operator });
    const req = {
      op: "dfir.register-evidence",
      targetId: scope.targets[0].id,
      operator: grant.operator,
      grantId: grant.id,
      input: { caseId: c.id, name: "e", content: "artifact", actor: grant.operator },
    };
    const denied = await run(req);
    expect(denied.ok).toBe(false);
    expect(denied.stage).toBe("confirmation");
    const confirmed = await run({ ...req, confirmation: true });
    expect(confirmed.ok).toBe(true);
    expect(confirmed.stage).toBe("verification");
  });

  it("runs a successful operation through to verification", async () => {
    const scope = makeScope();
    const grant = makeGrant(scope.id, ["soc.read"]);
    const result = await run({
      op: "soc.list-alerts",
      targetId: scope.targets[0].id,
      operator: grant.operator,
      grantId: grant.id,
    });
    expect(result.ok).toBe(true);
    expect(result.stage).toBe("verification");
    expect(result.verified).toBe(true);
    expect(Array.isArray((result.output as { alerts: unknown[] }).alerts)).toBe(true);
  });

  it("flags handler failures at the verification stage", async () => {
    const scope = makeScope();
    const grant = makeGrant(scope.id, ["soc.write"]);
    const result = await run({
      op: "soc.set-alert-state",
      targetId: scope.targets[0].id,
      operator: grant.operator,
      grantId: grant.id,
      confirmation: true,
      input: { alertId: "missing-alert", state: "closed" },
    });
    expect(result.ok).toBe(false);
    expect(result.stage).toBe("verification");
    expect(result.verified).toBe(false);
  });

  it("audits denials", async () => {
    const scope = makeScope();
    const grant = makeGrant(scope.id, ["soc.read"]);
    await run({ op: "soc.list-alerts", targetId: "not-in-scope", operator: grant.operator, grantId: grant.id });
    await auditSettled();
    const entries = await readAuditLog();
    expect(entries.some((e) => e.source === "cyber" && e.action.startsWith("denied:") && !e.ok)).toBe(true);
  });
});

describe("SOC domain", () => {
  it("correlates failed logins into alerts and hunts the logs", async () => {
    const records = [
      { id: "l1", source: "auth", ts: Date.now(), level: "warn", message: "authentication failed for alice", fields: { count: 6 } as Record<string, number> },
      { id: "l2", source: "auth", ts: Date.now(), level: "info", message: "session opened for alice", fields: {} as Record<string, number> },
    ];
    soc.clearLogs();
    soc.ingestLogs(records);
    soc.registerDetectionRule(soc.failedLoginRule(5, 300_000));
    const raised = soc.correlate();
    expect(raised.length).toBeGreaterThan(0);
    expect(raised[0].severity).toBe("medium");
    expect(soc.listAlerts().length).toBeGreaterThan(0);

    const hunt = soc.hunt(/authentication failed/);
    expect(hunt.matches.length).toBe(1);

    const alert = soc.listAlerts()[0];
    const timeline = soc.buildTimeline(alert.id);
    expect(timeline.length).toBeGreaterThan(0);

    const updated = soc.setAlertState(alert.id, "closed", "verified by test");
    expect(updated?.state).toBe("closed");
    expect(updated?.notes.length).toBe(1);
  });
});

describe("DFIR domain", () => {
  it("registers evidence and detects tampering via sha256", async () => {
    const c = dfir.createCase({ title: "incident-42", investigator: "operator-test" });
    const { evidence, hashMatches } = await dfir.registerEvidence(
      { caseId: c.id, name: "malware.bin", content: "MZ original artifact" },
      "operator-test"
    );
    expect(hashMatches).toBe(true);
    expect(evidence.sha256).toHaveLength(64);

    const ok = await dfir.verifyEvidence(evidence.id, "MZ original artifact");
    expect(ok.matches).toBe(true);
    const tampered = await dfir.verifyEvidence(evidence.id, "MZ modified artifact");
    expect(tampered.matches).toBe(false);

    const report = dfir.generateReport(c.id);
    expect(report).toContain(evidence.sha256);
    expect(report).toContain("CHAIN OF CUSTODY");
    expect(dfir.chainOfCustody(c.id).length).toBeGreaterThan(0);
  });
});

describe("threat intelligence domain", () => {
  it("ingests, enriches, and scores indicators with provenance", async () => {
    const ioc = ti.addIoc({ value: "evil.example.com", source: "manual", tags: ["malware"] });
    expect(ioc.type).toBe("domain");

    const enriched = ti.enrich(ioc);
    expect(enriched.reputationSignals.length).toBeGreaterThan(0);
    expect(ti.scoreIoc(ioc)).toBeGreaterThanOrEqual(ioc.score);

    const actor = ti.addActor({ name: "actor-loki", description: "test", campaigns: ["op-1"] });
    expect(ti.linkActor(ioc.id, actor.id)).toBe(true);
    expect(ti.findIoc("evil.example.com")?.relatedActors).toContain(actor.id);

    const report = ti.generateIntelReport({ minScore: 0 });
    expect(report).toContain("evil.example.com");
  });

  it("classifies indicator types", () => {
    expect(ti.classifyIoc("203.0.113.5")).toBe("ipv4");
  });
});

describe("cyber lab domain", () => {
  const labDef = {
    id: "lab-1",
    name: "VYOM CTF bench",
    description: "isolated practice lab",
    targetIds: ["lab-1.box"],
    rulesOfEngagement: ["lab-only"],
    flagFormat: /^VYOM\{[a-z0-9_-]{4,}\}$/i,
    flagDescription: "VYOM{...}",
  };

  it("confines operations to the lab and validates CTF flags", () => {
    lab.defineLab(labDef);
    expect(lab.isLabTarget(labDef, "lab-1.box")).toBe(true);
    expect(lab.isLabTarget(labDef, "other-host")).toBe(false);

    expect(lab.checkFlag(labDef, "VYOM{flag_ok}").ok).toBe(true);
    expect(lab.checkFlag(labDef, "CTF{flag}").ok).toBe(false);
    expect(lab.checkFlag(labDef, "VYOM{}").ok).toBe(false);
  });

  it("manages lab sessions with an audit trail", () => {
    const session = lab.startSession(labDef.id, "operator-test");
    expect(lab.activeSessions().some((s) => s.id === session.id)).toBe(true);
    const ended = lab.endSession(session.id);
    expect(ended?.endedAt).not.toBeNull();
    expect(lab.activeSessions().some((s) => s.id === session.id)).toBe(false);
    expect(ended?.events.length).toBe(2);
  });
});

describe("remediation verification", () => {
  it("verifies that a fixed configuration actually resolves a finding", () => {
    const result = cyberOS.assessments.assessConfigBaseline(
      { "feature.enabled": "true" },
      {},
      "target-a"
    );
    expect(result.findings.some((f) => f.severity === "high")).toBe(true);

    const finding = result.findings[0];
    const current = { "feature.enabled": "true" };
    const checks: Record<string, (v: string | undefined) => boolean> = {
      "feature.enabled": (v) => v === "true",
    };
    const fixed = cyberOS.assessments.verifyRemediation(finding, current, checks);
    expect(fixed.fixed).toBe(true);
  });
});
