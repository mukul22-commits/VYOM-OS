/* Phase 11 — visualization builders. Pure deterministic data functions that
   power the SOC command center SVG views. Every output is provenance-labeled. */

import { describe, expect, it, beforeAll } from "vitest";
import { vault } from "../core/security/vault";
import * as soc from "../core/soc";
import * as incidents from "../core/soc/incidents";
import * as ti from "../core/threat-intelligence";
import * as dfir from "../core/dfir";
import {
  buildAttackTimeline,
  buildEntityGraph,
  buildIocGraph,
  buildIncidentGraph,
  buildCampaignGraph,
  buildThreatHeatmap,
  buildCaseTimeline,
  provenanceLabel,
} from "../core/visualization";

beforeAll(async () => {
  await vault.wipe();
  await vault.create("visualization test secret 77");
});

describe("attack timeline", () => {
  it("builds a sorted, provenance-labeled timeline", () => {
    const a = soc.createAlert({ title: "Login spike", severity: "high", source: "rule", provenance: "simulated" });
    const inc = incidents.createIncident({ title: "I-1", alertIds: [a.id] });
    const events = buildAttackTimeline([a], [inc]);
    expect(events.length).toBeGreaterThan(0);
    for (let i = 1; i < events.length; i++) expect(events[i].at).toBeGreaterThanOrEqual(events[i - 1].at);
    expect(events.every((e) => e.provenance === "simulated")).toBe(true);
  });
});

describe("graphs", () => {
  it("builds an IOC graph with actor and campaign edges", () => {
    const ioc = ti.addIoc({ value: "graph.example.com", source: "manual" });
    const actor = ti.addActor({ name: "Graph Actor", description: "x" });
    const campaign = ti.addCampaign({ name: "Graph Camp", description: "x" });
    ti.linkActor(ioc.id, actor.id);
    ti.linkIocToCampaign(ioc.id, campaign.id);
    const g = buildIocGraph(ti.listIocs(), ti.listActors(), ti.listCampaigns());
    expect(g.nodes.some((n) => n.id === ioc.id)).toBe(true);
    expect(g.nodes.some((n) => n.id === actor.id)).toBe(true);
    expect(g.edges.some((e) => e.kind === "related-actor")).toBe(true);
    expect(g.edges.some((e) => e.kind === "campaign")).toBe(true);
    expect(g.provenance).toBe("unknown");
  });

  it("builds an incident graph composing alerts", () => {
    const a = soc.createAlert({ title: "A", severity: "medium", source: "s", provenance: "live" });
    const inc = incidents.createIncident({ title: "I", alertIds: [a.id] });
    const g = buildIncidentGraph([inc], [a]);
    expect(g.nodes.some((n) => n.kind === "incident")).toBe(true);
    expect(g.nodes.some((n) => n.kind === "alert")).toBe(true);
    expect(g.edges.some((e) => e.kind === "comprises")).toBe(true);
    expect(g.provenance).toBe("live");
  });

  it("builds a campaign graph and entity graph", () => {
    const ioc = ti.addIoc({ value: "camp-graph.example.com", source: "feed" });
    const campaign = ti.addCampaign({ name: "Op Graph", description: "x" });
    ti.linkIocToCampaign(ioc.id, campaign.id);
    const cg = buildCampaignGraph(ti.listCampaigns(), ti.listActors(), ti.listIocs());
    expect(cg.nodes.some((n) => n.kind === "campaign")).toBe(true);
    expect(cg.edges.some((e) => e.kind === "indicator")).toBe(true);

    const alert = soc.createAlert({ title: "E", severity: "low", source: "s" });
    const eg = buildEntityGraph([alert], ti.listIocs(), ti.listActors(), ti.listCampaigns());
    expect(eg.nodes.some((n) => n.kind === "alert")).toBe(true);
  });
});

describe("heatmap and case timeline", () => {
  it("counts IOC occurrences per type × severity band", () => {
    ti.addIoc({ value: "5.5.5.5", source: "feed", score: 95 });
    ti.addIoc({ value: "low@example.com", source: "manual", score: 10 });
    const { cells } = buildThreatHeatmap(ti.listIocs());
    const ipv4Critical = cells.find((c) => c.row === "ipv4" && c.col === "critical");
    const emailLow = cells.find((c) => c.row === "email" && c.col === "low");
    expect(ipv4Critical?.count).toBe(1);
    expect(emailLow?.count).toBe(1);
    expect(cells).toHaveLength(24);
  });

  it("builds a case timeline from evidence, findings, notes and custody", async () => {
    const c = dfir.createCase({ title: "Viz Case", investigator: "investor" });
    await dfir.registerEvidence({ caseId: c.id, name: "e.bin", content: "e" }, "investor");
    dfir.addFinding(c.id, { title: "F", severity: "medium", detail: "d" }, "investor");
    const fresh = dfir.getCase(c.id)!;
    const entries = buildCaseTimeline(fresh, dfir.listEvidence(c.id));
    expect(entries.map((e) => e.kind)).toContain("evidence");
    expect(entries.map((e) => e.kind)).toContain("finding");
    expect(entries.map((e) => e.kind)).toContain("custody");
    expect(entries.every((e) => e.provenance === "historical")).toBe(true);
  });
});

describe("provenance labels", () => {
  it("maps every provenance to a display label", () => {
    expect(provenanceLabel("live")).toBe("LIVE");
    expect(provenanceLabel("simulated")).toBe("SIMULATED");
    expect(provenanceLabel("lab")).toBe("LAB");
    expect(provenanceLabel("historical")).toBe("HISTORICAL");
    expect(provenanceLabel("unknown")).toBe("UNKNOWN");
  });
});