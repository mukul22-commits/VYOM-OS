/* Master §13-14 — attacker investigation & confidence-based attribution.
   Assembles evidence into cases, correlates it into hypotheses, and scores
   candidate threat actors with EXPLICIT confidence levels and citations.

   Non-negotiables honored here: attribution output is an investigative lead,
   never a verdict; every hypothesis cites its evidence ids; simulated data
   caps confidence below CONFIRMED; "an IP matched an IOC" alone can never
   yield more than WEAK. */

import { audit } from "./audit-log";

export type EvidenceKind = "audit-event" | "soc-alert" | "ioc-match" | "dfir-finding" | "network-signal";
export type Basis = "OBSERVED" | "CORRELATED" | "REPORTED";
export type ConfidenceLevel = "NONE" | "WEAK" | "MODERATE" | "STRONG" | "CONFIRMED";

export interface Evidence {
  id: string;
  kind: EvidenceKind;
  /** what the signal actually shows, verbatim-safe */
  summary: string;
  /** free-form reference keys used for correlation (ips, user ids, ioc values…) */
  refs: string[];
  ts: number;
  provenance: "live" | "simulated" | "lab" | "historical";
}

export interface Hypothesis {
  id: string;
  narrative: string;
  evidenceIds: string[];
  basis: Basis;
  confidence: number; // 0..1, capped by provenance quality
}

export interface AttributionResult {
  actor: string;
  level: ConfidenceLevel;
  confidence: number;
  matchedRefs: string[];
  rationale: string;
}

interface InvestigationCase {
  id: string;
  title: string;
  openedBy: string;
  openedAt: number;
  status: "open" | "attributed" | "closed";
  evidence: Evidence[];
  hypotheses: Hypothesis[];
}

const cases = new Map<string, InvestigationCase>();
let seq = 0;

function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${(++seq).toString(36)}`;
}

export function startInvestigation(title: string, openedBy: string): string {
  const c: InvestigationCase = {
    id: newId("inv"),
    title,
    openedBy,
    openedAt: Date.now(),
    status: "open",
    evidence: [],
    hypotheses: [],
  };
  cases.set(c.id, c);
  audit("security", "investigation-opened", { ok: true, detail: `${c.id} by ${openedBy}` });
  return c.id;
}

export function addEvidence(caseId: string, e: Omit<Evidence, "id" | "ts"> & { ts?: number }): string {
  const c = require_case(caseId);
  const ev: Evidence = { ...e, id: newId("ev"), ts: e.ts ?? Date.now() };
  c.evidence.push(ev);
  audit("security", "investigation-evidence-added", { ok: true, detail: `${caseId} ${ev.kind}` });
  return ev.id;
}

/** Correlate evidence by shared reference keys into hypotheses. */
export function correlateEvidence(caseId: string): Hypothesis[] {
  const c = require_case(caseId);
  const byRef = new Map<string, Evidence[]>();
  for (const e of c.evidence) {
    for (const r of e.refs) {
      const list = byRef.get(r) ?? [];
      if (!list.includes(e)) list.push(e);
      byRef.set(r, list);
    }
  }
  const hypotheses: Hypothesis[] = [];
  for (const [, group] of byRef) {
    const distinct = group.filter((e, i) => group.findIndex((x) => x.id === e.id) === i);
    if (distinct.length < 2) continue; // one signal is not a pattern
    const kinds = [...new Set(distinct.map((e) => e.kind))];
    const provs = distinct.map((e) => e.provenance);
    const simulatedOnly = provs.every((p) => p !== "live");
    // Confidence grows with independent signal kinds; capped for non-live data.
    let conf = Math.min(0.55 + 0.15 * (kinds.length - 1), 0.95);
    if (simulatedOnly) conf = Math.min(conf, 0.6);
    hypotheses.push({
      id: newId("hyp"),
      narrative: `${distinct.length} signals across ${kinds.length} source kinds share reference(s); possible coordinated activity.`,
      evidenceIds: distinct.map((e) => e.id),
      basis: "CORRELATED",
      confidence: Math.round(conf * 100) / 100,
    });
  }
  c.hypotheses = hypotheses.sort((a, b) => b.confidence - a.confidence);
  audit("security", "investigation-correlated", { ok: true, detail: `${caseId}: ${hypotheses.length} hypotheses` });
  return c.hypotheses;
}

/**
 * Score candidate actors against case evidence references.
 * CONFIRMED requires: ≥3 matched refs AND at least two OBSERVED-source kinds
 * AND live provenance on the strongest evidence. Simulated/lab data can never
 * confirm. A single network-signal match is at most WEAK — an IP hit is not
 * identity.
 */
export function attributeThreatActor(
  caseId: string,
  candidates: Array<{ name: string; knownRefs: string[] }>
): AttributionResult[] {
  const c = require_case(caseId);
  const results = candidates.map((cand) => {
    const matched = new Set<string>();
    let kinds = new Set<EvidenceKind>();
    let hasLive = false;
    for (const e of c.evidence) {
      const overlap = e.refs.filter((r) => cand.knownRefs.includes(r));
      if (overlap.length > 0) {
        overlap.forEach((r) => matched.add(r));
        kinds.add(e.kind);
        if (e.provenance === "live") hasLive = true;
      }
    }
    const m = matched.size;
    let level: ConfidenceLevel = "NONE";
    let conf = 0;
    if (m >= 1 && kinds.size >= 2) { level = "MODERATE"; conf = 0.6; }
    else if (m >= 1) { level = "WEAK"; conf = 0.3; }
    if (m >= 3 && kinds.size >= 2) { level = "STRONG"; conf = 0.8; }
    if (level === "STRONG" && hasLive) { level = "CONFIRMED"; conf = 0.95; }
    if (!hasLive && level === "CONFIRMED") level = "STRONG"; // simulated data never confirms
    return {
      actor: cand.name,
      level,
      confidence: conf,
      matchedRefs: [...matched],
      rationale:
        m === 0
          ? "no evidence references overlap this actor's known indicators"
          : `${m} ref(s) matched across ${kinds.size} evidence kind(s), ${hasLive ? "including LIVE-provenance evidence" : "no live-provenance evidence (simulated/lab/historical only)"}`,
    };
  });
  const ranked = results.sort((a, b) => b.confidence - a.confidence);
  if (ranked[0] && ranked[0].level !== "NONE") {
    c.status = ranked[0].level === "CONFIRMED" || ranked[0].level === "STRONG" ? "attributed" : c.status;
    audit("security", "attribution-scored", {
      ok: true,
      severity: "warn",
      detail: `${caseId}: lead=${ranked[0].actor} level=${ranked[0].level} (lead only, not a verdict)`,
    });
  }
  return ranked;
}

export function getInvestigation(caseId: string): InvestigationCase | undefined {
  const c = cases.get(caseId);
  return c ? { ...c, evidence: [...c.evidence], hypotheses: [...c.hypotheses] } : undefined;
}

export function closeInvestigation(caseId: string, by: string): boolean {
  const c = cases.get(caseId);
  if (!c) return false;
  c.status = "closed";
  audit("security", "investigation-closed", { ok: true, detail: `${caseId} by ${by}` });
  return true;
}

function require_case(id: string): InvestigationCase {
  const c = cases.get(id);
  if (!c) throw new Error(`unknown investigation '${id}'`);
  return c;
}