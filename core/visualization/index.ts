/* Visualization builders — deterministic graph/timeline/heatmap data for the
   SOC command center. These are pure data functions (nodes + edges) that SVG
   components render. Every structure is provenance-labeled so a graph can
   never be mistaken for live telemetry. */

import type { DataProvenance } from "../security/provenance";
import { provenanceLabel } from "../security/provenance";
import type { SocAlert } from "../soc";
import type { Incident, IncidentTimelineEntry } from "../soc/incidents";
import type { Ioc, ThreatActor, Campaign } from "../threat-intelligence";
import type { DfirCase, Evidence } from "../dfir";

export interface GraphNode {
  id: string;
  label: string;
  kind: string;
  severity?: string;
  provenance: DataProvenance;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  kind: string;
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
  provenance: DataProvenance;
}

export interface TimelineEvent {
  at: number;
  label: string;
  kind: "alert" | "incident" | "state" | "note" | "log" | "evidence" | "finding" | "timeline" | "custody" | "artifact";
  severity?: string;
  provenance: DataProvenance;
}

function nodeOf(kind: string, id: string, label: string, provenance: DataProvenance, severity?: string): GraphNode {
  return { id, label, kind, severity, provenance };
}

function pickProvenance(items: unknown[]): DataProvenance {
  const provenanceOf = (item: unknown): DataProvenance | undefined => (item as { provenance?: DataProvenance } | undefined)?.provenance;
  if (items.some((i) => provenanceOf(i) === "live")) return "live";
  if (items.some((i) => provenanceOf(i) === "simulated")) return "simulated";
  if (items.some((i) => provenanceOf(i) === "lab")) return "lab";
  if (items.some((i) => provenanceOf(i) === "historical")) return "historical";
  return "unknown";
}

// ---- attack timeline -----------------------------------------------------------

export function buildAttackTimeline(alerts: SocAlert[], incidents: Incident[], since = 0): TimelineEvent[] {
  const events: TimelineEvent[] = [
    ...alerts
      .filter((a) => a.createdAt >= since)
      .map((a) => ({
        at: a.createdAt,
        label: `${a.title} (${a.severity})`,
        kind: "alert" as const,
        severity: a.severity,
        provenance: a.provenance,
      })),
    ...incidents.flatMap((inc) =>
      inc.timeline.map((t) => ({
        at: t.at,
        label: `[${inc.title}] ${t.detail}`,
        kind: (t.kind === "created" || t.kind === "alert-linked" ? "incident" : t.kind) as TimelineEvent["kind"],
        severity: inc.severity,
        provenance: inc.provenance,
      }))
    ),
  ];
  return events.sort((a, b) => a.at - b.at);
}

// ---- entity relationship graph --------------------------------------------------

export function buildEntityGraph(alerts: SocAlert[], iocs: Ioc[], actors: ThreatActor[], campaigns: Campaign[]): GraphData {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const prov = pickProvenance([...alerts, ...iocs, ...actors, ...campaigns]);

  for (const a of alerts) nodes.push(nodeOf("alert", a.id, a.title, a.provenance, a.severity));
  for (const i of iocs) nodes.push(nodeOf("ioc", i.id, i.value, "unknown", `score-${i.score}`));
  for (const ac of actors) nodes.push(nodeOf("actor", ac.id, ac.name, "unknown"));
  for (const c of campaigns) nodes.push(nodeOf("campaign", c.id, c.name, "unknown"));

  for (const i of iocs) {
    for (const actorId of i.relatedActors) edges.push({ id: `${i.id}->${actorId}`, source: i.id, target: actorId, kind: "related-actor" });
    for (const cid of i.relatedCampaigns) edges.push({ id: `${i.id}->${cid}`, source: i.id, target: cid, kind: "campaign" });
  }
  for (const a of alerts) {
    for (const iocId of a.relatedIocs) edges.push({ id: `${a.id}->${iocId}`, source: a.id, target: iocId, kind: "indicator" });
  }

  return { nodes, edges, provenance: prov };
}

// ---- IOC graph ------------------------------------------------------------------

export function buildIocGraph(iocs: Ioc[], actors: ThreatActor[], campaigns: Campaign[]): GraphData {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  for (const i of iocs) nodes.push(nodeOf("ioc", i.id, i.value, "unknown", `conf-${Math.round(confidence(i) * 100)}`));
  for (const ac of actors) nodes.push(nodeOf("actor", ac.id, ac.name, "unknown"));
  for (const c of campaigns) nodes.push(nodeOf("campaign", c.id, c.name, "unknown"));
  for (const i of iocs) {
    for (const actorId of i.relatedActors) edges.push({ id: `${i.id}->${actorId}`, source: i.id, target: actorId, kind: "related-actor" });
    for (const cid of i.relatedCampaigns) edges.push({ id: `${i.id}->${cid}`, source: i.id, target: cid, kind: "campaign" });
  }
  return { nodes, edges, provenance: pickProvenance(iocs) };
}

