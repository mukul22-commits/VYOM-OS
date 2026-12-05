"use client";

/* XR panel — device capability detection, display mode resolution (desktop
   fallback is default), adaptive quality fed by the REAL frame-rate governor,
   spatial windows/workspaces/monitors/notifications management, and a live 3D
   cybersecurity visualization preview rendered with react-three-fiber. */

import { useEffect, useMemo, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { Line } from "@react-three/drei";
import { useShellStore } from "@/stores/shell";
import { useSessionStore } from "@/stores/session";
import { detectCapabilities, initializeQuality, qualityStatus, recordFps, resolveDisplayMode, setQualityOverride } from "@/core/xr/capabilities";
import type { DeviceCapabilities, QualityTier } from "@/core/xr/types";
import {
  activateWorkspace,
  activeNotifications,
  acknowledge,
  addMonitor,
  closeWindow,
  closeWorkspace,
  createWorkspace,
  listMonitors,
  listWindows,
  listWorkspaces,
  notify,
  openWindow,
  removeMonitor,
} from "@/core/xr/spatial";
import type { SpatialNotification, SpatialWindow, VirtualMonitor } from "@/core/xr/types";
import { attackGraph3d, socEventField, type AttackGraphNode } from "@/core/xr/dataviz";

const BAND_COLORS = ["#4a7fb5", "#4fae6b", "#d1a03f", "#c94f4f"];

const SAMPLE_NODES: AttackGraphNode[] = [
  { id: "entry", label: "Phishing email", kind: "entry" },
  { id: "exec", label: "Macro execution", kind: "technique" },
  { id: "persist", label: "Scheduled task", kind: "technique" },
  { id: "creds", label: "Credential dump", kind: "technique" },
  { id: "workstation", label: "FIN-Corp workstation", kind: "asset" },
  { id: "server", label: "File server", kind: "asset" },
  { id: "dc", label: "Domain controller", kind: "asset" },
  { id: "exfil", label: "Exfiltrate archive", kind: "objective" },
];
const SAMPLE_EDGES = [
  { from: "entry", to: "exec" },
  { from: "exec", to: "workstation" },
  { from: "workstation", to: "persist" },
  { from: "persist", to: "creds" },
  { from: "creds", to: "server" },
  { from: "server", to: "dc" },
  { from: "dc", to: "exfil" },
];

function VizPoint({ position, color }: { position: [number, number, number]; color: string }) {
  return (
    <mesh position={position}>
      <sphereGeometry args={[0.09, 12, 12]} />
      <meshStandardMaterial color={color} />
    </mesh>
  );
}

function GraphScene({ mode }: { mode: "graph" | "field" }) {
  const graph = useMemo(() => attackGraph3d(SAMPLE_NODES, SAMPLE_EDGES), []);
  const field = useMemo(
    () =>
      socEventField(
        Array.from({ length: 90 }, (_, i) => ({ id: `ev-${i}`, ts: Date.now() - (90 - i) * 60_000, severity: i % 4 }))
      ).points,
    []
  );
  const points = mode === "graph" ? graph.points : field;
  return (
    <>
      <ambientLight intensity={0.7} />
      <pointLight position={[3, 4, 2]} intensity={40} />
      {points.map((p) => (
        <VizPoint key={p.id} position={[p.position.x, p.position.y, p.position.z]} color={BAND_COLORS[p.band % BAND_COLORS.length]} />
      ))}
      {mode === "graph" &&
        graph.links.map((l, i) => (
          <Line key={i} points={[[l.from.x, l.from.y, l.from.z], [l.to.x, l.to.y, l.to.z]]} color="#5a7a9a" lineWidth={1} transparent opacity={0.6} />
        ))}
    </>
  );
}

export function XrPanel() {
  const closePanel = useShellStore((s) => s.closePanel);
  const telemetryFps = useSessionStore((s) => s.fps);
  const [caps, setCaps] = useState<DeviceCapabilities | null>(null);
  const [preferXr, setPreferXr] = useState(false);
  const [decision, setDecision] = useState<ReturnType<typeof resolveDisplayMode> | null>(null);
  const [quality, setQuality] = useState(qualityStatus());
  const [windows, setWindows] = useState<SpatialWindow[]>([]);
  const [monitors, setMonitors] = useState<VirtualMonitor[]>([]);
  const [workspaces, setWorkspaces] = useState<ReturnType<typeof listWorkspaces>>([]);
  const [notes, setNotes] = useState<SpatialNotification[]>([]);
  const [vizMode, setVizMode] = useState<"graph" | "field">("graph");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    const detected = detectCapabilities();
    setCaps(detected);
    initializeQuality(detected);
    setQuality(qualityStatus());
  }, []);

  useEffect(() => {
    if (caps) setDecision(resolveDisplayMode(caps, preferXr));
  }, [caps, preferXr]);

  // feed the REAL renderer fps into the XR adaptive-quality governor
  useEffect(() => {
    if (!telemetryFps) return;
    setQuality(qualityStatus());
    const t = window.setInterval(() => setQuality(qualityStatus()), 1500);
    recordFps(telemetryFps);
    return () => window.clearInterval(t);
  }, [telemetryFps]);

  const refreshSpatial = () => {
    setWindows(listWindows());
    setMonitors(listMonitors());
    setWorkspaces(listWorkspaces());
    setNotes(activeNotifications());
  };

  useEffect(() => {
    refreshSpatial();
  }, []);

  const flash = (m: string) => {
    setMsg(m);
    window.setTimeout(() => setMsg(""), 5000);
  };

  return (
    <div className="agents-section personal-panel">
      <div className="settings-group-label">XR & Spatial Interface</div>
      {msg && <div className="personal-line cyber-msg">{msg}</div>}

      <div className="personal-card">
        <div className="personal-card-title">
          Device: {decision ? decision.mode.toUpperCase() : "…"}{" "}
          <span className="personal-row-meta dim">{decision?.reason}</span>
        </div>
        <div className="personal-line dim">
          {caps ? (
            <>
              WebXR: {caps.webxrSupported ? "yes" : "no"} · VR: {caps.immersiveVr ? "yes" : "no"} · AR: {caps.immersiveAr ? "yes" : "no"} · GPU: {caps.gpuRenderer} · cores:{" "}
              {caps.cpuCores ?? "?"} · memory: {caps.deviceMemoryGb ? `${caps.deviceMemoryGb} GB` : "?"}
            </>
          ) : (
            "detecting…"
          )}
        </div>
        <div className="personal-input-row">
          <button className={`action-btn tiny ${preferXr ? "selected" : ""}`} onClick={() => setPreferXr((v) => !v)}>
            {preferXr ? "PREFER XR" : "DESKTOP (DEFAULT)"}
          </button>
          <button className="action-btn tiny" onClick={closePanel}>
            CLOSE
          </button>
        </div>
        <div className="personal-line dim">
          quality: <b>{quality.tier.toUpperCase()}</b> (recommended {quality.recommended}, override {quality.override ?? "none"}, {quality.samples} samples · live fps {telemetryFps ?? "—"})
          {(["minimal", "low", "medium", "high"] as QualityTier[]).map((t) => (
            <button
              key={t}
              className={`action-btn tiny ${quality.override === t ? "selected" : ""}`}
              onClick={() => {
                setQualityOverride(quality.override === t ? null : t);
                setQuality(qualityStatus());
              }}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      <div className="personal-card">
        <div className="personal-card-title">Cybersecurity 3D preview</div>
        <div className="personal-input-row">
          <button className={`action-btn tiny ${vizMode === "graph" ? "selected" : ""}`} onClick={() => setVizMode("graph")}>
            ATTACK GRAPH
          </button>
          <button className={`action-btn tiny ${vizMode === "field" ? "selected" : ""}`} onClick={() => setVizMode("field")}>
            SOC EVENT FIELD
          </button>
        </div>
        <div className="xr-canvas-wrap">
          <Canvas camera={{ position: [0, 2.2, 6], fov: 50 }}>
            <GraphScene mode={vizMode} />
          </Canvas>
        </div>
        <div className="personal-line dim">
          bands: blue=info green=normal amber=elevated red=critical · same builders drive full-scale scenes (attack rings, event spiral)
        </div>
      </div>

      <div className="personal-card">
        <div className="personal-card-title">Spatial shell</div>
        <div className="personal-input-row">
          <button
            className="action-btn tiny"
            onClick={() => {
              const win = openWindow({ title: `SOC board ${listWindows().length + 1}`, kind: "viz", position: [(Math.random() - 0.5) * 2, 1.6, -2] }, "operator");
              refreshSpatial();
              flash(`opened '${win.title}' at x=${win.position[0].toFixed(1)}m`);
            }}
          >
            OPEN WINDOW
          </button>
          <button
            className="action-btn tiny"
            onClick={() => {
              const mon = addMonitor({ label: `Virtual monitor ${listMonitors().length + 1}`, resolution: [3840, 2160], sourcePanelId: "cyber" }, "operator");
              refreshSpatial();
              flash(`added ${mon.label} (4K, curved ${mon.curvature})`);
            }}
          >
            ADD MONITOR
          </button>
          <button
            className="action-btn tiny"
            onClick={() => {
              const ws = createWorkspace(`Workspace ${listWorkspaces().length + 1}`, "operator");
              activateWorkspace(ws.id);
              refreshSpatial();
              flash(`created + activated ${ws.name}`);
            }}
          >
            NEW WORKSPACE
          </button>
          <button
            className="action-btn tiny"
            onClick={() => {
              notify({ title: "Critical IOC match", body: "C2 domain seen in proxy logs", priority: "critical" });
              refreshSpatial();
            }}
          >
            TEST NOTIFY
          </button>
        </div>
        <div className="personal-line dim">workspaces: {workspaces.map((w) => `${w.name}${w.active ? "*" : ""}`).join(", ") || "none"} · windows: {windows.length} · monitors: {monitors.length}</div>
        {notes.length > 0 && (
          <div className="personal-line dim">
            notifications:{" "}
            {notes.map((n) => (
              <button key={n.id} className="action-btn tiny" onClick={() => { acknowledge(n.id); refreshSpatial(); }}>
                ACK [{n.priority}] {n.title}
              </button>
            ))}
          </div>
        )}
        {windows.length > 0 && (
          <div className="personal-line dim">
            {windows.map((w) => (
              <button key={w.id} className="action-btn tiny" onClick={() => { closeWindow(w.id, "operator"); refreshSpatial(); }}>
                CLOSE [{w.kind}] {w.title}
              </button>
            ))}
          </div>
        )}
        {monitors.length > 0 && (
          <div className="personal-line dim">
            {monitors.map((m) => (
              <button key={m.id} className="action-btn tiny" onClick={() => { removeMonitor(m.id, "operator"); refreshSpatial(); }}>
                REMOVE {m.label}
              </button>
            ))}
          </div>
        )}
        {workspaces.length > 1 && (
          <div className="personal-line dim">
            {workspaces.map((w) => (
              <button key={w.id} className="action-btn tiny" onClick={() => { if (!closeWorkspace(w.id, "operator")) activateWorkspace(w.id); refreshSpatial(); }}>
                {w.active ? "ACTIVE" : "SWITCH"} {w.name}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}