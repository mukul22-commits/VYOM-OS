"use client";

/* Security command center — Master §32. Live view of the security posture
   self-test (§30-31), tamper-evident audit verification (§25), and the
   lockdown state machine (§28-29) with human-only override. Every control
   drives the real core; nothing here is simulated except where labeled. */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useShellStore } from "@/stores/shell";
import { runSecuritySelfTest, type SecurityPostureReport } from "@/core/security/posture";
import {
  enterLockdown,
  requestHumanOverride,
  lockdownStatus,
  type LockdownStatus,
} from "@/core/security/lockdown";
import { audit, readAuditLog, type AuditEntry } from "@/core/security/audit-log";
import { buildAttackGraph, attackGraphReport, type AgNode, type AgEdge } from "@/core/security/attack-graph";
import { listContainmentActions } from "@/core/security/containment";

/** Operator-declared SAMPLE model (§26). Labeled as sample everywhere it
 *  renders — swap for real inventory data when available. */
const SAMPLE_NODES: AgNode[] = [
  { id: "vpn", label: "Edge VPN", kind: "entry" },
  { id: "laptop", label: "Operator laptop", kind: "asset", criticality: 6 },
  { id: "t1190", label: "Exploit public app", kind: "technique", technique: "T1190" },
  { id: "relay", label: "Relay host", kind: "asset", criticality: 5 },
  { id: "vault", label: "Local vault", kind: "objective", criticality: 10 },
  { id: "backup", label: "Air-gapped backup", kind: "objective", criticality: 10 },
];
const SAMPLE_EDGES: AgEdge[] = [
  { from: "vpn", to: "laptop", via: "phished credential" },
  { from: "laptop", to: "t1190" },
  { from: "t1190", to: "relay" },
  { from: "relay", to: "vault", via: "key exfil attempt" },
];

const VERDICT_COLOR: Record<string, string> = {
  PASS: "#3fd18f",
  FAIL: "#ff6b7a",
  WARN: "#ffb454",
  UNKNOWN: "#8ea2ff",
};

