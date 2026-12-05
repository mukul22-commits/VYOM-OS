/* Phase 11 — SOC alert workflow & incident management. Validates priority,
   analyst assignment, queue ordering, state transition enforcement, incident
   creation with worst-severity rollup, timeline/notes, and provenance labeling. */

import { describe, expect, it, beforeAll, beforeEach } from "vitest";
import { vault } from "../core/security/vault";
import * as soc from "../core/soc";
import * as incidents from "../core/soc/incidents";

beforeAll(async () => {
  await vault.wipe();
  await vault.create("soc incidents test secret 77");
});

beforeEach(() => {
  soc.clearLogs();
});

describe("SOC alert workflow", () => {
  it("creates an alert with severity-derived priority and default provenance", () => {
    const a = soc.createAlert({ title: "Failing test", severity: "high", source: "rule.x" });
    expect(a.id).toMatch(/^alert-/);
    expect(a.state).toBe("open");
    expect(a.priority).toBe("high");
    expect(a.provenance).toBe("unknown");
    expect(a.riskScore).toBe(70);
  });

  it("accepts explicit priority and provenance on creation", () => {
    const a = soc.createAlert({ title: "Live feed alert", severity: "low", source: "feed", priority: "urgent", provenance: "live" });
    expect(a.priority).toBe("urgent");
    expect(a.provenance).toBe("live");
  });

  it("enforces the workflow transition table", () => {
    const a = soc.createAlert({ title: "State machine", severity: "medium", source: "rule.y" });
    expect(() => soc.setAlertState(a.id, "contained")).toThrow(/cannot move alert/);
    soc.setAlertState(a.id, "investigating");
    soc.setAlertState(a.id, "contained");
    const closed = soc.setAlertState(a.id, "closed");
    expect(closed?.state).toBe("closed");
    expect(() => soc.setAlertState(a.id, "contained")).toThrow();
    expect(soc.canTransition("closed", "open")).toBe(true);
  });

  it("assigns alerts to analysts with a note", () => {
    const a = soc.createAlert({ title: "Assign me", severity: "high", source: "rule.z" });
    soc.assignAlert(a.id, "jane");
    const updated = soc.alertById(a.id);
    expect(updated?.assignee).toBe("jane");
    expect(updated?.notes.some((n) => n.includes("assigned to jane"))).toBe(true);
  });

  it("queues by priority, then severity, then recency", () => {
    const low = soc.createAlert({ title: "low", severity: "low", source: "s" });
    const crit = soc.createAlert({ title: "crit", severity: "critical", source: "s", priority: "high" });
    const urgent = soc.createAlert({ title: "urgent", severity: "medium", source: "s", priority: "urgent" });
    const queue = soc.alertQueue();
    const index = (id: string) => queue.findIndex((a) => a.id === id);
    expect(index(urgent.id)).toBeLessThan(index(crit.id));
    expect(index(crit.id)).toBeLessThan(index(low.id));
  });
});

describe("incident management", () => {
  it("creates an incident rolling up worst severity from linked alerts", () => {
    const a1 = soc.createAlert({ title: "low-ish", severity: "low", source: "s", provenance: "historical" });
    const a2 = soc.createAlert({ title: "critical event", severity: "critical", source: "s", provenance: "historical" });
    const inc = incidents.createIncident({ title: "Multi-alert", alertIds: [a1.id, a2.id] });
    expect(inc.severity).toBe("critical");
    expect(inc.alertIds).toEqual([a1.id, a2.id]);
    expect(inc.provenance).toBe("historical");
    expect(inc.status).toBe("open");
    expect(incidentTimelineKinds(inc.id)).toContain("created");
  });

  it("ignores unknown alert ids and defaults provenance to unknown", () => {
    const inc = incidents.createIncident({ title: "Empty", alertIds: ["nope"] });
    expect(inc.alertIds).toEqual([]);
    expect(inc.provenance).toBe("unknown");
  });

  it("enforces incident status transitions", () => {
    const inc = incidents.createIncident({ title: "flow" });
    expect(() => incidents.advanceIncidentStatus(inc.id, "contained")).toThrow();
    incidents.advanceIncidentStatus(inc.id, "investigating");
    incidents.advanceIncidentStatus(inc.id, "contained");
    incidents.advanceIncidentStatus(inc.id, "resolved");
    const closed = incidents.advanceIncidentStatus(inc.id, "closed");
    expect(closed?.status).toBe("closed");
    expect(() => incidents.advanceIncidentStatus(inc.id, "contained")).toThrow();
  });

  it("links alerts and records notes + assignment on the timeline", () => {
    const a = soc.createAlert({ title: "extra", severity: "high", source: "s" });
    const inc = incidents.createIncident({ title: "grow" });
    incidents.linkAlertToIncident(inc.id, a.id, "operator-1");
    incidents.addInvestigationNote(inc.id, "reviewing logs", "operator-1");
    incidents.assignIncident(inc.id, "jane", "operator-1");
    const timeline = incidents.incidentTimeline(inc.id);
    expect(timeline.map((t) => t.kind)).toContain("alert-linked");
    expect(timeline.map((t) => t.kind)).toContain("note");
    expect(timeline.map((t) => t.kind)).toContain("assignment");
    expect(incidents.getIncident(inc.id)?.assignee).toBe("jane");
    expect(incidents.getIncident(inc.id)?.alertIds).toContain(a.id);
  });

  it("deduplicates linked alerts and rejects invalid transitions with audit", () => {
    const a = soc.createAlert({ title: "dup", severity: "medium", source: "s" });
    const inc = incidents.createIncident({ title: "dedupe", alertIds: [a.id] });
    incidents.linkAlertToIncident(inc.id, a.id);
    expect(incidents.getIncident(inc.id)?.alertIds).toHaveLength(1);
    expect(() => incidents.advanceIncidentStatus(inc.id, "resolved")).toThrow();
  });
});

function incidentTimelineKinds(id: string): string[] {
  return incidents.incidentTimeline(id).map((t) => t.kind);
}