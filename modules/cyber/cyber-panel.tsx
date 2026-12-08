"use client";

/* Cyber panel — security operations center console. Read-only posture info,
   operator-controlled grants and agent authorization, plus SOC / DFIR /
   Threat Intel / Lab actions. High-impact actions require an explicit click
   (confirm gate). Everything is audited; nothing here executes autonomously. */

import { useEffect, useMemo, useState } from "react";
import { useShellStore } from "@/stores/shell";
import { cyberOS } from "@/core/cyber";
import { cyberAgents } from "@/core/cyber-agents";
import type { ScopeDefinition, AuthorizationGrant } from "@/core/cyber/types";
import type { DfirCase, Evidence } from "@/core/dfir";
import type { SocAlert } from "@/core/soc";
import type { Ioc } from "@/core/threat-intelligence";

type Tab = "status" | "grants" | "agents" | "soc" | "dfir" | "intel" | "lab";

const TABS: { id: Tab; label: string }[] = [
  { id: "status", label: "STATUS" },
  { id: "grants", label: "GRANTS" },
  { id: "agents", label: "AGENTS" },
  { id: "soc", label: "SOC" },
  { id: "dfir", label: "DFIR" },
  { id: "intel", label: "INTEL" },
  { id: "lab", label: "LAB" },
];

function fmt(ts: number): string {
  return new Date(ts).toISOString().slice(0, 19).replace("T", " ");
}

