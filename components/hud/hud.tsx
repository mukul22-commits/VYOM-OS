"use client";

/* Minimal glass HUD — shows only important basics + 3D Glass Cards on Home
   by default (Clock/Date, SYS chip, and essential dock: AI, COMMS, APPS,
   DASHBOARD, SET, MIC). All extra telemetry, audit logs, security badges,
   and workspace buttons toggle live from Dashboard checkboxes by work category. */

import { useEffect, useState } from "react";
import { useSessionStore } from "@/stores/session";
import { useSceneStore } from "@/stores/scene";
import { useGestureStore } from "@/stores/gestures";
import { useShellStore } from "@/stores/shell";
import { useVoiceStore } from "@/core/voice/store";
import { voiceManager } from "@/core/voice/manager";
import { useAiStore } from "@/stores/ai";
import { useCommsStore } from "@/stores/comms";
import { useAgentOSStore } from "@/core/agents/store";
import { useSettingsStore } from "@/stores/settings";
import { useNetworkStore } from "@/stores/network";
import { useBatteryStore } from "@/stores/battery";
import { formatDurationSec } from "@/core/platform/battery";
import { MODULES } from "@/modules/registry";
import { PrivacyIndicator } from "@/components/privacy/privacy-indicator";
import { FloatingCompanion } from "@/components/companion/floating-companion";

function formatGpuLabel(raw: string | null | undefined): string {
  if (!raw) return "—";
  const cleaned = raw
    .replace(/^ANGLE\s*\(/i, "")
    .replace(/\s*\(0x[0-9a-f]+\)/gi, "")
    .replace(/\s*Direct3D\d+.*$/i, "")
    .replace(/,\s*$/, "")
    .replace(/\)+$/, "")
    .trim();
  const parts = cleaned
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const deduped =
    parts.length > 1 && parts[1].toLowerCase().startsWith(parts[0].toLowerCase())
      ? parts.slice(1)
      : parts;
  return deduped.join(" · ") || "—";
}

function useClock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

function Chip({ label, value, tone = "default" }: { label: string; value: string; tone?: "default" | "ok" | "warn" | "critical" }) {
  return (
    <div className={`hud-chip ${tone === "default" ? "" : `tone-${tone}`}`} title={value}>
      <span className="hud-chip-label">{label}</span>
      <span className="hud-chip-value">{value}</span>
    </div>
  );
}

