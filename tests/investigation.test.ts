/* Master §13-14 — investigation engine + confidence-based attribution.
   Proves: correlation needs ≥2 distinct signals; hypotheses cite evidence;
   single network-signal matches cap at WEAK (an IP hit is not identity);
   simulated-only evidence can never CONFIRM an actor; live multi-kind
   evidence with ≥3 matched refs can. */

import { describe, expect, it } from "vitest";
import {
  startInvestigation,
  addEvidence,
  correlateEvidence,
  attributeThreatActor,
  getInvestigation,
} from "../core/security/investigation";

describe("§13-14 investigation & attribution", () => {
  it("correlates shared references into ranked, evidence-cited hypotheses", () => {
    const id = startInvestigation("credential-stuffing pattern", "analyst-1");
    addEvidence(id, {
      kind: "soc-alert",
      summary: "auth failure burst",
      refs: ["203.0.113.9", "user-mukul"],
      provenance: "live",
    });
    addEvidence(id, {
      kind: "audit-event",
      summary: "failed vault unlock attempts",
      refs: ["203.0.113.9"],
      provenance: "live",
    });
    const hyps = correlateEvidence(id);
    expect(hyps.length).toBe(1);
    expect(hyps[0].basis).toBe("CORRELATED");
    expect(hyps[0].evidenceIds.length).toBe(2);
    expect(hyps[0].confidence).toBeGreaterThan(0.5);
  });

  it("a lone signal produces no hypothesis — no pattern, no claim", () => {
    const id = startInvestigation("single-signal", "analyst-1");
    addEvidence(id, { kind: "network-signal", summary: "one port probe", refs: ["198.51.100.7"], provenance: "live" });
    expect(correlateEvidence(id).length).toBe(0);
  });

  it("single IOC/IP match is at most WEAK — never 'the attacker'", () => {
    const id = startInvestigation("ip-hit", "analyst-1");
    addEvidence(id, {
      kind: "ioc-match",
      summary: "source IP appears in feed X",
      refs: ["203.0.113.77"],
      provenance: "live",
    });
    const [lead] = attributeThreatActor(id, [{ name: "actor-A", knownRefs: ["203.0.113.77"] }]);
    expect(lead.level).toBe("WEAK");
    expect(lead.rationale).toMatch(/not|no live|matched/i);
  });

  it("simulated-only multi-ref evidence caps below CONFIRMED", () => {
    const id = startInvestigation("simulated-campaign", "analyst-1");
    for (const [i, kind] of ["soc-alert", "dfir-finding", "ioc-match"].entries()) {
      addEvidence(id, {
        kind: kind as "soc-alert" | "dfir-finding" | "ioc-match",
        summary: `sim signal ${i}`,
        refs: ["infra-tag-1", `extra-${i}`],
        provenance: "simulated",
      });
    }
    const [top] = attributeThreatActor(id, [
      { name: "actor-SIM", knownRefs: ["infra-tag-1", "extra-0", "extra-1", "extra-2"] },
    ]);
    expect(top.level).toBe("STRONG");
    expect(top.level).not.toBe("CONFIRMED");
  });

  it("live evidence across kinds with ≥3 matched refs can CONFIRM a lead", () => {
    const id = startInvestigation("live-campaign", "analyst-1");
    addEvidence(id, { kind: "soc-alert", summary: "burst", refs: ["ip-A", "hash-B"], provenance: "live" });
    addEvidence(id, { kind: "dfir-finding", summary: "artifact hash match", refs: ["hash-B"], provenance: "live" });
    addEvidence(id, { kind: "ioc-match", summary: "C2 domain in feed", refs: ["c2-C"], provenance: "live" });
    const ranked = attributeThreatActor(id, [
      { name: "actor-LIVE", knownRefs: ["ip-A", "hash-B", "c2-C"] },
      { name: "actor-OTHER", knownRefs: ["unrelated"] },
    ]);
    expect(ranked[0].actor).toBe("actor-LIVE");
    expect(ranked[0].level).toBe("CONFIRMED");
    expect(ranked[0].matchedRefs.length).toBe(3);
    expect(ranked[1].level).toBe("NONE");
    const c = getInvestigation(id);
    expect(c?.status).toBe("attributed");
  });
});