export function SecurityPanel() {
  const closePanel = useShellStore((s) => s.closePanel);
  const [report, setReport] = useState<SecurityPostureReport | null>(null);
  const [lockdown, setLockdown] = useState<LockdownStatus>(lockdownStatus());
  const [recent, setRecent] = useState<AuditEntry[]>([]);
  const [reason, setReason] = useState("");
  const [overrideToken, setOverrideToken] = useState("");
  const [msg, setMsg] = useState("");

  const attackGraph = useMemo(() => {
    try {
      return buildAttackGraph(SAMPLE_NODES, SAMPLE_EDGES);
    } catch {
      return null;
    }
  }, []);
  const containmentActions = useMemo(() => listContainmentActions(), []);

  const flash = useCallback((m: string) => {
    setMsg(m);
    window.setTimeout(() => setMsg(""), 6000);
  }, []);

  const refresh = useCallback(async () => {
    const r = await runSecuritySelfTest();
    setReport(r);
    setLockdown(lockdownStatus());
    setRecent((await readAuditLog()).slice(-12).reverse());
  }, []);

  useEffect(() => {
    void refresh();
    const onAudit = () => void refresh();
    window.addEventListener("vyom:audit", onAudit);
    return () => window.removeEventListener("vyom:audit", onAudit);
  }, [refresh]);

  const armLockdown = () => {
    const why = reason.trim() || "manual lockdown from security panel";
    enterLockdown(why, "security-panel-operator");
    flash(`LOCKDOWN ARMED — ${why}. Exit requires the human override token.`);
    void refresh();
  };

  const attemptOverride = () => {
    const ok = requestHumanOverride(overrideToken, "security-panel-operator");
    flash(ok ? "Lockdown lifted by human override." : "Override DENIED — token incorrect.");
    if (!ok) audit("security", "panel:override-denied", { ok: false, severity: "critical" });
    setOverrideToken("");
    void refresh();
  };

  return (
    <div className="agents-section personal-panel">
      <div className="settings-group-label">Security Command Center</div>
      {msg && <div className="personal-line cyber-msg">{msg}</div>}

      <div className="personal-card">
        <div className="personal-card-title">Posture — {report ? `${report.score}/100` : "evaluating…"}</div>
        {report && <div className="personal-line dim">{report.summary}</div>}
        {report?.components.map((c) => (
          <div key={c.id} className="org-line personal-line dim">
            <span style={{ color: VERDICT_COLOR[c.verdict], fontWeight: 600 }}>[{c.verdict}]</span>{" "}
            {c.label} — {c.detail}
          </div>
        ))}
        <div className="personal-input-row">
          <button className="action-btn tiny" onClick={() => void refresh()}>
            RE-RUN SELF-TEST
          </button>
        </div>
      </div>

      <div className="personal-card">
        <div className="personal-card-title">Lockdown & defensive state</div>
        <div className="personal-line dim">
          state: <span style={{ color: VERDICT_COLOR[lockdown.state === "normal" ? "PASS" : lockdown.state === "elevated" ? "WARN" : "FAIL"] }}>{lockdown.state.toUpperCase()}</span>
          {" "}· failure streak: {lockdown.failureStreak}
          {lockdown.reason ? ` · reason: ${lockdown.reason}` : ""}
        </div>
        {lockdown.state === "locked" ? (
          <>
            <div className="personal-line dim">
              System is LOCKED. Sensitive operations are refused until a human
              supplies the override token (default HUMAN-OVERRIDE or
              VYOM_LOCKDOWN_OVERRIDE_TOKEN).
            </div>
            <div className="personal-input-row">
              <input
                value={overrideToken}
                onChange={(e) => setOverrideToken(e.target.value)}
                placeholder="human override token"
                className="personal-text-input"
              />
              <button className="action-btn tiny" onClick={attemptOverride}>
                OVERRIDE
              </button>
            </div>
          </>
        ) : (
          <div className="personal-input-row">
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="reason (audited)"
              className="personal-text-input"
            />
            <button className="action-btn tiny" onClick={armLockdown}>
              ARM LOCKDOWN
            </button>
          </div>
        )}
      </div>

      <div className="personal-card">
        <div className="personal-card-title">Audit stream (hash-chained)</div>
        {report && (
          <div className="personal-line dim">
            integrity:{" "}
            <span style={{ color: VERDICT_COLOR[report.auditIntegrity.verdict === "EMPTY" ? "UNKNOWN" : report.auditIntegrity.verdict] }}>
              AUDIT INTEGRITY {report.auditIntegrity.verdict}
            </span>{" "}
            · {report.auditIntegrity.length} entries verified
            {report.auditIntegrity.brokenAtSeq !== undefined ? ` · BROKEN at seq ${report.auditIntegrity.brokenAtSeq}: ${report.auditIntegrity.reason}` : ""}
          </div>
        )}
        {recent.map((e, i) => (
          <div key={`${e.seq ?? i}-${i}`} className="org-line personal-line dim">
            #{e.seq ?? "?"} [{e.severity}] {e.source}:{e.action} {e.ok ? "" : "(failed)"}
          </div>
        ))}
      </div>

      <div className="personal-card">
        <div className="personal-card-title">Attack graph (§26 — sample model)</div>
        {attackGraph ? (
          <>
            <div className="personal-line dim">
              objectives at risk:{" "}
              {attackGraph.objectivesAtRisk.length
                ? attackGraph.objectivesAtRisk.join(", ")
                : "none reachable"}{" "}
              · chokepoints:{" "}
              {attackGraph.chokepoints.length
                ? attackGraph.chokepoints.map((c) => c.nodeId).join(", ")
                : "none (single-path or disjoint)"}
            </div>
            <pre className="org-line personal-line dim" style={{ whiteSpace: "pre-wrap", fontSize: 11, margin: 0 }}>
              {attackGraphReport(attackGraph)}
            </pre>
          </>
        ) : (
          <div className="personal-line dim">model invalid</div>
        )}
      </div>

      <div className="personal-card">
        <div className="personal-card-title">Automated containment (§27)</div>
        <div className="personal-line dim">
          Executed via SOC incidents → containIncident(). Only in-runtime
          enforceable actions are offered — host/network quarantine is out of
          scope by design.
        </div>
        {containmentActions.map((a) => (
          <div key={a.id} className="org-line personal-line dim">
            [{a.scope}] {a.label} — {a.effect}
          </div>
        ))}
      </div>

      <div className="personal-input-row">
        <button className="action-btn tiny" onClick={closePanel}>
          CLOSE
        </button>
        <span className="personal-line dim">
          Self-test verifies VYOM&apos;s own controls — not host OS or dependency vulnerabilities.
        </span>
      </div>
    </div>
  );
}
