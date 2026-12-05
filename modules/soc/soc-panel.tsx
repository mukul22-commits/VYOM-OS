"use client";

/* SOC command center — event ingestion (explicitly labeled), alert queue with
   severity/priority/analyst assignment and workflow transitions, correlation,
   incident creation, investigation timelines, and the attack timeline view.
   There is no live telemetry feed: every event carries a provenance label. */

import { useEffect, useState } from "react";
import { useShellStore } from "@/stores/shell";
import * as soc from "@/core/soc";
import * as incidentApi from "@/core/soc/incidents";
import { buildAttackTimeline } from "@/core/visualization";
import { ProvenanceBadge, TimelineView } from "@/modules/visualization/graphs";
import type { SocAlert, AlertState, AlertPriority, AlertSeverity } from "@/core/soc";
import type { LogRecord } from "@/core/soc";
import type { Incident } from "@/core/soc/incidents";
import type { DataProvenance } from "@/core/security/provenance";

const PRIORITIES: AlertPriority[] = ["urgent", "high", "normal", "low"];
const STATES: AlertState[] = ["open", "investigating", "contained", "closed"];

function fmt(ts: number): string {
  return new Date(ts).toISOString().slice(0, 19).replace("T", " ");
}

export function SocPanel() {
  const closePanel = useShellStore((s) => s.closePanel);
  const [alerts, setAlerts] = useState<SocAlert[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [logText, setLogText] = useState("");
  const [ingestProvenance, setIngestProvenance] = useState<DataProvenance>("historical");
  const [selectedAlert, setSelectedAlert] = useState<string | null>(null);
  const [analyst, setAnalyst] = useState("");
  const [msg, setMsg] = useState("");

  const refresh = () => {
    setAlerts(soc.alertQueue());
    setIncidents(incidentApi.listIncidents());
  };

  useEffect(() => {
    refresh();
  }, []);

  const flash = (m: string) => {
    setMsg(m);
    window.setTimeout(() => setMsg(""), 4000);
  };

  const ingestEvents = () => {
    const records: LogRecord[] = logText
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((line) => {
        const parsed = soc.parseLogLine(line);
        if (parsed) return parsed;
        return {
          id: `log-${Math.random().toString(36).slice(2, 9)}`,
          source: "manual",
          ts: Date.now(),
          level: "info",
          message: line,
          fields: {},
        };
      });
    if (records.length === 0) return;
    soc.ingestLogs(records);
    flash(`ingested ${records.length} event(s) labeled ${ingestProvenance.toUpperCase()}`);
    refresh();
  };

  const correlate = () => {
    soc.registerDetectionRule(soc.failedLoginRule());
    const raised = soc.correlate();
    refresh();
    flash(`correlation raised ${raised.length} alert(s)`);
  };

  const createIncidentFromAlerts = (alertIds: string[]) => {
    if (alertIds.length === 0) return;
    const inc = incidentApi.createIncident({
      title: `Incident from ${alertIds.length} alert(s)`,
      alertIds,
    });
    refresh();
    flash(`incident ${inc.id} created`);
  };

  const attackTimeline = buildAttackTimeline(alerts, incidents);

  return (
    <div className="agents-section personal-panel">
      <div className="settings-group-label">SOC Command Center</div>
      {msg && <div className="personal-line cyber-msg">{msg}</div>}

      <div className="personal-input-row">
        <button className="action-btn tiny" onClick={correlate}>
          CORRELATE
        </button>
        <button className="action-btn tiny" onClick={() => createIncidentFromAlerts(alerts.filter((a) => a.state !== "closed").slice(0, 3).map((a) => a.id))}>
          INCIDENT (TOP 3)
        </button>
        <button className="action-btn tiny" onClick={closePanel}>
          CLOSE
        </button>
      </div>

      <div className="personal-card">
        <div className="personal-card-title">Event ingestion</div>
        <div className="personal-line dim">No live feed is attached — ingested events are labeled explicitly.</div>
        <textarea
          className="personal-input soc-log-input"
          placeholder="one event per line (2026-08-20T12:00:00Z warn auth authentication failed for bob)"
          value={logText}
          onChange={(e) => setLogText(e.target.value)}
        />
        <div className="personal-input-row">
          <select className="personal-input" value={ingestProvenance} onChange={(e) => setIngestProvenance(e.target.value as DataProvenance)}>
            {(["live", "simulated", "lab", "historical", "unknown"] as DataProvenance[]).map((p) => (
              <option key={p} value={p}>
                {p.toUpperCase()}
              </option>
            ))}
          </select>
          <button className="action-btn tiny" onClick={ingestEvents}>
            INGEST
          </button>
        </div>
      </div>

      <div className="personal-card">
        <div className="personal-card-title">Attack timeline</div>
        <TimelineView events={attackTimeline} />
      </div>

      <div className="settings-group-label">Alert queue ({alerts.length})</div>
      {alerts.length === 0 && <div className="personal-line dim">No alerts — correlate or ingest events first.</div>}
      {alerts.map((a) => (
        <div key={a.id} className="personal-card">
          <div className="personal-card-title">
            {a.title} <ProvenanceBadge p={a.provenance} />
          </div>
          <div className="personal-line dim">
            {a.severity} / {a.priority} · state {a.state} · score {a.riskScore} · {fmt(a.createdAt)}
            {a.assignee ? ` · → ${a.assignee}` : ""}
          </div>
          {a.notes.length > 0 && <div className="personal-line dim">notes: {a.notes[a.notes.length - 1]}</div>}
          <div className="personal-input-row">
            <select
              className="personal-input"
              value={a.state}
              onChange={(e) => {
                try {
                  soc.setAlertState(a.id, e.target.value as AlertState);
                  refresh();
                } catch {
                  flash(`transition not allowed from ${a.state}`);
                }
              }}
            >
              {STATES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <select
              className="personal-input"
              value={a.priority}
              onChange={(e) => {
                soc.setAlertPriority(a.id, e.target.value as AlertPriority);
                refresh();
              }}
            >
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <input
              className="personal-input"
              placeholder="assign analyst…"
              value={analyst}
              onChange={(e) => setAnalyst(e.target.value)}
            />
            <button
              className="action-btn tiny"
              disabled={!analyst.trim()}
              onClick={() => {
                soc.assignAlert(a.id, analyst.trim());
                setAnalyst("");
                refresh();
              }}
            >
              ASSIGN
            </button>
            <button className="action-btn tiny" onClick={() => setSelectedAlert(selectedAlert === a.id ? null : a.id)}>
              {selectedAlert === a.id ? "HIDE" : "DETAIL"}
            </button>
          </div>
          {selectedAlert === a.id && (
            <div className="personal-line dim">
              {a.relatedIocs.length > 0 ? `IOCs: ${a.relatedIocs.join(", ")}` : "no linked IOCs"} · all notes: {a.notes.join(" | ") || "none"}
            </div>
          )}
        </div>
      ))}

      <div className="settings-group-label">Incidents ({incidents.length})</div>
      {incidents.length === 0 && <div className="personal-line dim">No incidents yet.</div>}
      {incidents.map((inc) => (
        <div key={inc.id} className="personal-card">
          <div className="personal-card-title">
            {inc.title} <ProvenanceBadge p={inc.provenance} /> <span className="personal-row-meta dim">{inc.status}</span>
          </div>
          <div className="personal-line dim">
            {inc.severity} / {inc.priority} · {inc.alertIds.length} alert(s) · {inc.assignee ? `→ ${inc.assignee}` : "unassigned"} · {fmt(inc.createdAt)}
          </div>
          <div className="personal-input-row">
            <select
              className="personal-input"
              value={inc.status}
              onChange={(e) => {
                try {
                  incidentApi.advanceIncidentStatus(inc.id, e.target.value as Incident["status"]);
                  refresh();
                } catch {
                  flash(`transition not allowed from ${inc.status}`);
                }
              }}
            >
              {(["open", "investigating", "contained", "resolved", "closed"] as Incident["status"][]).map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <input className="personal-input" placeholder="note…" value={analyst} onChange={(e) => setAnalyst(e.target.value)} />
            <button
              className="action-btn tiny"
              disabled={!analyst.trim()}
              onClick={() => {
                incidentApi.addInvestigationNote(inc.id, analyst.trim());
                setAnalyst("");
                refresh();
              }}
            >
              NOTE
            </button>
          </div>
          <div className="personal-line dim">
            timeline: {incidentApi.incidentTimeline(inc.id).slice(-3).map((t) => `${t.kind}: ${t.detail}`).join(" · ")}
          </div>
        </div>
      ))}

      <button className="action-btn tiny" onClick={closePanel}>
        CLOSE
      </button>
    </div>
  );
}