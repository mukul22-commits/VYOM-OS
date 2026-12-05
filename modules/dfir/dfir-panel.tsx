"use client";

/* DFIR case workspace — case management, evidence registry (SHA-256 verified),
   chain of custody, forensic timeline, artifact relationships, findings,
   investigator notes, and report generation. All evidence is explicitly
   provenance-labeled (HISTORICAL for registered evidence). */

import { useEffect, useState } from "react";
import { useShellStore } from "@/stores/shell";
import * as dfir from "@/core/dfir";
import { buildCaseTimeline } from "@/core/visualization";
import { ProvenanceBadge, GraphView, TimelineView } from "@/modules/visualization/graphs";
import type { GraphData } from "@/core/visualization";
import type { DfirCase, Evidence } from "@/core/dfir";

function fmt(ts: number): string {
  return new Date(ts).toISOString().slice(0, 19).replace("T", " ");
}

export function DfirPanel() {
  const closePanel = useShellStore((s) => s.closePanel);
  const [cases, setCases] = useState<DfirCase[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [evName, setEvName] = useState("");
  const [evContent, setEvContent] = useState("");
  const [findingTitle, setFindingTitle] = useState("");
  const [findingDetail, setFindingDetail] = useState("");
  const [note, setNote] = useState("");
  const [relationFrom, setRelationFrom] = useState("");
  const [relationTo, setRelationTo] = useState("");
  const [msg, setMsg] = useState("");

  const refresh = () => setCases(dfir.listCases());

  useEffect(() => {
    refresh();
  }, []);

  const selected = selectedId ? cases.find((c) => c.id === selectedId) ?? null : null;
  const evidence = selected ? dfir.listEvidence(selected.id) : [];
  const graph: GraphData | null = selected
    ? {
        nodes: [
          { id: selected.id, label: selected.title, kind: "case", provenance: "historical" as const },
          ...evidence.map((e) => ({ id: e.id, label: e.name, kind: "evidence", provenance: "historical" as const })),
          ...selected.findings.map((f) => ({ id: f.id, label: f.title, kind: "finding", provenance: "historical" as const })),
        ],
        edges: [
          ...evidence.map((e) => ({ id: `${selected.id}->${e.id}`, source: selected.id, target: e.id, kind: "owns" })),
          ...selected.findings.flatMap((f) => f.evidenceIds.map((eid) => ({ id: `${f.id}->${eid}`, source: f.id, target: eid, kind: "references" }))),
          ...selected.relations.map((r) => ({ id: r.id, source: r.sourceEvidenceId, target: r.targetEvidenceId, kind: r.kind })),
        ],
        provenance: "historical" as const,
      }
    : null;

  const flash = (m: string) => {
    setMsg(m);
    window.setTimeout(() => setMsg(""), 4000);
  };

  const registerEvidence = async () => {
    if (!selected || !evName.trim() || !evContent.trim()) return;
    try {
      const { evidence: rec } = await dfir.registerEvidence(
        { caseId: selected.id, name: evName.trim(), content: evContent.trim(), source: "operator" },
        "operator"
      );
      setEvName("");
      setEvContent("");
      refresh();
      flash(`evidence ${rec.id} registered sha256=${rec.sha256.slice(0, 16)}…`);
    } catch (err) {
      flash(String(err));
    }
  };

  const verifyEvidence = async (e: Evidence) => {
    const ok = await dfir.verifyEvidence(e.id, evContent || e.sha256);
    flash(ok.matches ? "hash verified — artifact intact" : "hash MISMATCH — artifact tampered");
  };

  return (
    <div className="agents-section personal-panel">
      <div className="settings-group-label">DFIR Case Workspace</div>
      {msg && <div className="personal-line cyber-msg">{msg}</div>}

      <div className="personal-input-row">
        <input className="personal-input" placeholder="new case title…" value={title} onChange={(e) => setTitle(e.target.value)} />
        <button
          className="action-btn tiny"
          onClick={() => {
            if (!title.trim()) return;
            const c = dfir.createCase({ title: title.trim(), investigator: "operator" });
            setTitle("");
            refresh();
            setSelectedId(c.id);
            flash(`case ${c.id} created`);
          }}
        >
          NEW CASE
        </button>
        <button className="action-btn tiny" onClick={closePanel}>
          CLOSE
        </button>
      </div>

      <div className="personal-card">
        <div className="personal-card-title">Case list</div>
        {cases.length === 0 && <div className="personal-line dim">No cases yet.</div>}
        {cases.map((c) => (
          <button
            key={c.id}
            className={`personal-line select-line ${selectedId === c.id ? "selected-line" : ""}`}
            onClick={() => setSelectedId(c.id)}
          >
            {c.title} <span className="personal-row-meta dim">{c.status} · {c.evidenceIds.length} ev · {fmt(c.createdAt)}</span>
          </button>
        ))}
      </div>

      {selected && (
        <>
          <div className="personal-card">
            <div className="personal-card-title">
              {selected.title} <ProvenanceBadge p="historical" /> <span className="personal-row-meta dim">{selected.id}</span>
            </div>
            <div className="personal-input-row">
              <select
                className="personal-input"
                value={selected.status}
                onChange={(e) => {
                  dfir.setCaseStatus(selected.id, e.target.value as DfirCase["status"], "operator");
                  refresh();
                }}
              >
                {(["open", "active", "closed"] as DfirCase["status"][]).map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <button
                className="action-btn tiny"
                onClick={() => {
                  const report = dfir.generateReport(selected.id);
                  setMsg(report.slice(0, 900));
                }}
              >
                REPORT
              </button>
              <input className="personal-input" placeholder="investigator note…" value={note} onChange={(e) => setNote(e.target.value)} />
              <button
                className="action-btn tiny"
                disabled={!note.trim()}
                onClick={() => {
                  dfir.addTimelineNote(selected.id, note.trim(), "operator");
                  setNote("");
                  refresh();
                }}
              >
                NOTE
              </button>
            </div>
          </div>

          <div className="personal-card">
            <div className="personal-card-title">Evidence registry ({evidence.length})</div>
            <div className="personal-input-row">
              <input className="personal-input" placeholder="evidence name…" value={evName} onChange={(e) => setEvName(e.target.value)} />
            </div>
            <textarea
              className="personal-input soc-log-input"
              placeholder="evidence content (hash computed at registration)"
              value={evContent}
              onChange={(e) => setEvContent(e.target.value)}
            />
            <button className="action-btn tiny" onClick={() => void registerEvidence()}>
              REGISTER (SHA-256)
            </button>
            {evidence.map((e) => (
              <div key={e.id} className="personal-line dim">
                {e.name} · sha256 {e.sha256.slice(0, 16)}… · {e.sizeBytes} B · {fmt(e.registeredAt)}
                <button className="action-btn tiny" onClick={() => void verifyEvidence(e)}>
                  VERIFY
                </button>
              </div>
            ))}
          </div>

          <div className="personal-card">
            <div className="personal-card-title">Findings & artifact relations</div>
            <div className="personal-input-row">
              <input className="personal-input" placeholder="finding title…" value={findingTitle} onChange={(e) => setFindingTitle(e.target.value)} />
              <input className="personal-input" placeholder="detail…" value={findingDetail} onChange={(e) => setFindingDetail(e.target.value)} />
              <button
                className="action-btn tiny"
                disabled={!findingTitle.trim()}
                onClick={() => {
                  dfir.addFinding(selected.id, { title: findingTitle.trim(), severity: "medium", detail: findingDetail.trim() }, "operator");
                  setFindingTitle("");
                  setFindingDetail("");
                  refresh();
                }}
              >
                ADD FINDING
              </button>
            </div>
            <div className="personal-input-row">
              <input className="personal-input" placeholder="evidence id (from)" value={relationFrom} onChange={(e) => setRelationFrom(e.target.value)} />
              <input className="personal-input" placeholder="evidence id (to)" value={relationTo} onChange={(e) => setRelationTo(e.target.value)} />
              <button
                className="action-btn tiny"
                disabled={!relationFrom.trim() || !relationTo.trim()}
                onClick={() => {
                  const rel = dfir.linkArtifacts(selected.id, relationFrom.trim(), relationTo.trim(), "linked");
                  setRelationFrom("");
                  setRelationTo("");
                  refresh();
                  flash(rel ? `linked ${rel.sourceEvidenceId} → ${rel.targetEvidenceId}` : "link failed: evidence not found");
                }}
              >
                LINK
              </button>
            </div>
            {selected.findings.map((f) => (
              <div key={f.id} className="personal-line dim">
                [{f.severity}] {f.title} — {f.detail} · {f.investigator}
              </div>
            ))}
            {selected.relations.map((r) => (
              <div key={r.id} className="personal-line dim">
                {r.sourceEvidenceId} {r.kind} {r.targetEvidenceId}
              </div>
            ))}
          </div>

          <div className="personal-card">
            <div className="personal-card-title">Case graph</div>
            {graph && <GraphView data={graph} />}
          </div>

          <div className="personal-card">
            <div className="personal-card-title">Forensic timeline</div>
            <TimelineView events={buildCaseTimeline(selected, evidence)} />
          </div>

          <div className="personal-card">
            <div className="personal-card-title">Chain of custody ({dfir.chainOfCustody(selected.id).length})</div>
            {dfir.chainOfCustody(selected.id).map((c, i) => (
              <div key={i} className="personal-line dim">
                {fmt(c.at)} {c.actor}: {c.action}
              </div>
            ))}
          </div>
        </>
      )}

      <button className="action-btn tiny" onClick={closePanel}>
        CLOSE
      </button>
    </div>
  );
}