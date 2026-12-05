"use client";

/* Threat Intelligence dashboard — IOC database, enrichment with confidence and
   source reliability, actor/campaign relationships, MITRE ATT&CK mapping,
   threat reports, and graph/heatmap views. Indicators are explicitly
   provenance-labeled. */

import { useEffect, useState } from "react";
import { useShellStore } from "@/stores/shell";
import * as ti from "@/core/threat-intelligence";
import { buildIocGraph, buildCampaignGraph, buildThreatHeatmap } from "@/core/visualization";
import { GraphView, HeatmapView } from "@/modules/visualization/graphs";
import type { Ioc } from "@/core/threat-intelligence";

function fmt(ts: number): string {
  return new Date(ts).toISOString().slice(0, 19).replace("T", " ");
}

export function ThreatIntelPanel() {
  const closePanel = useShellStore((s) => s.closePanel);
  const [iocs, setIocs] = useState<Ioc[]>([]);
  const [value, setValue] = useState("");
  const [source, setSource] = useState("manual");
  const [reliability, setReliability] = useState(0.6);
  const [confidence, setConfidence] = useState(0.5);
  const [campaignName, setCampaignName] = useState("");
  const [actorName, setActorName] = useState("");
  const [msg, setMsg] = useState("");

  const refresh = () => setIocs(ti.listIocs());

  useEffect(() => {
    refresh();
  }, []);

  const flash = (m: string) => {
    setMsg(m);
    window.setTimeout(() => setMsg(""), 4000);
  };

  const ingest = () => {
    if (!value.trim()) return;
    const ioc = ti.addIoc({ value: value.trim(), source, confidence, sourceReliability: reliability });
    setValue("");
    refresh();
    flash(`${ioc.value} [${ioc.type}] ingested (conf ${Math.round(ioc.confidence * 100)}%)`);
  };

  const enrichOne = (ioc: Ioc) => {
    const result = ti.enrich(ioc);
    flash(`${ioc.value}: ${result.reputationSignals.join("; ")} → score ${ti.scoreIoc(ioc)}`);
  };

  const addCampaign = () => {
    if (!campaignName.trim()) return;
    const campaign = ti.addCampaign({ name: campaignName.trim(), description: "campaign", actorIds: [] });
    setCampaignName("");
    refresh();
    flash(`campaign ${campaign.id} added`);
  };

  const addActor = () => {
    if (!actorName.trim()) return;
    const actor = ti.addActor({ name: actorName.trim(), description: "actor" });
    setActorName("");
    refresh();
    flash(`actor ${actor.id} added`);
  };

  const iocGraph = buildIocGraph(iocs, ti.listActors(), ti.listCampaigns());
  const campaignGraph = buildCampaignGraph(ti.listCampaigns(), ti.listActors(), iocs);
  const heatmap = buildThreatHeatmap(iocs);

  return (
    <div className="agents-section personal-panel">
      <div className="settings-group-label">Threat Intelligence</div>
      {msg && <div className="personal-line cyber-msg">{msg}</div>}

      <div className="personal-input-row">
        <input
          className="personal-input"
          placeholder="indicator value (ip / domain / url / hash / email)…"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && ingest()}
        />
        <input className="personal-input" placeholder="source (manual / vt / feed…)" value={source} onChange={(e) => setSource(e.target.value)} />
        <button className="action-btn tiny" onClick={ingest}>
          INGEST
        </button>
        <button
          className="action-btn tiny"
          onClick={() => {
            const report = ti.generateIntelReport();
            setMsg(report.slice(0, 1000));
          }}
        >
          REPORT
        </button>
        <button className="action-btn tiny" onClick={closePanel}>
          CLOSE
        </button>
      </div>

      <div className="personal-input-row">
        <span className="personal-line dim">
          reliability {(reliability * 100).toFixed(0)}% | confidence {(confidence * 100).toFixed(0)}%
        </span>
        <input type="range" min={0} max={100} value={reliability * 100} onChange={(e) => setReliability(Number(e.target.value) / 100)} />
        <input type="range" min={0} max={100} value={confidence * 100} onChange={(e) => setConfidence(Number(e.target.value) / 100)} />
        <input className="personal-input" placeholder="campaign name…" value={campaignName} onChange={(e) => setCampaignName(e.target.value)} />
        <button className="action-btn tiny" onClick={addCampaign}>
          CAMPAIGN
        </button>
        <input className="personal-input" placeholder="actor name…" value={actorName} onChange={(e) => setActorName(e.target.value)} />
        <button className="action-btn tiny" onClick={addActor}>
          ACTOR
        </button>
      </div>

      <div className="personal-card">
        <div className="personal-card-title">IOC graph</div>
        <GraphView data={iocGraph} />
      </div>

      <div className="personal-card">
        <div className="personal-card-title">Campaign graph</div>
        <GraphView data={campaignGraph} />
      </div>

      <div className="personal-card">
        <div className="personal-card-title">Threat heatmap (type × severity)</div>
        <HeatmapView cells={heatmap.cells} />
      </div>

      <div className="settings-group-label">IOC database ({iocs.length})</div>
      {iocs.length === 0 && <div className="personal-line dim">No indicators yet.</div>}
      {iocs.map((i) => (
        <div key={i.id} className="personal-card">
          <div className="personal-card-title">
            {i.value} <span className="personal-row-meta dim">{i.type} · score {ti.scoreIoc(i)}</span>
          </div>
          <div className="personal-line dim">
            conf {Math.round(i.confidence * 100)}% · rel {Math.round(i.sourceReliability * 100)}% · source {i.source} · first {fmt(i.firstSeen)}
          </div>
          <div className="personal-line dim">
            actors: {i.relatedActors.join(", ") || "none"} · campaigns: {i.relatedCampaigns.join(", ") || "none"} · mitre: {i.mitreTechniques.join(", ") || "none"}
          </div>
          <div className="personal-input-row">
            <button className="action-btn tiny" onClick={() => enrichOne(i)}>
              ENRICH
            </button>
            <button
              className="action-btn tiny"
              onClick={() => {
                ti.mapToMitre(i.id, ["T1566"]);
                refresh();
                flash(`mapped ${i.value} to T1566 (Phishing)`);
              }}
            >
              MAP MITRE
            </button>
          </div>
        </div>
      ))}

      <button className="action-btn tiny" onClick={closePanel}>
        CLOSE
      </button>
    </div>
  );
}