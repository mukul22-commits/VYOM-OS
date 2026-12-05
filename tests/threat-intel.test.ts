/* Phase 11 — threat intelligence extensions: confidence, source reliability,
   campaigns, MITRE ATT&CK mapping, and the enriched report. All deterministic. */

import { describe, expect, it, beforeAll } from "vitest";
import { vault } from "../core/security/vault";
import * as ti from "../core/threat-intelligence";

beforeAll(async () => {
  await vault.wipe();
  await vault.create("ti extensions test secret 77");
});

describe("confidence and source reliability", () => {
  it("derives source reliability from known sources and clamps to 0..1", () => {
    const vt = ti.addIoc({ value: "5.5.5.5", source: "virustotal" });
    expect(vt.sourceReliability).toBeGreaterThan(0.8);
    const manual = ti.addIoc({ value: "bad.example.com", source: "manual" });
    expect(manual.sourceReliability).toBe(0.6);
    const over = ti.addIoc({ value: "1.1.1.1", source: "x", sourceReliability: 1.5 });
    expect(over.sourceReliability).toBe(1);
    expect(over.confidence).toBe(0.5);
  });

  it("blends confidence from declared confidence, reliability and score", () => {
    const ioc = ti.addIoc({ value: "malware.exe", source: "vt", confidence: 0.9, sourceReliability: 0.9, score: 80 });
    const c = ti.confidenceOf(ioc);
    expect(c).toBeGreaterThan(0.8);
    expect(c).toBeLessThanOrEqual(1);
  });

  it("classifies IOC types and rejects junk as registry", () => {
    expect(ti.classifyIoc("8.8.8.8")).toBe("ipv4");
    expect(ti.classifyIoc("aabbccddeeff00112233445566778899")).toBe("filehash");
    expect(ti.classifyIoc("bob@example.com")).toBe("email");
    expect(ti.classifyIoc("https://evil.example/x")).toBe("url");
    expect(ti.classifyIoc("not-an-ioc")).toBe("registry");
  });
});

describe("campaigns and actors", () => {
  it("links IOCs to campaigns bidirectionally", () => {
    const ioc = ti.addIoc({ value: "camp-1.example.com", source: "manual" });
    const campaign = ti.addCampaign({ name: "Operation Alpha", description: "phishing wave" });
    ti.linkIocToCampaign(ioc.id, campaign.id);
    expect(ti.findIoc(ioc.value)?.relatedCampaigns).toContain(campaign.id);
    expect(ti.listCampaigns()[0].iocIds).toContain(ioc.id);
  });

  it("creates campaigns with actors and back-links actors", () => {
    const actor = ti.addActor({ name: "APT-77", description: "test actor" });
    const campaign = ti.addCampaign({ name: "Op Beta", description: "campaign", actorIds: [actor.id] });
    expect(campaign.actorIds).toContain(actor.id);
    expect(ti.listActors().find((a) => a.id === actor.id)?.campaigns).toContain(campaign.id);
  });
});

describe("MITRE ATT&CK mapping", () => {
  it("maps valid techniques and rejects unknown ids", () => {
    const ioc = ti.addIoc({ value: "phish.example.net", source: "feed" });
    expect(ti.mapToMitre(ioc.id, ["T1566", "T9999"])).toBe(true);
    const updated = ti.findIoc(ioc.value)!;
    expect(updated.mitreTechniques).toContain("T1566");
    expect(updated.mitreTechniques).not.toContain("T9999");
  });

  it("exposes a catalog with ten techniques", () => {
    expect(ti.listMitreTechniques()).toHaveLength(10);
    expect(ti.MITRE_ATTACK_CATALOG.find((t) => t.id === "T1078")?.tactic).toBe("Initial Access");
  });
});

describe("intelligence report", () => {
  it("includes MITRE and campaign sections", () => {
    const ioc = ti.addIoc({ value: "report-target.example.org", source: "manual" });
    ti.mapToMitre(ioc.id, ["T1071"]);
    const report = ti.generateIntelReport();
    expect(report).toContain("VYOM THREAT INTELLIGENCE REPORT");
    expect(report).toContain("MITRE ATT&CK MAPPINGS");
    expect(report).toContain("T1071");
    expect(report).toContain("CAMPAIGNS");
  });

  it("filters the report by min score and actor", () => {
    const ioc = ti.addIoc({ value: "filtered.example.com", source: "manual" });
    const actor = ti.addActor({ name: "Filter Actor", description: "x" });
    ti.linkActor(ioc.id, actor.id);
    const report = ti.generateIntelReport({ actorId: actor.id, minScore: 1000 });
    expect(report).toContain("Indicators: 0");
  });
});