function confidence(ioc: Ioc): number {
  return ioc.confidence;
}

// ---- incident graph --------------------------------------------------------------

export function buildIncidentGraph(incidents: Incident[], alerts: SocAlert[]): GraphData {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const byId = new Map(alerts.map((a) => [a.id, a]));
  for (const inc of incidents) nodes.push(nodeOf("incident", inc.id, inc.title, inc.provenance, inc.severity));
  for (const inc of incidents) {
    for (const alertId of inc.alertIds) {
      const alert = byId.get(alertId);
      if (!alert) continue;
      nodes.push(nodeOf("alert", alert.id, alert.title, alert.provenance, alert.severity));
      edges.push({ id: `${inc.id}->${alert.id}`, source: inc.id, target: alert.id, kind: "comprises" });
    }
  }
  return { nodes, edges, provenance: pickProvenance(incidents) };
}

// ---- campaign graph --------------------------------------------------------------

export function buildCampaignGraph(campaigns: Campaign[], actors: ThreatActor[], iocs: Ioc[]): GraphData {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const iocByCampaign = new Map<string, string[]>();
  for (const i of iocs) {
    for (const cid of i.relatedCampaigns) {
      const list = iocByCampaign.get(cid) ?? [];
      list.push(i.id);
      iocByCampaign.set(cid, list);
    }
  }
  for (const c of campaigns) nodes.push(nodeOf("campaign", c.id, c.name, "unknown"));
  for (const ac of actors) nodes.push(nodeOf("actor", ac.id, ac.name, "unknown"));
  for (const i of iocs) nodes.push(nodeOf("ioc", i.id, i.value, "unknown"));
  for (const c of campaigns) {
    for (const actorId of c.actorIds) edges.push({ id: `${c.id}->${actorId}`, source: c.id, target: actorId, kind: "actor" });
    for (const iocId of iocByCampaign.get(c.id) ?? []) edges.push({ id: `${c.id}->${iocId}`, source: c.id, target: iocId, kind: "indicator" });
  }
  return { nodes, edges, provenance: pickProvenance([...campaigns, ...actors, ...iocs]) };
}

// ---- threat heatmap --------------------------------------------------------------

export interface HeatmapCell {
  row: string;
  col: string;
  count: number;
}

export function buildThreatHeatmap(iocs: Ioc[]): { cells: HeatmapCell[]; provenance: DataProvenance } {
  const rows = ["ipv4", "domain", "url", "filehash", "email", "registry"];
  const cols = ["low", "medium", "high", "critical"];
  const counts = new Map<string, number>();
  for (const i of iocs) {
    const band = scoreBand(i.score);
    const key = `${i.type}:${band}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const cells: HeatmapCell[] = [];
  for (const row of rows) {
    for (const col of cols) {
      cells.push({ row, col, count: counts.get(`${row}:${col}`) ?? 0 });
    }
  }
  return { cells, provenance: pickProvenance(iocs) };
}

function scoreBand(score: number): "low" | "medium" | "high" | "critical" {
  if (score >= 90) return "critical";
  if (score >= 60) return "high";
  if (score >= 30) return "medium";
  return "low";
}

// ---- case timeline --------------------------------------------------------------

export interface CaseTimelineEntry {
  at: number;
  label: string;
  kind: "evidence" | "finding" | "timeline" | "custody" | "artifact" | "state";
  provenance: DataProvenance;
}

export function buildCaseTimeline(c: DfirCase, evidenceList: Evidence[]): CaseTimelineEntry[] {
  const entries: CaseTimelineEntry[] = [
    { at: c.createdAt, label: `case created (${c.status})`, kind: "state", provenance: "historical" },
    ...evidenceList.map((e) => ({
      at: e.registeredAt,
      label: `evidence registered: ${e.name} sha256=${e.sha256.slice(0, 16)}…`,
      kind: "evidence" as const,
      provenance: "historical" as const,
    })),
    ...c.findings.map((f) => ({ at: f.createdAt, label: `finding [${f.severity}]: ${f.title}`, kind: "finding" as const, provenance: "historical" as const })),
    ...c.timeline.map((t) => ({ at: t.at, label: t.note, kind: "timeline" as const, provenance: "historical" as const })),
    ...c.chain.map((cc) => ({ at: cc.at, label: `${cc.actor}: ${cc.action}`, kind: "custody" as const, provenance: "historical" as const })),
  ];
  return entries.sort((a, b) => a.at - b.at);
}

export { provenanceLabel };
export type { IncidentTimelineEntry };