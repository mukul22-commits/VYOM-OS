/* Multi-signal correlation — upgrades "Detection/correlation engine: PARTIAL".
   Rule correlation (correlate()) raises alerts per-rule; THIS module looks
   ACROSS signals: open/investigating alerts from ≥N distinct detection
   sources that share an IOC within a time window are clustered and escalated
   into one incident (deduplicated while the incident stays open).

   Statistical honesty: this is deterministic time-window IOC co-occurrence —
   not ML, not streaming. Labeled as such in the audit trail. */

import { audit } from "../security/audit-log";
import { listAlerts, type SocAlert } from "./index";
import { createIncident, listIncidents, addInvestigationNote, type Incident } from "./incidents";

export interface SignalCluster {
  ioc: string;
  alertIds: string[];
  sources: string[];
}

export function clusterByIoc(windowMs = 300_000, minDistinctSources = 2, now = Date.now()): SignalCluster[] {
  const eligible = listAlerts().filter(
    (a) => a.state !== "closed" && now - a.createdAt <= windowMs && a.relatedIocs.length > 0
  );
  const byIoc = new Map<string, SocAlert[]>();
  for (const a of eligible) {
    for (const ioc of a.relatedIocs) {
      byIoc.set(ioc, [...(byIoc.get(ioc) ?? []), a]);
    }
  }
  const clusters: SignalCluster[] = [];
  for (const [ioc, members] of byIoc) {
    const unique = [...new Map(members.map((m) => [m.id, m])).values()];
    const sources = [...new Set(unique.map((m) => m.source))];
    if (sources.length >= minDistinctSources) {
      clusters.push({ ioc, alertIds: unique.map((m) => m.id).sort(), sources: sources.sort() });
    }
  }
  return clusters.sort((a, b) => b.alertIds.length - a.alertIds.length);
}

/** Escalate every qualifying cluster into (one) incident. Idempotent per
 *  signature while the linked incident is not closed: re-running does not
 *  create duplicate incidents for the same cluster. */
export function escalateClusters(
  opts: { windowMs?: number; minDistinctSources?: number; actor?: string } = {}
): Incident[] {
  const now = Date.now();
  const clusters = clusterByIoc(opts.windowMs ?? 300_000, opts.minDistinctSources ?? 2, now);
  const actor = opts.actor ?? "signal-correlator";
  const created: Incident[] = [];

  for (const cluster of clusters) {
    const signature = `ioc:${cluster.ioc}·${cluster.alertIds.join(",")}`;
    const existing = listIncidents().find(
      (i) =>
        i.status !== "closed" &&
        i.alertIds.length > 0 &&
        cluster.alertIds.every((id) => i.alertIds.includes(id)) &&
        i.timeline.some((t) => t.detail.includes(signature))
    );
    if (existing) continue;

    const worst = cluster.alertIds
      .map((id) => listAlerts().find((a) => a.id === id))
      .filter((a): a is SocAlert => Boolean(a));
    const severity = worst.some((a) => a.severity === "critical")
      ? "critical"
      : worst.some((a) => a.severity === "high")
        ? "high"
        : "medium";

    const incident = createIncident({
      title: `Multi-signal cluster: ${cluster.ioc}`,
      alertIds: cluster.alertIds,
      severity,
      provenance: worst.some((a) => a.provenance === "live") ? "live" : "historical",
      actor,
    });
    // Signature marker on the timeline powers dedupe on re-runs.
    addInvestigationNote(incident.id, `${actor}: ${signature}`, actor);
    audit("soc", "signals:escalated", {
      ok: true,
      detail: `${cluster.ioc} sources=${cluster.sources.join("+")} → ${incident.id}`,
    });
    created.push(incident);
  }

  return created;
}
