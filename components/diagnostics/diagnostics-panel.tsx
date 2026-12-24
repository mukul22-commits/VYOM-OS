"use client";

/* System Diagnostics Panel — centralized view of real-time WebGL performance
   metrics (visual arc gauges for frame rate and GPU memory pressure), host &
   process CPU utilization, memory usage, hardware battery health, event-loop
   lag, network latency, background process health, and live System Logs. */

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  BatteryCharging,
  Cpu,
  Download,
  Gauge,
  HardDrive,
  Network,
  Pause,
  Play,
  RefreshCw,
  ScrollText,
  Server,
  Trash2,
  X,
} from "lucide-react";
import { useShellStore } from "@/stores/shell";
import { useDiagnosticsStore, type SystemLogEntry } from "@/stores/diagnostics";
import { useNetworkStore } from "@/stores/network";
import { useBatteryStore } from "@/stores/battery";
import { formatDurationSec } from "@/core/platform/battery";
import type { HealthTone } from "@/core/diagnostics/metrics";
import type { Severity } from "@/core/security/audit-log";

type DiagTab = "overview" | "logs";
type LogScopeFilter = "all" | "client" | "server";
type LogSeverityFilter = "all" | Severity;

function formatUptime(totalSec: number): string {
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function formatLogTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  const ms = String(d.getMilliseconds()).padStart(3, "0");
  return `${hh}:${mm}:${ss}.${ms}`;
}

