"use client";

/* AgentOS panel — agent status UI + activity timeline + approval workflow.
   - Agent cards: identity, capabilities, policy (configurable), submit.
   - Sessions: live status, cancel.
   - Approvals: explicit GRANT / DENY (never auto-approved here).
   - Timeline: bounded execution history with per-step results.
   Everything is driven by useAgentOSStore; the executor does the enforcing. */

import { useState } from "react";
import { agentOS } from "@/core/agents";
import { useAgentOSStore } from "@/core/agents/store";
import { useShellStore } from "@/stores/shell";
import { audit } from "@/core/security/audit-log";
import type { AgentConfig, AgentStatus, TaskResult } from "@/core/agents/types";

const STATUS_TONE: Record<AgentStatus, string> = {
  queued: "",
  planning: "",
  "awaiting-plan-approval": "warn",
  "awaiting-step-approval": "warn",
  running: "",
  completed: "ok",
  cancelled: "",
  failed: "critical",
  "timed-out": "critical",
  denied: "critical",
};

const POLICIES = [
  { id: "autonomous", label: "AUTO" },
  { id: "suggest-only", label: "SUGGEST" },
  { id: "manual", label: "MANUAL" },
] as const;

function AgentCard({ agent }: { agent: AgentConfig }) {
  const [goal, setGoal] = useState("");
  const [useAI, setUseAI] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, setPolicyTick] = useState(0);
  const policy = agentOS.policyOf(agent.id);

  const run = async () => {
    if (!goal.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      await agentOS.submitTask(agent.id, goal.trim(), { useAI });
      setGoal("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      audit("agentos", "submit-failed", { ok: false, detail: agent.id });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="agent-card">
      <div className="agent-card-head">
        <div>
          <div className="agent-name">{agent.name}</div>
          <div className="agent-id">{agent.id}</div>
        </div>
        <div className="agent-policy">
          {POLICIES.map((p) => (
            <button
              key={p.id}
              className={`policy-btn ${policy.execution === p.id ? "selected" : ""}`}
              onClick={() => {
                agentOS.setExecutionPolicy(agent.id, p.id);
                setPolicyTick((t) => t + 1);
                audit("agentos", "policy-change", { ok: true, detail: `${agent.id}:${p.id}` });
              }}
              title={p.label}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>
      <div className="agent-desc">{agent.description}</div>
      <div className="agent-meta">
        <span className="agent-tools">{agent.allowedTools.length} tools · {agent.permissions.join(", ")}</span>
        <span className="agent-limits">
          {agent.resourceLimits.maxSteps} steps · {agent.resourceLimits.maxTokens} tok ·{" "}
          {Math.round(agent.resourceLimits.maxWallMs / 1000)}s
        </span>
      </div>
      <div className="agent-submit">
        <input
          className="agent-goal"
          placeholder={`Goal for ${agent.name}…`}
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void run();
          }}
        />
        <label className="agent-ai-toggle" title="Let the AI propose the plan (validated against the allowlist)">
          <input type="checkbox" checked={useAI} onChange={(e) => setUseAI(e.target.checked)} />
          AI plan
        </label>
        <button className="agent-run" disabled={busy || !goal.trim()} onClick={() => void run()}>
          RUN
        </button>
      </div>
      {error && <div className="agent-error">{error}</div>}
    </div>
  );
}

function Sessions() {
  const sessions = useAgentOSStore((s) => s.sessions);
  const entries = Object.values(sessions);
  if (entries.length === 0) return null;
  return (
    <div className="agents-section">
      <div className="settings-group-label">Live sessions</div>
      {entries.map((s) => (
        <div key={s.taskId} className="session-row">
          <span className={`status-dot ${STATUS_TONE[s.status] ?? ""}`} />
          <span className="session-agent">{s.agentName}</span>
          <span className="session-goal">{s.goal.slice(0, 48)}</span>
          <span className="session-status">{s.status.toUpperCase()}</span>
          {(s.status === "queued" || s.status === "planning" || s.status === "running" ||
            s.status.startsWith("awaiting")) && (
            <button className="session-cancel" onClick={() => agentOS.cancelTask(s.taskId)}>
              CANCEL
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

function Approvals() {
  const approvals = useAgentOSStore((s) => s.approvals);
  if (approvals.length === 0) return null;
  return (
    <div className="agents-section">
      <div className="settings-group-label">Pending approvals</div>
      {approvals.map((a) => {
        const remaining = Math.max(0, Math.round((a.expiresAt - Date.now()) / 1000));
        return (
          <div key={a.id} className="approval-row">
            <div className="approval-head">
              <span className="approval-reason">{a.reason}</span>
              <span className="approval-agent">{a.agentName} · {remaining}s</span>
            </div>
            <div className="approval-label">{a.label}</div>
            <div className="approval-actions">
              <button
                className="approval-deny"
                onClick={() => {
                  agentOS.resolveApproval(a.taskId, a.id, false);
                  audit("agentos", "approval-denied", { ok: false, detail: a.label.slice(0, 60) });
                }}
              >
                DENY
              </button>
              <button
                className="approval-grant"
                onClick={() => {
                  agentOS.resolveApproval(a.taskId, a.id, true);
                  audit("agentos", "approval-granted", { ok: true, detail: a.label.slice(0, 60) });
                }}
              >
                GRANT
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Timeline() {
  const history = useAgentOSStore((s) => s.history);
  const [expanded, setExpanded] = useState<string | null>(null);
  return (
    <div className="agents-section">
      <div className="settings-group-label">Activity timeline</div>
      {history.length === 0 && <div className="agents-empty">No agent tasks yet.</div>}
      {history.map((r: TaskResult) => (
        <div key={r.taskId} className="timeline-row" onClick={() => setExpanded(expanded === r.taskId ? null : r.taskId)}>
          <span className={`status-dot ${STATUS_TONE[r.status] ?? ""}`} />
          <span className="session-agent">{r.agentName}</span>
          <span className="session-goal">{r.goal.slice(0, 42)}</span>
          <span className="session-status">{r.status.toUpperCase()}</span>
          <span className="timeline-meta">
            {String((r.summary as { steps?: number }).steps ?? 0)} steps · {Math.round(Number((r.summary as { durationMs?: number }).durationMs ?? 0))}ms
          </span>
          {expanded === r.taskId && (
            <div className="timeline-steps">
              {r.error && <div className="timeline-error">{r.error}</div>}
              {r.steps.map((st) => (
                <div key={st.id} className={`timeline-step ${st.ok ? "" : "err"}`}>
                  <span>{st.toolId}</span>
                  <span>{st.ok ? "ok" : "failed"}</span>
                  <span>{st.detail.slice(0, 60)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

export function AgentPanel() {
  const closePanel = useShellStore((s) => s.closePanel);
  const agents = agentOS.agents();
  return (
    <div className="modal settings-modal agents-modal" onClick={(e) => e.stopPropagation()}>
      <div className="modal-title">
        AGENTS
        <button className="modal-close" onClick={closePanel} aria-label="Close">
          ×
        </button>
      </div>
      {agents.map((a) => (
        <AgentCard key={a.id} agent={a} />
      ))}
      <Sessions />
      <Approvals />
      <Timeline />
    </div>
  );
}