export function CyberPanel() {
  const closePanel = useShellStore((s) => s.closePanel);
  const [tab, setTab] = useState<Tab>("status");
  const [scopes, setScopes] = useState<ScopeDefinition[]>([]);
  const [grants, setGrants] = useState<AuthorizationGrant[]>([]);
  const [agents, setAgents] = useState<ReturnType<typeof cyberAgents.agents>>([]);
  const [alerts, setAlerts] = useState<SocAlert[]>([]);
  const [cases, setCases] = useState<DfirCase[]>([]);
  const [evidence, setEvidence] = useState<Evidence[]>([]);
  const [iocs, setIocs] = useState<Ioc[]>([]);
  const [sessions, setSessions] = useState<ReturnType<typeof cyberOS.lab.listSessions>>([]);
  const [note, setNote] = useState("");
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [huntQuery, setHuntQuery] = useState("");
  const [huntOut, setHuntOut] = useState<string[]>([]);
  const [caseTitle, setCaseTitle] = useState("");
  const [iocValue, setIocValue] = useState("");
  const [iocSource, setIocSource] = useState("manual");
  const [selectedAgent, setSelectedAgent] = useState("");
  const [selectedScope, setSelectedScope] = useState("");
  const [msg, setMsg] = useState("");

  const refresh = () => {
    setScopes(cyberOS.scopes());
    setGrants(cyberOS.grants());
    setAgents(cyberAgents.agents());
    setAlerts(cyberOS.soc.listAlerts());
    setCases(cyberOS.dfir.listCases());
    setIocs(cyberOS.ti.listIocs());
    setSessions(cyberOS.lab.listSessions());
  };

  useEffect(() => {
    cyberOS.registerStandardOperations();
    cyberAgents.ensureRegistered();
    refresh();
    setMsg("Pipeline: authorization → scope → capability → confirmation → execution → logging → verification");
  }, []);

  const ops = useMemo(() => cyberOS.operations(), []);

  const flash = (m: string) => {
    setMsg(m);
    window.setTimeout(() => setMsg(""), 4000);
  };

  const agentsTab = tab === "agents";
  const agentGrants = agents.map((a) => ({ agent: a, grant: cyberAgents.activeGrant(a.id) }));

  return (
    <div className="agents-section personal-panel cyber-panel">
      <div className="settings-group-label">Cybersecurity Core</div>

      <div className="personal-input-row">
        <div role="tablist" aria-label="Cybersecurity sections" className="flex flex-wrap items-center gap-1.5">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={`action-btn tiny ${tab === t.id ? "selected" : "muted"}`}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <button type="button" className="action-btn tiny" onClick={closePanel}>
          CLOSE
        </button>
      </div>

      {msg && <div className="personal-line cyber-msg">{msg}</div>}

      {tab === "status" && (
        <div className="personal-col">
          <div className="personal-card">
            <div className="personal-card-title">Safety pipeline</div>
            <div className="personal-line dim">1. resolve operation · 2. authorization (grant) · 3. scope validation</div>
            <div className="personal-line dim">4. capability check · 5. confirmation gate · 6. execution</div>
            <div className="personal-line dim">7. audit logging · 8. result verification — denials are recorded</div>
          </div>
          <div className="personal-card">
            <div className="personal-card-title">
              Operation registry <span className="personal-row-meta dim">{ops.length} operations</span>
            </div>
            <div className="personal-line dim">
              assessments: HTTP, TLS, cloud, config baseline, port-scan fixtures · SOC: alerts, hunt, correlate, timeline
            </div>
            <div className="personal-line dim">
              DFIR: cases, hash-verified evidence, reports · Intel: IOC ingest/enrich · Lab: confined sessions + CTF flags
            </div>
          </div>
          <div className="personal-card">
            <div className="personal-card-title">
              Scopes <span className="personal-row-meta dim">{scopes.length}</span>
            </div>
            {scopes.length === 0 && <div className="personal-line dim">No scopes defined. Define scopes and issue grants before operations run.</div>}
            {scopes.map((s) => (
              <div key={s.id} className="personal-line dim">
                {s.id} — {s.name} · targets: {s.targets.length}
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "grants" && (
        <div className="personal-col">
          {grants.length === 0 && <div className="personal-line dim">No grants issued — operations are denied until an operator issues one.</div>}
          {grants.map((g) => (
            <div key={g.id} className="personal-card">
              <div className="personal-card-title">
                {g.operator} <span className="personal-row-meta dim">{g.scopeId} · {g.id}</span>
              </div>
              <div className="personal-line dim">
                caps: {g.capabilities.join(", ")} · expires {fmt(g.expiresAt)} · {g.revoked ? "REVOKED" : "active"}
              </div>
              {!g.revoked &&
                (confirmId === g.id ? (
                  <div className="personal-input-row">
                    <button className="approval-deny" onClick={() => setConfirmId(null)}>
                      KEEP
                    </button>
                    <button
                      className="approval-grant"
                      onClick={() => {
                        cyberOS.revokeGrant(g.id);
                        setConfirmId(null);
                        refresh();
                        flash(`revoked ${g.id}`);
                      }}
                    >
                      REVOKE
                    </button>
                  </div>
                ) : (
                  <button className="approval-deny" onClick={() => setConfirmId(g.id)}>
                    REVOKE?
                  </button>
                ))}
            </div>
          ))}
        </div>
      )}

      {tab === "agents" && (
        <div className="personal-col">
          {agentGrants.map(({ agent, grant }) => (
            <div key={agent.id} className="personal-card">
              <div className="personal-card-title">
                {agent.name} <span className="personal-row-meta dim">{agent.id}</span>
              </div>
              <div className="personal-line dim">{agent.description}</div>
              <div className="personal-line dim">
                policy: {agent.policy.execution} · tools: {agent.allowedTools.length} · grant: {grant ? `active (${grant.scopeId}, ${grant.capabilities.length} caps)` : "none"}
              </div>
              {grant ? (
                <div className="personal-input-row">
                  <button
                    className="approval-deny"
                    onClick={() => {
                      cyberAgents.revokeAgentAuthorization(agent.id);
                      refresh();
                      flash(`authorization revoked for ${agent.name}`);
                    }}
                  >
                    REVOKE AUTHORIZATION
                  </button>
                </div>
              ) : (
                <div className="personal-input-row">
                  <select
                    className="personal-input"
                    value={selectedAgent === agent.id ? selectedScope : ""}
                    onChange={(e) => {
                      setSelectedAgent(agent.id);
                      setSelectedScope(e.target.value);
                    }}
                  >
                    <option value="">scope…</option>
                    {scopes.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.id}
                      </option>
                    ))}
                  </select>
                  <button
                    className="approval-grant"
                    disabled={!(selectedAgent === agent.id && selectedScope)}
                    onClick={() => {
                      try {
                        cyberAgents.authorizeAgent(agent.id, selectedScope);
                        setSelectedAgent("");
                        setSelectedScope("");
                        refresh();
                        flash(`${agent.name} authorized for ${selectedScope}`);
                      } catch (err) {
                        flash(String(err));
                      }
                    }}
                  >
                    AUTHORIZE
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {tab === "soc" && (
        <div className="personal-col">
          <div className="personal-input-row">
            <input
              className="personal-input"
              placeholder="hunt pattern (regex)…"
              value={huntQuery}
              onChange={(e) => setHuntQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void runHunt()}
            />
            <button className="action-btn tiny" onClick={() => void runHunt()}>
              HUNT
            </button>
            <button
              className="action-btn tiny"
              onClick={() => {
                cyberOS.soc.registerDetectionRule(cyberOS.soc.failedLoginRule());
                const raised = cyberOS.soc.correlate();
                refresh();
                flash(`correlation raised ${raised.length} alert(s)`);
              }}
            >
              CORRELATE
            </button>
          </div>
          {huntOut.length > 0 && (
            <div className="personal-card">
              <div className="personal-card-title">Hunt results</div>
              {huntOut.slice(0, 12).map((h, i) => (
                <div key={i} className="personal-line dim">
                  {h}
                </div>
              ))}
            </div>
          )}
          {alerts.length === 0 && <div className="personal-line dim">No alerts yet.</div>}
          {alerts.map((a) => (
            <div key={a.id} className="personal-card">
              <div className="personal-card-title">
                {a.title} <span className="personal-row-meta dim">{a.severity} · {a.state} · score {a.riskScore}</span>
              </div>
              <div className="personal-line dim">
                source {a.source} · {fmt(a.createdAt)}
              </div>
              {confirmId === `alert:${a.id}` ? (
                <div className="personal-input-row">
                  <button className="approval-deny" onClick={() => setConfirmId(null)}>
                    CANCEL
                  </button>
                  <button
                    className="approval-grant"
                    onClick={() => {
                      cyberOS.soc.setAlertState(a.id, "closed");
                      setConfirmId(null);
                      refresh();
                    }}
                  >
                    CLOSE ALERT
                  </button>
                </div>
              ) : (
                <button className="approval-deny" onClick={() => setConfirmId(`alert:${a.id}`)}>
                  CLOSE?
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {tab === "dfir" && (
        <div className="personal-col">
          <div className="personal-input-row">
            <input
              className="personal-input"
              placeholder="case title…"
              value={caseTitle}
              onChange={(e) => setCaseTitle(e.target.value)}
            />
            <button
              className="action-btn tiny"
              onClick={() => {
                if (!caseTitle.trim()) return;
                const c = cyberOS.dfir.createCase({ title: caseTitle.trim(), investigator: "operator" });
                setCaseTitle("");
                refresh();
                flash(`case ${c.id} created`);
              }}
            >
              NEW CASE
            </button>
          </div>
          {cases.length === 0 && <div className="personal-line dim">No cases yet.</div>}
          {cases.map((c) => (
            <div key={c.id} className="personal-card">
              <div className="personal-card-title">
                {c.title} <span className="personal-row-meta dim">{c.id} · {c.status}</span>
              </div>
              <div className="personal-line dim">
                evidence {c.evidenceIds.length} · timeline {c.timeline.length} · custody {c.chain.length} · created {fmt(c.createdAt)}
              </div>
              <div className="personal-input-row">
                <button
                  className="action-btn tiny"
                  onClick={() => {
                    const report = cyberOS.dfir.generateReport(c.id);
                    flash(`report generated (${report.split("\n").length} lines)`);
                    setMsg(report.slice(0, 600));
                  }}
                >
                  REPORT
                </button>
                <button
                  className="action-btn tiny"
                  onClick={() => {
                    const list = cyberOS.dfir.listEvidence(c.id);
                    setEvidence(list);
                    flash(`evidence: ${list.length} item(s)`);
                  }}
                >
                  EVIDENCE
                </button>
                <button
                  className="approval-deny"
                  onClick={() => {
                    cyberOS.dfir.setCaseStatus(c.id, c.status === "closed" ? "open" : "closed", "operator");
                    refresh();
                  }}
                >
                  {c.status === "closed" ? "REOPEN" : "CLOSE CASE"}
                </button>
              </div>
              {evidence
                .filter((e) => e.caseId === c.id)
                .map((e) => (
                  <div key={e.id} className="personal-line dim">
                    {e.name} · sha256 {e.sha256.slice(0, 16)}… · {e.sizeBytes} bytes
                  </div>
                ))}
            </div>
          ))}
        </div>
      )}

      {tab === "intel" && (
        <div className="personal-col">
          <div className="personal-input-row">
            <input
              className="personal-input"
              placeholder="indicator value (ip/domain/url/hash/email)…"
              value={iocValue}
              onChange={(e) => setIocValue(e.target.value)}
            />
            <button
              className="action-btn tiny"
              onClick={() => {
                if (!iocValue.trim()) return;
                const ioc = cyberOS.ti.addIoc({ value: iocValue.trim(), source: iocSource });
                setIocValue("");
                refresh();
                flash(`${ioc.value} ingested as ${ioc.type}`);
              }}
            >
              INGEST
            </button>
            <button
              className="action-btn tiny"
              onClick={() => {
                const report = cyberOS.ti.generateIntelReport();
                setMsg(report.slice(0, 700));
              }}
            >
              REPORT
            </button>
          </div>
          {iocs.length === 0 && <div className="personal-line dim">No indicators yet.</div>}
          {iocs.map((i) => (
            <div key={i.id} className="personal-card">
              <div className="personal-card-title">
                {i.value} <span className="personal-row-meta dim">{i.type} · score {cyberOS.ti.scoreIoc(i)}</span>
              </div>
              <div className="personal-line dim">
                source {i.source} · first {fmt(i.firstSeen)} · last {fmt(i.lastSeen)}
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === "lab" && (
        <div className="personal-col">
          {sessions.length === 0 && <div className="personal-line dim">No lab sessions yet. Define a lab and start a session from the lab module.</div>}
          {sessions.map((s) => (
            <div key={s.id} className="personal-card">
              <div className="personal-card-title">
                {s.labId} <span className="personal-row-meta dim">{s.id}</span>
              </div>
              <div className="personal-line dim">
                operator {s.operator} · {s.endedAt ? `ended ${fmt(s.endedAt)}` : "active"} · events {s.events.length}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="personal-input-row">
        <button className="action-btn tiny" onClick={refresh}>
          REFRESH
        </button>
        <span className="personal-line dim">{note}</span>
      </div>
    </div>
  );

  async function runHunt(): Promise<void> {
    if (!huntQuery) return;
    if (huntQuery.length > 120) {
      flash("regex query too long (max 120 chars)");
      return;
    }
    let rx: RegExp;
    try {
      rx = new RegExp(huntQuery, "i");
    } catch {
      flash("invalid regex pattern");
      return;
    }
    const result = cyberOS.soc.hunt(rx);
    setHuntOut(result.summarized.slice(0, 12));
    flash(`${result.matches.length} match(es)`);
  }
}