function Sparkline({
  values,
  stroke,
  label,
  max = 100,
}: {
  values: number[];
  stroke: string;
  label: string;
  max?: number;
}) {
  const w = 220;
  const h = 42;
  const pts = values.length >= 2 ? values : [0, values[0] ?? 0];
  const upper = Math.max(max, ...pts, 1);
  const coords = pts.map((v, i) => {
    const x = (i / Math.max(1, pts.length - 1)) * w;
    const y = h - 4 - (Math.min(upper, Math.max(0, v)) / upper) * (h - 8);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return (
    <svg
      className="diag-sparkline"
      viewBox={`0 0 ${w} ${h}`}
      role="img"
      aria-label={`${label} history sparkline`}
    >
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={coords.join(" ")}
      />
    </svg>
  );
}

function TelemetryGauge({
  label,
  valueText,
  unit,
  sublabel,
  pct,
  tone,
}: {
  label: string;
  valueText: string;
  unit: string;
  sublabel: string;
  pct: number;
  tone: "ok" | "warn" | "err" | "idle";
}) {
  const clamped = Math.max(0, Math.min(100, pct));
  const r = 42;
  const cx = 60;
  const cy = 58;
  const startAngle = -210;
  const sweepAngle = 240;
  const endAngle = startAngle + (sweepAngle * clamped) / 100;

  const polar = (deg: number) => {
    const rad = (deg * Math.PI) / 180;
    return {
      x: cx + r * Math.cos(rad),
      y: cy + r * Math.sin(rad),
    };
  };

  const arcPath = (fromDeg: number, toDeg: number) => {
    const a = polar(fromDeg);
    const b = polar(toDeg);
    const largeArc = Math.abs(toDeg - fromDeg) > 180 ? 1 : 0;
    return `M ${a.x.toFixed(2)} ${a.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${b.x.toFixed(2)} ${b.y.toFixed(2)}`;
  };

  const strokeColor =
    tone === "err"
      ? "#ff5d73"
      : tone === "warn"
        ? "#ffbd4a"
        : tone === "idle"
          ? "#6f86b8"
          : "#5ee0ff";

  return (
    <div className="diag-gauge-card" role="group" aria-label={label}>
      <svg className="diag-gauge-svg" viewBox="0 0 120 96" role="img" aria-label={`${label}: ${valueText} ${unit}`}>
        <path
          d={arcPath(startAngle, startAngle + sweepAngle)}
          fill="none"
          stroke="rgba(122, 162, 255, 0.16)"
          strokeWidth="8"
          strokeLinecap="round"
        />
        {clamped > 0 && (
          <path
            d={arcPath(startAngle, endAngle)}
            fill="none"
            stroke={strokeColor}
            strokeWidth="8"
            strokeLinecap="round"
          />
        )}
        <text
          x={cx}
          y={cy - 2}
          textAnchor="middle"
          className="diag-gauge-val tabular-nums"
          fill="#e6f0ff"
        >
          {valueText}
        </text>
        <text
          x={cx}
          y={cy + 14}
          textAnchor="middle"
          className="diag-gauge-unit"
          fill="#8ea6cc"
        >
          {unit}
        </text>
      </svg>
      <div className="diag-gauge-title">{label}</div>
      <div className="settings-hint">{sublabel}</div>
    </div>
  );
}

function MeterBar({ label, pct, tone }: { label: string; pct: number; tone: "ok" | "warn" | "err" }) {
  const clamped = Math.max(0, Math.min(100, pct));
  return (
    <div
      className="diag-meter-track"
      role="progressbar"
      aria-label={label}
      aria-valuenow={Math.round(clamped)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div className={`diag-meter-fill ${tone}`} style={{ width: `${clamped}%` }} />
    </div>
  );
}

function toneForPct(pct: number): "ok" | "warn" | "err" {
  if (pct >= 85) return "err";
  if (pct >= 65) return "warn";
  return "ok";
}

function statusLabel(tone: HealthTone): string {
  switch (tone) {
    case "healthy":
      return "Healthy";
    case "degraded":
      return "Degraded";
    case "offline":
      return "Offline";
    default:
      return "Standby";
  }
}

export function DiagnosticsPanel() {
  const closePanel = useShellStore((s) => s.closePanel);
  const openPanel = useShellStore((s) => s.openPanel);
  const diag = useDiagnosticsStore();
  const net = useNetworkStore();
  const battery = useBatteryStore();

  const [activeTab, setActiveTab] = useState<DiagTab>("overview");
  const [scopeFilter, setScopeFilter] = useState<LogScopeFilter>("all");
  const [severityFilter, setSeverityFilter] = useState<LogSeverityFilter>("all");
  const [logQuery, setLogQuery] = useState("");
  const [autoScroll, setAutoScroll] = useState(true);
  const logViewportRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const stopDiag = diag.startPolling(2_000);
    const stopBat = battery.startMonitoring();
    const stopLogs = diag.startLogStream();
    return () => {
      stopDiag();
      stopBat();
      stopLogs();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const combinedLogs = useMemo<SystemLogEntry[]>(() => {
    const merged = [...diag.clientLogs, ...diag.serverLogs];
    merged.sort((a, b) => a.ts - b.ts);
    return merged;
  }, [diag.clientLogs, diag.serverLogs]);

  const filteredLogs = useMemo<SystemLogEntry[]>(() => {
    const q = logQuery.trim().toLowerCase();
    return combinedLogs.filter((entry) => {
      if (scopeFilter !== "all" && entry.scope !== scopeFilter) return false;
      if (severityFilter !== "all" && entry.severity !== severityFilter) return false;
      if (q) {
        const hay = `${entry.source} ${entry.action} ${entry.detail ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [combinedLogs, scopeFilter, severityFilter, logQuery]);

  useEffect(() => {
    if (activeTab !== "logs" || !autoScroll) return;
    const el = logViewportRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [activeTab, autoScroll, filteredLogs.length]);

  const exportLogsJson = () => {
    const payload = JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        scopeFilter,
        severityFilter,
        total: filteredLogs.length,
        logs: filteredLogs,
      },
      null,
      2
    );
    const blob = new Blob([payload], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `vyom-system-logs-${Date.now()}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const cpuPct = diag.server?.cpu.hostUtilizationPct ?? 0;
  const procCpuPct = diag.server?.cpu.processUtilizationPct ?? 0;
  const memPct = diag.server?.memory.hostUsedPct ?? 0;
  const wgl = diag.client.webgl;
  const fpsPct = wgl.available
    ? Math.min(100, Math.round((wgl.fps / Math.max(1, wgl.targetFps)) * 100))
    : 0;
  const fpsTone: "ok" | "warn" | "err" | "idle" = !wgl.available
    ? "err"
    : wgl.fps === 0
      ? "idle"
      : wgl.fps < 24
        ? "err"
        : wgl.fps < 45
          ? "warn"
          : "ok";
  const gpuTone: "ok" | "warn" | "err" | "idle" = !wgl.available
    ? "err"
    : wgl.gpuMemoryPressurePct >= 85
      ? "err"
      : wgl.gpuMemoryPressurePct >= 65
        ? "warn"
        : "ok";

  const allProcesses = [...(diag.server?.processes ?? []), ...diag.clientProcesses];
  const degradedCount = allProcesses.filter((p) => p.status === "degraded" || p.status === "offline").length;
  const criticalLogCount = combinedLogs.filter((l) => l.severity === "critical").length;

  return (
    <div
      className="modal settings-modal vyom-wide-modal"
      role="dialog"
      aria-modal="true"
      aria-label="System Diagnostics"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="modal-title">
        <Activity size={16} />
        <span>System Diagnostics</span>
        <span className="vyom-meta-inline">
          {diag.server ? `Up ${formatUptime(diag.server.uptimeSec)} · ${diag.server.platform}` : "Connecting telemetry…"}
        </span>
        <button type="button" className="modal-close" onClick={closePanel} aria-label="Close">
          <X size={14} />
        </button>
      </div>

      <div className="vyom-toolbar">
        <div className="settings-hint">
          {degradedCount === 0
            ? `All ${allProcesses.length} background services operating normally`
            : `${degradedCount} subsystem(s) require attention`}
          {diag.lastUpdatedAt ? ` · Updated ${new Date(diag.lastUpdatedAt).toLocaleTimeString()}` : ""}
        </div>
        <div className="vyom-btn-row">
          <button
            type="button"
            className={`action-btn tiny ${diag.livePolling ? "selected" : ""}`}
            onClick={() => diag.setLivePolling(!diag.livePolling)}
          >
            {diag.livePolling ? <Pause size={12} /> : <Play size={12} />}
            {diag.livePolling ? "LIVE 2S" : "PAUSED"}
          </button>
          <button
            type="button"
            className="action-btn tiny"
            disabled={diag.loading || diag.logsLoading}
            onClick={() => {
              void diag.refreshNow();
              void diag.fetchLogs();
              void net.measureNow();
              void battery.refreshNow();
            }}
          >
            <RefreshCw size={12} /> {diag.loading || diag.logsLoading ? "SAMPLING…" : "REFRESH"}
          </button>
        </div>
      </div>

      <div className="diag-tabs" role="tablist" aria-label="Diagnostics sections">
        <button
          type="button"
          id="diag-tab-overview"
          role="tab"
          aria-selected={activeTab === "overview"}
          aria-controls="diag-panel-overview"
          className={`diag-tab ${activeTab === "overview" ? "active" : ""}`}
          onClick={() => setActiveTab("overview")}
        >
          <Gauge size={13} />
          <span>Overview</span>
        </button>
        <button
          type="button"
          id="diag-tab-logs"
          role="tab"
          aria-selected={activeTab === "logs"}
          aria-controls="diag-panel-logs"
          className={`diag-tab ${activeTab === "logs" ? "active" : ""}`}
          onClick={() => {
            setActiveTab("logs");
            void diag.fetchLogs();
          }}
        >
          <ScrollText size={13} />
          <span>System Logs</span>
          <span className="diag-tab-count tabular-nums">{combinedLogs.length}</span>
          {criticalLogCount > 0 && (
            <span className="diag-tab-alert tabular-nums" aria-label={`${criticalLogCount} critical log entries`}>
              {criticalLogCount}
            </span>
          )}
        </button>
      </div>

      {diag.error && <div className="vault-error" role="alert">{diag.error}</div>}

      {activeTab === "overview" && (
        <div
          id="diag-panel-overview"
          role="tabpanel"
          aria-labelledby="diag-tab-overview"
          className="vyom-chat-scroll diag-tabpanel"
          style={{ maxHeight: "62vh" }}
          tabIndex={0}
        >
          <section className="personal-card" style={{ marginBottom: 10 }} aria-label="Real-Time WebGL Telemetry">
            <div className="diag-card-head" style={{ marginBottom: 8 }}>
              <span className="personal-card-title" style={{ display: "inline-flex", alignItems: "center", gap: 6, margin: 0 }}>
                <Gauge size={14} /> Real-Time 3D WebGL &amp; GPU Telemetry
              </span>
              <span className="diag-kv-val">
                {wgl.available ? `${wgl.version} · ${wgl.lastEvent ?? "Active"}` : wgl.version}
              </span>
            </div>

            <div className="diag-gauges-row">
              <TelemetryGauge
                label="Frame Rate"
                valueText={wgl.available ? String(wgl.fps) : "0"}
                unit={`FPS / ${wgl.targetFps}`}
                sublabel={
                  !wgl.available
                    ? "WebGL context unavailable"
                    : wgl.fps === 0
                      ? "Demand idle (0 ms active)"
                      : `${wgl.frameTimeMs} ms/frame · ${wgl.frameBudgetPct}% budget`
                }
                pct={fpsPct}
                tone={fpsTone}
              />
              <TelemetryGauge
                label="GPU Memory Pressure"
                valueText={wgl.available ? `${wgl.gpuMemoryPressurePct}%` : "N/A"}
                unit={wgl.available ? `${wgl.gpuMemoryEstimateMb} MB est.` : "Offline"}
                sublabel={`${wgl.textures} tex · ${wgl.geometries} geom · ${wgl.programs} shaders`}
                pct={wgl.available ? wgl.gpuMemoryPressurePct : 0}
                tone={gpuTone}
              />
            </div>

            <div className="diag-grid" style={{ marginTop: 8 }}>
              <div>
                <div className="settings-hint" style={{ marginBottom: 4 }}>FPS History</div>
                <Sparkline values={diag.fpsHistory} stroke="#5ee0ff" label="WebGL FPS" max={60} />
              </div>
              <div>
                <div className="settings-hint" style={{ marginBottom: 4 }}>GPU Pressure History</div>
                <Sparkline values={diag.gpuPressureHistory} stroke="#ffbd4a" label="GPU memory pressure" max={100} />
              </div>
            </div>

            <div className="diag-net-strip" style={{ marginTop: 8 }}>
              <div className="diag-net-cell">
                <span className="diag-net-label">Draw Calls</span>
                <strong>{wgl.drawCalls}</strong>
              </div>
              <div className="diag-net-cell">
                <span className="diag-net-label">Triangles</span>
                <strong>{wgl.triangles.toLocaleString()}</strong>
              </div>
              <div className="diag-net-cell">
                <span className="diag-net-label">Renderer</span>
                <strong>{diag.client.gpuName.slice(0, 22)}</strong>
              </div>
              <div className="diag-net-cell">
                <span className="diag-net-label">Context Losses</span>
                <strong className={wgl.contextLostCount > 0 ? "err" : "ok"}>{wgl.contextLostCount}</strong>
              </div>
            </div>
          </section>

          <div className="diag-grid">
            <section className="personal-card diag-card" aria-label="CPU Utilization">
              <div className="diag-card-head">
                <span className="personal-card-title" style={{ display: "inline-flex", alignItems: "center", gap: 6, margin: 0 }}>
                  <Cpu size={14} /> CPU Utilization
                </span>
                <span className="diag-big-metric">{cpuPct.toFixed(1)}%</span>
              </div>
              <MeterBar label="CPU utilization" pct={cpuPct} tone={toneForPct(cpuPct)} />
              <Sparkline values={diag.cpuHistory} stroke="#5ee0ff" label="CPU utilization" max={100} />
              <div className="diag-kv-list">
                <div className="diag-kv">
                  <span>App Process CPU</span>
                  <strong>{procCpuPct.toFixed(1)}%</strong>
                </div>
                <div className="diag-kv">
                  <span>Host / Client Cores</span>
                  <strong>{diag.server?.cpu.coreCount ?? "—"} server · {diag.client.logicalCores} client</strong>
                </div>
                <div className="diag-kv">
                  <span>Load Average (1m / 5m / 15m)</span>
                  <strong>
                    {diag.server
                      ? `${diag.server.cpu.loadAvg1m} / ${diag.server.cpu.loadAvg5m} / ${diag.server.cpu.loadAvg15m}`
                      : "—"}
                  </strong>
                </div>
                <div className="diag-kv">
                  <span>Event Loop Lag</span>
                  <strong>{diag.server ? `${diag.server.eventLoopLagMs} ms` : "—"}</strong>
                </div>
              </div>
            </section>

            <section className="personal-card diag-card" aria-label="Memory Usage">
              <div className="diag-card-head">
                <span className="personal-card-title" style={{ display: "inline-flex", alignItems: "center", gap: 6, margin: 0 }}>
                  <HardDrive size={14} /> Memory Usage
                </span>
                <span className="diag-big-metric">{memPct.toFixed(1)}%</span>
              </div>
              <MeterBar label="Memory usage" pct={memPct} tone={toneForPct(memPct)} />
              <Sparkline values={diag.memoryHistory} stroke="#7ee787" label="Memory utilization" max={100} />
              <div className="diag-kv-list">
                <div className="diag-kv">
                  <span>Host RAM (Used / Total)</span>
                  <strong>
                    {diag.server
                      ? `${diag.server.memory.hostUsedMb} / ${diag.server.memory.hostTotalMb} MB`
                      : "—"}
                  </strong>
                </div>
                <div className="diag-kv">
                  <span>Server RSS / Heap</span>
                  <strong>
                    {diag.server
                      ? `${diag.server.memory.processRssMb} MB RSS · ${diag.server.memory.processHeapUsedMb}/${diag.server.memory.processHeapTotalMb} MB`
                      : "—"}
                  </strong>
                </div>
                <div className="diag-kv">
                  <span>Client JS Heap</span>
                  <strong>
                    {diag.client.jsHeapUsedMb !== null
                      ? `${diag.client.jsHeapUsedMb} / ${diag.client.jsHeapLimitMb} MB`
                      : diag.client.deviceMemoryGb !== null
                        ? `~${diag.client.deviceMemoryGb} GB device RAM`
                        : "Browser-managed"}
                  </strong>
                </div>
                <div className="diag-kv">
                  <span>WebGL Frame Pacing</span>
                  <strong>{wgl.available ? `${wgl.fps} FPS (${wgl.frameTimeMs} ms)` : "Offline"}</strong>
                </div>
              </div>
            </section>
          </div>

          <section className="personal-card" style={{ marginTop: 10 }} aria-label="Hardware Battery Monitor">
            <div className="diag-card-head">
              <span className="personal-card-title" style={{ display: "inline-flex", alignItems: "center", gap: 6, margin: 0 }}>
                <BatteryCharging size={14} /> Hardware Battery &amp; Power State
              </span>
              <span className="diag-kv-val">
                {battery.supported && battery.healthPct !== null
                  ? `${battery.healthPct}% · ${battery.healthLabel}`
                  : battery.healthLabel}
              </span>
            </div>
            {battery.supported && battery.chargePct !== null && (
              <div style={{ marginTop: 6 }}>
                <MeterBar
                  label="Battery health percentage"
                  pct={battery.healthPct ?? battery.chargePct}
                  tone={battery.healthLabel === "CRITICAL" ? "err" : battery.healthLabel === "LOW" ? "warn" : "ok"}
                />
              </div>
            )}
            <div className="diag-net-strip">
              <div className="diag-net-cell">
                <span className="diag-net-label">Charge Level</span>
                <strong>{battery.chargePct !== null ? `${battery.chargePct}%` : "N/A"}</strong>
              </div>
              <div className="diag-net-cell">
                <span className="diag-net-label">Source</span>
                <strong>{battery.charging ? "AC Charging" : battery.supported ? "Battery" : "Restricted"}</strong>
              </div>
              <div className="diag-net-cell">
                <span className="diag-net-label">{battery.charging ? "To Full" : "Remaining"}</span>
                <strong>
                  {formatDurationSec(battery.charging ? battery.chargingTimeSec : battery.dischargingTimeSec)}
                </strong>
              </div>
              <div className="diag-net-cell">
                <span className="diag-net-label">Drain Rate</span>
                <strong>{battery.drainRatePctPerHour !== null ? `${battery.drainRatePctPerHour}%/h` : "—"}</strong>
              </div>
            </div>
            <div className="settings-hint" style={{ marginTop: 6 }}>{battery.detail}</div>
          </section>

          <section className="personal-card" style={{ marginTop: 10 }} aria-label="Network Latency Breakdown">
            <div className="diag-card-head">
              <span className="personal-card-title" style={{ display: "inline-flex", alignItems: "center", gap: 6, margin: 0 }}>
                <Network size={14} /> Network Speed &amp; Backend Links
              </span>
              <span className="diag-kv-val">
                {!net.online
                  ? "Offline"
                  : net.overallRttMs !== null
                    ? `${net.overallRttMs} ms · ${net.quality.toUpperCase()}`
                    : "Measuring…"}
              </span>
            </div>
            <div className="diag-net-strip">
              {net.services.map((svc) => (
                <div key={svc.id} className="diag-net-cell">
                  <span className="diag-net-label">{svc.label}</span>
                  <strong className={svc.ok ? (svc.rttMs !== null && svc.rttMs > 350 ? "warn" : "ok") : "err"}>
                    {svc.rttMs !== null ? `${svc.rttMs} ms` : svc.detail}
                  </strong>
                </div>
              ))}
              {net.services.length === 0 && (
                <div className="settings-hint">Probing backend services…</div>
              )}
            </div>
          </section>

          <section className="personal-card" style={{ marginTop: 10 }} aria-label="Background Process Health">
            <div className="diag-card-head" style={{ marginBottom: 6 }}>
              <span className="personal-card-title" style={{ display: "inline-flex", alignItems: "center", gap: 6, margin: 0 }}>
                <Server size={14} /> Background Process Health ({allProcesses.length})
              </span>
              <span className="settings-hint">
                {diag.server ? `${diag.server.activeHandlesEstimate} active server handles` : "Collecting…"}
              </span>
            </div>
            <div className="diag-proc-list">
              {allProcesses.map((proc) => (
                <div key={proc.id} className="diag-proc-row">
                  <span className={`diag-dot ${proc.status}`} aria-hidden="true" />
                  <div className="diag-proc-main">
                    <div className="diag-proc-name">
                      {proc.name}
                      <span className="diag-proc-scope"> · {proc.scope === "server" ? "Server" : "Client"}</span>
                    </div>
                    <div className="settings-hint">{proc.detail}</div>
                  </div>
                  <div className="diag-proc-right">
                    <span className={`diag-proc-status ${proc.status}`}>{statusLabel(proc.status)}</span>
                    {proc.metric && <span className="diag-proc-metric">{proc.metric}</span>}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {activeTab === "logs" && (
        <div
          id="diag-panel-logs"
          role="tabpanel"
          aria-labelledby="diag-tab-logs"
          className="diag-logs-wrap diag-tabpanel"
        >
          <div className="diag-log-toolbar">
            <div className="diag-filter-group" role="group" aria-label="Log source scope">
              {(["all", "client", "server"] as const).map((scope) => (
                <button
                  key={scope}
                  type="button"
                  className={`action-btn tiny ${scopeFilter === scope ? "selected" : ""}`}
                  onClick={() => setScopeFilter(scope)}
                >
                  {scope.toUpperCase()}
                </button>
              ))}
            </div>

            <div className="diag-filter-group" role="group" aria-label="Log severity filter">
              {(["all", "info", "warn", "critical"] as const).map((sev) => (
                <button
                  key={sev}
                  type="button"
                  className={`action-btn tiny ${severityFilter === sev ? "selected" : ""}`}
                  onClick={() => setSeverityFilter(sev)}
                >
                  {sev.toUpperCase()}
                </button>
              ))}
            </div>

            <input
              type="search"
              className="personal-input diag-log-search"
              placeholder="Filter source, action, or detail…"
              aria-label="Filter system logs"
              value={logQuery}
              onChange={(e) => setLogQuery(e.target.value)}
            />
          </div>

          <div className="diag-log-meta-bar">
            <span className="settings-hint tabular-nums">
              Showing {filteredLogs.length} of {combinedLogs.length} · {diag.clientLogs.length} client · {diag.serverLogs.length} server
              {diag.logsAuthRequired ? " · Server audit trail requires signed-in session" : ""}
            </span>
            <div className="vyom-btn-row">
              <button
                type="button"
                className={`action-btn tiny ${autoScroll ? "selected" : ""}`}
                onClick={() => setAutoScroll((v) => !v)}
              >
                {autoScroll ? "AUTO-SCROLL ON" : "AUTO-SCROLL OFF"}
              </button>
              <button
                type="button"
                className="action-btn tiny"
                onClick={exportLogsJson}
                disabled={filteredLogs.length === 0}
              >
                <Download size={12} /> EXPORT
              </button>
              <button
                type="button"
                className="action-btn tiny"
                onClick={diag.clearClientLogs}
                disabled={diag.clientLogs.length === 0}
                title="Clears local view buffer only; tamper-evident vault log is preserved"
              >
                <Trash2 size={12} /> CLEAR VIEW
              </button>
            </div>
          </div>

          {diag.logsError && <div className="vault-error" role="alert">{diag.logsError}</div>}

          <div
            ref={logViewportRef}
            className="diag-log-list"
            role="log"
            aria-live="polite"
            aria-label="Real-time system logs"
            tabIndex={0}
          >
            {filteredLogs.length === 0 ? (
              <div className="diag-log-empty">
                {combinedLogs.length === 0
                  ? diag.logsAuthRequired
                    ? "Listening for live client events. Sign in to stream server audit entries."
                    : "Listening for live client and server events…"
                  : "No log entries match the active filters."}
              </div>
            ) : (
              filteredLogs.map((entry) => (
                <div key={entry.id} className={`diag-log-row sev-${entry.severity}`}>
                  <span className="diag-log-ts tabular-nums">{formatLogTime(entry.ts)}</span>
                  <span className={`diag-log-sev ${entry.severity}`}>{entry.severity.toUpperCase()}</span>
                  <span className="diag-log-scope">{entry.scope === "server" ? "SRV" : "CLI"}</span>
                  <span className="diag-log-source">{entry.source}</span>
                  <span className="diag-log-action">{entry.action}</span>
                  {entry.detail && <span className="diag-log-detail">{entry.detail}</span>}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      <div className="vyom-btn-row end">
        <button type="button" className="action-btn" onClick={() => openPanel("phone")}>
          PHONE ACCESS
        </button>
        <button type="button" className="glass-btn primary" onClick={closePanel}>
          CLOSE
        </button>
      </div>
    </div>
  );
}