export function Hud() {
  const now = useClock();
  const stage = useSessionStore((s) => s.stage);
  const fps = useSessionStore((s) => s.fps);
  const gpu = useSessionStore((s) => s.gpuName);
  const integrity = useSessionStore((s) => s.integrity);
  const vaultUnlocked = useSessionStore((s) => s.vaultUnlocked);
  const authenticated = useSessionStore((s) => s.authenticated);
  const frozen = useSessionStore((s) => s.frozen);
  const privacyLocked = useSessionStore((s) => s.privacyLocked);
  const activeModule = useSessionStore((s) => s.activeModule);
  const tracking = useGestureStore((s) => s.tracking);
  const lastGesture = useGestureStore((s) => s.lastGesture);
  const gesturePhase = useGestureStore((s) => s.phase);
  const armedGesture = useGestureStore((s) => s.armedGesture);
  const panel = useShellStore((s) => s.panel);
  const togglePanel = useShellStore((s) => s.togglePanel);
  const openPanel = useShellStore((s) => s.openPanel);
  const openModuleApp = useShellStore((s) => s.openModuleApp);
  const expandedModule = useSceneStore((s) => s.expandedModule);
  const focusedModule = useSceneStore((s) => s.focusedModule);
  const collapseModule = useSceneStore((s) => s.collapseModule);
  const voiceStatus = useVoiceStore((s) => s.status);
  const micMuted = useVoiceStore((s) => s.micMuted);
  const aiHealth = useAiStore((s) => s.health);
  const aiConfig = useAiStore((s) => s.config);
  const aiLastError = useAiStore((s) => s.lastError);
  const agentsActive = useAgentOSStore((s) => Object.keys(s.sessions).length);
  const agentsPending = useAgentOSStore((s) => s.approvals.length);
  const commsMessages = useCommsStore((s) => s.messages);
  const commsEscalated = commsMessages.filter((m) => m.folder === "escalated").length;
  const commsUnread = commsMessages.filter((m) => m.status === "unread" || m.status === "draft-ready").length;
  const dash = useSettingsStore((s) => s.dashboard);
  const net = useNetworkStore();
  const battery = useBatteryStore();
  const [netOpen, setNetOpen] = useState(false);
  const [batOpen, setBatOpen] = useState(false);
  const [log, setLog] = useState<{ ts: number; source: string; action: string; ok: boolean; severity: string }[]>([]);

  useEffect(() => {
    if (stage !== "ready") return;
    void useAiStore.getState().fetchConfig(true);
    void useCommsStore.getState().refresh();
  }, [stage, authenticated]);

  useEffect(() => {
    if (stage !== "ready") return;
    return useNetworkStore.getState().startPolling(12_000);
  }, [stage]);

  useEffect(() => {
    if (stage !== "ready") return;
    return useBatteryStore.getState().startMonitoring();
  }, [stage]);

  useEffect(() => {
    if (!netOpen && !batOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setNetOpen(false);
        setBatOpen(false);
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && !target.closest(".hud-tl")) {
        setNetOpen(false);
        setBatOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [netOpen, batOpen]);

  useEffect(() => {
    const onAudit = (e: Event) => {
      const entry = (e as CustomEvent).detail as { ts: number; source: string; action: string; ok: boolean; severity: string };
      setLog((l) => [...l.slice(-6), entry]);
    };
    window.addEventListener("vyom:audit", onAudit);
    return () => window.removeEventListener("vyom:audit", onAudit);
  }, []);

  if (stage !== "ready") return null;

  const integrityText =
    integrity.state === "verified" ? `verified ${integrity.version}` : integrity.state === "dev" ? "dev build" : integrity.state === "pending" ? "checking…" : "FAILED";

  const aiText = aiConfig
    ? aiHealth === "ok"
      ? `AI · ${aiConfig.provider.toUpperCase()}`
      : aiHealth === "unavailable"
        ? "AI OFF"
        : "AI ERR"
    : aiHealth === "unavailable"
      ? "AI OFF"
      : "AI …";
  const aiTone: "default" | "ok" | "warn" | "critical" =
    aiHealth === "ok" ? "ok" : aiHealth === "degraded" ? "critical" : aiHealth === "unavailable" ? "warn" : "default";

  const netTone: "default" | "ok" | "warn" | "critical" = !net.online
    ? "critical"
    : net.quality === "fast" || net.quality === "good"
      ? "ok"
      : net.quality === "slow"
        ? "warn"
        : "default";

  const netText = !net.online
    ? "OFFLINE"
    : net.overallRttMs !== null
      ? `${net.overallRttMs} ms · ${net.quality.toUpperCase()}`
      : "CHECKING…";

  const batTone: "default" | "ok" | "warn" | "critical" = !battery.initialized || !battery.supported
    ? "default"
    : battery.healthLabel === "CRITICAL"
      ? "critical"
      : battery.healthLabel === "LOW"
        ? "warn"
        : "ok";

  const batText = !battery.initialized
    ? "PROBING…"
    : !battery.supported
      ? "N/A"
      : `${battery.healthPct ?? battery.chargePct ?? 0}% · ${battery.charging ? "CHG" : battery.healthLabel}`;

  return (
    <>
      {/* top-left: essential SYS indicator + backend NET latency + BAT health chip + optional telemetry */}
      {(dash.showSystemChip || dash.showLatencyChip !== false || dash.showBatteryChip !== false || dash.telemetryFpsGpu) && (
        <div className="hud hud-tl">
          <div className="hud-tl-row">
            {dash.showSystemChip && (
              <Chip label="SYS" value={privacyLocked ? "LOCKED" : frozen ? "FROZEN" : "READY"} tone={privacyLocked ? "critical" : "ok"} />
            )}
            {dash.showLatencyChip !== false && (
              <button
                type="button"
                className={`hud-chip hud-chip-btn ${netTone === "default" ? "" : `tone-${netTone}`}`}
                onClick={() => {
                  setBatOpen(false);
                  setNetOpen((v) => !v);
                }}
                aria-expanded={netOpen}
                aria-label={`NET ${netText}: Backend network latency breakdown`}
                title="Inspect backend service latency and connection speed"
              >
                <span className="hud-chip-label">NET</span>{" "}
                <span className="hud-chip-value">{netText}</span>
              </button>
            )}
            {dash.showBatteryChip !== false && (
              <button
                type="button"
                className={`hud-chip hud-chip-btn ${batTone === "default" ? "" : `tone-${batTone}`}`}
                onClick={() => {
                  setNetOpen(false);
                  setBatOpen((v) => !v);
                }}
                aria-expanded={batOpen}
                aria-label={`BAT ${batText}: Hardware battery health and power state`}
                title={battery.detail}
              >
                <span className="hud-chip-label">BAT</span>{" "}
                <span className="hud-chip-value">{batText}</span>
              </button>
            )}
          </div>
          {netOpen && dash.showLatencyChip !== false && (
            <div className="net-popover" role="region" aria-label="Backend Network Latency">
              <div className="net-popover-head">
                <span>BACKEND SPEED</span>
                <span className="net-popover-meta">
                  {net.connectionType ? `${net.connectionType}` : "HTTPS"}
                  {net.downlinkMbps !== null ? ` · ${net.downlinkMbps} Mbps` : ""}
                </span>
              </div>
              {net.services.map((svc) => (
                <div key={svc.id} className="net-row">
                  <span className="net-svc">{svc.label}</span>
                  <span className={`net-svc-val ${svc.ok ? (svc.rttMs !== null && svc.rttMs > 350 ? "warn" : "ok") : "err"}`}>
                    {svc.rttMs !== null ? `${svc.rttMs} ms` : svc.detail.toUpperCase()}
                  </span>
                </div>
              ))}
              {net.services.length === 0 && (
                <div className="net-row">
                  <span className="net-svc">Probing backend services…</span>
                </div>
              )}
              <div className="net-popover-actions">
                <button
                  type="button"
                  className="action-btn tiny"
                  disabled={net.measuring}
                  onClick={() => void net.measureNow()}
                >
                  {net.measuring ? "PROBING…" : "RE-TEST"}
                </button>
                <button
                  type="button"
                  className="action-btn tiny"
                  onClick={() => {
                    setNetOpen(false);
                    openPanel("diagnostics");
                  }}
                >
                  DIAGNOSTICS
                </button>
                <button
                  type="button"
                  className="action-btn tiny selected"
                  onClick={() => {
                    setNetOpen(false);
                    openPanel("phone");
                  }}
                >
                  PHONE ACCESS
                </button>
              </div>
            </div>
          )}
          {batOpen && dash.showBatteryChip !== false && (
            <div className="net-popover" role="region" aria-label="Hardware Battery Health">
              <div className="net-popover-head">
                <span>BATTERY HEALTH</span>
                <span className="net-popover-meta">
                  {battery.supported ? battery.healthLabel : "RESTRICTED"}
                </span>
              </div>
              <div className="net-row">
                <span className="net-svc">Health Index</span>
                <span className={`net-svc-val ${batTone === "critical" ? "err" : batTone === "warn" ? "warn" : "ok"}`}>
                  {battery.supported && battery.healthPct !== null ? `${battery.healthPct}%` : "N/A"}
                </span>
              </div>
              <div className="net-row">
                <span className="net-svc">Charge Level</span>
                <span className="net-svc-val">
                  {battery.supported && battery.chargePct !== null ? `${battery.chargePct}%` : "—"}
                </span>
              </div>
              <div className="net-row">
                <span className="net-svc">Power Source</span>
                <span className="net-svc-val">
                  {!battery.supported ? "Unavailable" : battery.charging ? "AC / Charging" : "Battery"}
                </span>
              </div>
              <div className="net-row">
                <span className="net-svc">{battery.charging ? "Time to Full" : "Remaining"}</span>
                <span className="net-svc-val">
                  {battery.charging
                    ? formatDurationSec(battery.chargingTimeSec)
                    : formatDurationSec(battery.dischargingTimeSec)}
                </span>
              </div>
              <div className="settings-hint">{battery.detail}</div>
              <div className="net-popover-actions">
                <button
                  type="button"
                  className="action-btn tiny"
                  onClick={() => void battery.refreshNow()}
                >
                  RE-READ
                </button>
                <button
                  type="button"
                  className="action-btn tiny selected"
                  onClick={() => {
                    setBatOpen(false);
                    openPanel("diagnostics");
                  }}
                >
                  DIAGNOSTICS
                </button>
              </div>
            </div>
          )}
          {dash.telemetryFpsGpu && (
            <>
              <Chip label="FPS" value={String(fps)} />
              <Chip label="TRACK" value={tracking.toUpperCase()} />
              <Chip label="GPU" value={formatGpuLabel(gpu)} />
            </>
          )}
        </div>
      )}

      {/* top-right: essential clock & date */}
      <div className="hud hud-tr">
        <div className="hud-clock">{now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</div>
        <div className="hud-date">{now.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })}</div>
      </div>

      {/* bottom-left: rolling system log (optional via Dashboard checkbox) */}
      {dash.telemetryLog && (
        <div className="hud hud-bl">
          {log.length === 0 && <div className="log-line dim">vyom ready</div>}
          {log.map((entry, i) => (
            <div key={i} className={`log-line sev-${entry.severity} ${entry.ok ? "" : "err"}`}>
              <span className="log-src">{entry.source}</span> {entry.action}
            </div>
          ))}
        </div>
      )}

      {/* bottom-right: optional gesture, voice, comms & security chips */}
      {(dash.telemetryGestureVoice || dash.telemetrySecurityChips || (dash.chipCommsAlert && (commsUnread > 0 || commsEscalated > 0))) && (
        <div className="hud hud-br">
          {dash.telemetryGestureVoice && (
            <>
              <Chip
                label="GESTURE"
                value={lastGesture ? `${lastGesture.name} · ${Math.round(lastGesture.confidence * 100)}%` : "—"}
              />
              <Chip
                label="VOICE"
                value={micMuted ? "MUTED" : voiceStatus === "off" || voiceStatus === "unavailable" ? voiceStatus.toUpperCase() : voiceStatus === "idle" ? "ARMED" : voiceStatus.toUpperCase()}
                tone={micMuted ? "warn" : voiceStatus === "listening" || voiceStatus === "speaking" ? "ok" : voiceStatus === "unavailable" ? "warn" : "default"}
              />
              <Chip label="AI" value={aiText} tone={aiTone} />
              {activeModule && <Chip label="MODULE" value={activeModule.toUpperCase()} />}
            </>
          )}
          {dash.telemetrySecurityChips && (
            <>
              <Chip label="VAULT" value={vaultUnlocked ? "UNLOCKED" : "LOCKED"} tone={vaultUnlocked ? "ok" : "warn"} />
              <Chip label="INTEGRITY" value={integrityText} tone={integrity.state === "verified" || integrity.state === "dev" ? "ok" : "critical"} />
              <Chip label="SESSION" value={authenticated ? "PASSKEY" : "LOCAL"} tone={authenticated ? "ok" : "default"} />
              <PrivacyIndicator />
            </>
          )}
          {agentsActive > 0 && dash.dockAgents && (
            <Chip
              label="AGENTS"
              value={`${agentsActive}${agentsPending > 0 ? ` · ${agentsPending} OK` : ""}`}
              tone={agentsPending > 0 ? "warn" : "ok"}
            />
          )}
          {dash.chipCommsAlert && (commsUnread > 0 || commsEscalated > 0) && (
            <Chip
              label="COMMS"
              value={`${commsUnread} IN${commsEscalated > 0 ? ` · ${commsEscalated} ESC` : ""}`}
              tone={commsEscalated > 0 ? "warn" : "ok"}
            />
          )}
          {dash.telemetryGestureVoice && aiHealth === "degraded" && aiLastError && (
            <Chip label="AI ERR" value={aiLastError.slice(0, 24)} tone="critical" />
          )}
        </div>
      )}

      {/* bottom-center: focused card pill + essential compact action bar */}
      <div className="hud hud-bc">
        {(focusedModule || expandedModule) && (() => {
          const activeId = focusedModule ?? expandedModule!;
          const mod = MODULES.find((m) => m.id === activeId);
          return mod ? (
            <div className="focus-chip" role="status">
              <span className="focus-chip-title">{mod.name.toUpperCase()}</span>
              <span className="focus-chip-sub">{mod.work}</span>
              <button
                type="button"
                className="action-btn tiny selected"
                onClick={() => {
                  if (mod.panel === "module-app") openModuleApp(mod.id);
                  else if (mod.panel !== "none") openPanel(mod.panel);
                }}
              >
                OPEN APP
              </button>
              <button type="button" className="action-btn tiny" onClick={() => collapseModule()}>
                BACK
              </button>
            </div>
          ) : null;
        })()}
        {gesturePhase === "armed" && (
          <div className="armed-chip" role="status">
            <span className="armed-dot" />
            {armedGesture === "fist" ? "HOLD FIST TO LOCK" : "CIRCLE AGAIN TO OPEN"}
          </div>
        )}
        <nav className="action-bar" aria-label="VYOM OS Dock">
          {/* Core essential basics always shown */}
          <button
            type="button"
            className={`action-btn ${panel === "assistant" ? "selected" : ""}`}
            aria-pressed={panel === "assistant"}
            aria-label="AI: Open Personal AI Assistant"
            onClick={() => togglePanel("assistant")}
            title="Personal AI Assistant"
          >
            AI
          </button>
          <button
            type="button"
            className={`action-btn ${panel === "comms" ? "selected" : ""} ${commsEscalated > 0 ? "live" : ""}`}
            aria-pressed={panel === "comms"}
            aria-label="COMMS: Open Calls, Messages and AI Receptionist"
            onClick={() => togglePanel("comms")}
            title="Calls, Messages & AI Receptionist"
          >
            COMMS{commsEscalated > 0 ? ` (${commsEscalated})` : ""}
          </button>
          <button
            type="button"
            className={`action-btn ${panel === "launcher" ? "selected" : ""}`}
            aria-pressed={panel === "launcher"}
            aria-label="APPS: Open All Applications and Glass Cards"
            onClick={() => togglePanel("launcher")}
            title="All Applications & Glass Cards"
          >
            APPS
          </button>
          <button
            type="button"
            className={`action-btn ${panel === "dashboard" ? "selected" : ""}`}
            aria-pressed={panel === "dashboard"}
            aria-label="DASHBOARD: Customize Home Widgets"
            onClick={() => togglePanel("dashboard")}
            title="Customize Home widgets & controls (grouped checkboxes)"
          >
            DASHBOARD
          </button>

          {/* Optional controls toggled from Dashboard checkboxes */}
          {dash.dockPersonal && (
            <button
              type="button"
              className={`action-btn ${panel === "personal" ? "selected" : ""}`}
              onClick={() => togglePanel("personal")}
              title="Personal OS (Tasks, Notes, Reminders)"
            >
              HOME
            </button>
          )}
          {dash.dockMemory && (
            <button
              type="button"
              className={`action-btn ${panel === "memory" ? "selected" : ""}`}
              onClick={() => togglePanel("memory")}
              title="Memory & Knowledge Vault"
            >
              MEM
            </button>
          )}
          {dash.dockWorkspaces && (
            <button
              type="button"
              className={`action-btn ${panel === "workspaces" ? "selected" : ""}`}
              onClick={() => togglePanel("workspaces")}
              title="Spatial Workspaces"
            >
              SPACES
            </button>
          )}
          {dash.dockDeveloper && (
            <button
              type="button"
              className={`action-btn ${panel === "developer" ? "selected" : ""}`}
              onClick={() => togglePanel("developer")}
              title="Developer OS"
            >
              DEV
            </button>
          )}
          {dash.dockAppsManager && (
            <button
              type="button"
              className={`action-btn ${panel === "apps" ? "selected" : ""}`}
              onClick={() => togglePanel("apps")}
              title="Application Ecosystem & Grants"
            >
              PKG
            </button>
          )}
          {dash.dockAgents && (
            <button
              type="button"
              className={`action-btn ${panel === "agents" ? "selected" : ""} ${agentsActive > 0 ? "live" : ""}`}
              onClick={() => togglePanel("agents")}
              title="Agents"
            >
              AGENTS
            </button>
          )}
          {dash.dockVision && (
            <button
              type="button"
              className={`action-btn ${panel === "vision" ? "selected" : ""}`}
              onClick={() => togglePanel("vision")}
              title="Vision & Multimodal"
            >
              VISION
            </button>
          )}
          {dash.dockXr && (
            <button
              type="button"
              className={`action-btn ${panel === "xr" ? "selected" : ""}`}
              onClick={() => togglePanel("xr")}
              title="XR & Spatial Interface"
            >
              XR
            </button>
          )}
          {dash.dockMesh && (
            <button
              type="button"
              className={`action-btn ${panel === "distributed" ? "selected" : ""}`}
              onClick={() => togglePanel("distributed")}
              title="Distributed Mesh"
            >
              MESH
            </button>
          )}
          {dash.dockEnterprise && (
            <button
              type="button"
              className={`action-btn ${panel === "enterprise" ? "selected" : ""}`}
              onClick={() => togglePanel("enterprise")}
              title="Enterprise & Organization"
            >
              ORG
            </button>
          )}
          {dash.dockAutonomy && (
            <button
              type="button"
              className={`action-btn ${panel === "autonomy" ? "selected" : ""}`}
              onClick={() => togglePanel("autonomy")}
              title="Autonomous Intelligence"
            >
              AUTO
            </button>
          )}
          {dash.dockCyber && (
            <button
              type="button"
              className={`action-btn ${panel === "cyber" ? "selected" : ""}`}
              onClick={() => togglePanel("cyber")}
              title="Cybersecurity Operations"
            >
              CYBER
            </button>
          )}
          {dash.dockSoc && (
            <button
              type="button"
              className={`action-btn ${panel === "soc" ? "selected" : ""}`}
              onClick={() => togglePanel("soc")}
              title="SOC Command Center"
            >
              SOC
            </button>
          )}
          {dash.dockDfir && (
            <button
              type="button"
              className={`action-btn ${panel === "dfir" ? "selected" : ""}`}
              onClick={() => togglePanel("dfir")}
              title="DFIR Case Workspace"
            >
              DFIR
            </button>
          )}
          {dash.dockIntel && (
            <button
              type="button"
              className={`action-btn ${panel === "threat-intel" ? "selected" : ""}`}
              onClick={() => togglePanel("threat-intel")}
              title="Threat Intelligence"
            >
              INTEL
            </button>
          )}
          {dash.dockSecurity && (
            <button
              type="button"
              className={`action-btn ${panel === "security" ? "selected" : ""}`}
              onClick={() => togglePanel("security")}
              title="Security Command Center"
            >
              SEC
            </button>
          )}
          {dash.dockDiagnostics && (
            <button
              type="button"
              className={`action-btn ${panel === "diagnostics" ? "selected" : ""}`}
              aria-pressed={panel === "diagnostics"}
              aria-label="DIAG: Open System Diagnostics"
              onClick={() => togglePanel("diagnostics")}
              title="System Diagnostics (CPU, Memory, Processes)"
            >
              DIAG
            </button>
          )}

          <button
            type="button"
            className={`action-btn ${panel === "phone" ? "selected" : ""}`}
            aria-pressed={panel === "phone"}
            aria-label="PHONE: Open Phone Access, QR Code and App Install"
            onClick={() => togglePanel("phone")}
            title="Phone Access, QR Code & Install App"
          >
            PHONE
          </button>
          <button
            type="button"
            className={`action-btn ${panel === "settings" ? "selected" : ""}`}
            aria-pressed={panel === "settings"}
            aria-label="SET: Open Settings"
            onClick={() => togglePanel("settings")}
            title="Settings (S)"
          >
            SET
          </button>
          <button
            type="button"
            className={`action-btn voice-btn ${voiceStatus === "listening" || voiceStatus === "processing" ? "live" : ""} ${micMuted ? "muted" : ""}`}
            aria-pressed={voiceStatus === "listening" || voiceStatus === "processing"}
            aria-label={
              micMuted
                ? "MIC OFF: Unmute microphone"
                : voiceStatus === "listening" || voiceStatus === "processing"
                  ? "LIVE: Stop listening and transcribe"
                  : "MIC: Activate microphone"
            }
            onClick={() => void voiceManager.toggleMic()}
            title={micMuted ? "Unmute microphone" : "Push to talk"}
          >
            {micMuted ? "MIC OFF" : voiceStatus === "listening" || voiceStatus === "processing" ? "LIVE" : "MIC"}
          </button>
        </nav>
      </div>
      <FloatingCompanion />
    </>
  );
}
