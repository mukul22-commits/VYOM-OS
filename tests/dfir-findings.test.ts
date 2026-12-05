/* Phase 11 — DFIR extensions: findings, artifact relationships, evidence
   lookup, and the report with findings + relations. Hash integrity covered. */

import { describe, expect, it, beforeAll } from "vitest";
import { vault } from "../core/security/vault";
import * as dfir from "../core/dfir";

beforeAll(async () => {
  await vault.wipe();
  await vault.create("dfir extensions test secret 77");
});

describe("findings", () => {
  it("adds findings referencing only registered evidence", async () => {
    const c = dfir.createCase({ title: "Case A", investigator: "invest-1" });
    const { evidence } = await dfir.registerEvidence(
      { caseId: c.id, name: "log.bin", content: "artifact bytes" },
      "invest-1"
    );
    const finding = dfir.addFinding(c.id, { title: "Lateral movement", severity: "high", detail: "seen", evidenceIds: [evidence.id, "ghost-ev"] }, "invest-1");
    expect(finding?.evidenceIds).toEqual([evidence.id]);
    expect(dfir.listFindings(c.id)).toHaveLength(1);
  });

  it("records findings in the case and report", async () => {
    const c = dfir.createCase({ title: "Case B", investigator: "invest-2" });
    dfir.addFinding(c.id, { title: "Credential dump", severity: "critical", detail: "lsass accessed" }, "invest-2");
    const report = dfir.generateReport(c.id);
    expect(report).toContain("FINDINGS (1)");
    expect(report).toContain("[critical] Credential dump");
  });
});

describe("artifact relationships", () => {
  it("links two registered artifacts and lists them", async () => {
    const c = dfir.createCase({ title: "Case C", investigator: "invest-3" });
    const a = await dfir.registerEvidence({ caseId: c.id, name: "dropper.bin", content: "111" }, "invest-3");
    const b = await dfir.registerEvidence({ caseId: c.id, name: "beacon.dll", content: "222" }, "invest-3");
    const rel = dfir.linkArtifacts(c.id, a.evidence.id, b.evidence.id, "derived", "beacon from dropper");
    expect(rel?.sourceEvidenceId).toBe(a.evidence.id);
    expect(rel?.targetEvidenceId).toBe(b.evidence.id);
    expect(dfir.listRelations(c.id)).toHaveLength(1);
    expect(dfir.evidenceById(a.evidence.id)?.name).toBe("dropper.bin");
  });

  it("refuses links to unknown evidence", async () => {
    const c = dfir.createCase({ title: "Case D", investigator: "invest-4" });
    const a = await dfir.registerEvidence({ caseId: c.id, name: "only.bin", content: "3" }, "invest-4");
    expect(dfir.linkArtifacts(c.id, a.evidence.id, "missing", "linked")).toBeNull();
  });

  it("includes relations in the generated report", async () => {
    const c = dfir.createCase({ title: "Case E", investigator: "invest-5" });
    const a = await dfir.registerEvidence({ caseId: c.id, name: "x.bin", content: "x" }, "invest-5");
    const b = await dfir.registerEvidence({ caseId: c.id, name: "y.bin", content: "y" }, "invest-5");
    dfir.linkArtifacts(c.id, a.evidence.id, b.evidence.id, "linked");
    const report = dfir.generateReport(c.id);
    expect(report).toContain("ARTIFACT RELATIONS (1)");
    expect(report).toContain(`${a.evidence.id} linked ${b.evidence.id}`);
  });
});

describe("chain of custody & verification", () => {
  it("tracks every action in the chain of custody", async () => {
    const c = dfir.createCase({ title: "Case F", investigator: "invest-6" });
    await dfir.registerEvidence({ caseId: c.id, name: "z.bin", content: "z" }, "invest-6");
    dfir.addTimelineNote(c.id, "checked logs", "invest-6");
    const chain = dfir.chainOfCustody(c.id);
    expect(chain.map((r) => r.action)).toContain("case created");
    expect(chain.map((r) => r.action)).toContain("evidence registered: z.bin");
    expect(chain.map((r) => r.action)).toContain("timeline note: checked logs");
  });

  it("detects tampered artifacts via hash mismatch", async () => {
    const c = dfir.createCase({ title: "Case G", investigator: "invest-7" });
    const { evidence } = await dfir.registerEvidence({ caseId: c.id, name: "t.bin", content: "original" }, "invest-7");
    expect((await dfir.verifyEvidence(evidence.id, "original")).matches).toBe(true);
    expect((await dfir.verifyEvidence(evidence.id, "tampered")).matches).toBe(false);
  });
});