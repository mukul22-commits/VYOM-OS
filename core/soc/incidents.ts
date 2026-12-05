/* Incident management — correlated alerts become incidents. Incidents carry a
   severity, priority, assigned analyst, investigation timeline, analyst notes,
   and a status workflow (open → investigating → contained → resolved).
   Everything is audited and explicitly provenance-labeled. */

import { audit } from "../security/audit-log";
import { hasExecutedContainment } from "../security/containment-ledger";
import { alertById, type SocAlert, type AlertState, type AlertPriority, type AnalystId, type AlertSeverity } from "./index";
import type { DataProvenance } from "../security/provenance";

export type IncidentStatus = "open" | "investigating" | "contained" | "resolved" | "closed";

export interface IncidentTimelineEntry {
  at: number;
  kind: "created" | "alert-linked" | "state" | "note" | "assignment";
  detail: string;
  actor: string;
}
export interface Incident {
  id: string;
  title: string;
  severity: AlertSeverity;
  priority: AlertPriority;
  status: IncidentStatus;
  alertIds: string[];
  assignee?: AnalystId;
  createdAt: number;
  updatedAt: number;
  timeline: IncidentTimelineEntry[];
  provenance: DataProvenance;
}

export const INCIDENT_TRANSITIONS: Record<IncidentStatus, IncidentStatus[]> = {
  open: ["investigating", "closed"],
  investigating: ["contained", "open", "closed"],
  contained: ["resolved", "investigating", "open"],
  resolved: ["closed", "open"],
  closed: ["open"],
};

export function canTransitionIncident(from: IncidentStatus, to: IncidentStatus): boolean {
  return INCIDENT_TRANSITIONS[from].includes(to);
}

const incidents = new Map<string, Incident>();

let seq = 0;

export function createIncident(input: {
  title: string;
  alertIds?: string[];
  severity?: AlertSeverity;
  priority?: AlertPriority;
  assignee?: AnalystId;
  provenance?: DataProvenance;
  actor?: string;
}): Incident {
  const now = Date.now();
  const alerts = (input.alertIds ?? []).filter((id) => alertById(id) !== undefined);
  const severity = input.severity ?? worstSeverity(alerts.map((id) => alertById(id)!));
  const incident: Incident = {
    id: `incident-${now.toString(36)}-${++seq}`,
    title: input.title,
    severity,
    priority: input.priority ?? (severity === "critical" ? "urgent" : severity === "high" ? "high" : "normal"),
    status: "open",
    alertIds: alerts,
    assignee: input.assignee,
    createdAt: now,
    updatedAt: now,
    timeline: [
      { at: now, kind: "created", detail: `incident created with ${alerts.length} alert(s)`, actor: input.actor ?? "operator" },
      ...alerts.map((id) => ({ at: now, kind: "alert-linked" as const, detail: `alert ${id} linked`, actor: input.actor ?? "operator" })),
    ],
    provenance: input.provenance ?? (alerts.length > 0 ? alertById(alerts[0])!.provenance : "unknown"),
  };
  incidents.set(incident.id, incident);
  audit("soc", "incident:create", { ok: true, detail: `${incident.id} ${incident.severity}` });
  return incident;
}

export function listIncidents(status?: IncidentStatus): Incident[] {
  const all = [...incidents.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  return status ? all.filter((i) => i.status === status) : all;
}

export function getIncident(id: string): Incident | undefined {
  return incidents.get(id);
}

/** Link an additional alert into an incident (deduplicated). */
export function linkAlertToIncident(incidentId: string, alertId: string, actor = "operator"): Incident | null {
  const incident = incidents.get(incidentId);
  if (!incident) return null;
  if (incident.alertIds.includes(alertId)) return incident;
  const updated: Incident = {
    ...incident,
    alertIds: [...incident.alertIds, alertId],
    updatedAt: Date.now(),
    timeline: [...incident.timeline, { at: Date.now(), kind: "alert-linked", detail: `alert ${alertId} linked`, actor }],
  };
  incidents.set(incidentId, updated);
  audit("soc", "incident:link-alert", { ok: true, detail: `${incidentId} ← ${alertId}` });
  return updated;
}

export function advanceIncidentStatus(incidentId: string, status: IncidentStatus, actor = "operator", note?: string): Incident | null {
  const incident = incidents.get(incidentId);
  if (!incident) return null;
  if (!canTransitionIncident(incident.status, status)) {
    audit("soc", "incident:state-denied", { ok: false, detail: `${incidentId} ${incident.status} → ${status}` });
    throw new Error(`cannot move incident from '${incident.status}' to '${status}'`);
  }
  const honesty =
    status === "contained" && !hasExecutedContainment(incidentId)
      ? " (no automated containment executed — manual transition)"
      : "";
  const updated: Incident = {
    ...incident,
    status,
    updatedAt: Date.now(),
    timeline: [
      ...incident.timeline,
      { at: Date.now(), kind: "state", detail: `status → ${status}${honesty}${note ? ` — ${note}` : ""}`, actor },
    ],
  };
  incidents.set(incidentId, updated);
  audit("soc", "incident:state", { ok: true, detail: `${incidentId} → ${status}` });
  return updated;
}

export function addInvestigationNote(incidentId: string, note: string, actor = "operator"): Incident | null {
  const incident = incidents.get(incidentId);
  if (!incident) return null;
  const updated: Incident = {
    ...incident,
    updatedAt: Date.now(),
    timeline: [...incident.timeline, { at: Date.now(), kind: "note", detail: note, actor }],
  };
  incidents.set(incidentId, updated);
  audit("soc", "incident:note", { ok: true, detail: incidentId });
  return updated;
}

export function assignIncident(incidentId: string, analyst: AnalystId, actor = "operator"): Incident | null {
  const incident = incidents.get(incidentId);
  if (!incident) return null;
  const updated: Incident = {
    ...incident,
    assignee: analyst,
    updatedAt: Date.now(),
    timeline: [...incident.timeline, { at: Date.now(), kind: "assignment", detail: `assigned to ${analyst}`, actor }],
  };
  incidents.set(incidentId, updated);
  audit("soc", "incident:assign", { ok: true, detail: `${incidentId} → ${analyst}` });
  return updated;
}

export function incidentTimeline(incidentId: string): IncidentTimelineEntry[] {
  return incidents.get(incidentId)?.timeline ?? [];
}

function worstSeverity(alerts: SocAlert[]): AlertSeverity {
  const order: Record<AlertSeverity, number> = { low: 0, medium: 1, high: 2, critical: 3 };
  return alerts.reduce<AlertSeverity>((worst, a) => (order[a.severity] > order[worst] ? a.severity : worst), "low");
}