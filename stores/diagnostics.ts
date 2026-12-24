"use client";

/* System Diagnostics store — polls sanitized server CPU, memory, event-loop
   lag, and subsystem telemetry via /api/diag?details=1 while aggregating live
   client runtime health (real-time WebGL FPS, frame time, GPU memory pressure,
   hardware battery health, JS heap, agent workers, voice, service worker, and
   network probe history). */

import { create } from "zustand";
import type {
  BackgroundProcessHealth,
  ClientDiagnosticsSnapshot,
  SystemDiagnosticsSnapshot,
} from "@/core/diagnostics/metrics";
import { DEFAULT_WEBGL_TELEMETRY, useSessionStore } from "@/stores/session";
import { useNetworkStore } from "@/stores/network";
import { useAgentOSStore } from "@/core/agents/store";
import { useSettingsStore } from "@/stores/settings";
import { useLocationStore } from "@/stores/location";
import { useVoiceStore } from "@/core/voice/store";
import { useBatteryStore } from "@/stores/battery";
import { readAuditLog, type AuditEntry, type Severity } from "@/core/security/audit-log";
import { vault } from "@/core/security/vault";

const HISTORY_LIMIT = 24;
const MAX_LOG_ENTRIES = 200;

export interface SystemLogEntry {
  id: string;
  ts: number;
  severity: Severity;
  source: string;
  action: string;
  ok: boolean;
  detail?: string;
  scope: "client" | "server";
}

interface DiagnosticsState {
  loading: boolean;
  error: string | null;
  server: SystemDiagnosticsSnapshot | null;
  client: ClientDiagnosticsSnapshot;
  clientProcesses: BackgroundProcessHealth[];
  cpuHistory: number[];
  memoryHistory: number[];
  latencyHistory: number[];
  fpsHistory: number[];
  gpuPressureHistory: number[];
  lastUpdatedAt: number | null;
  livePolling: boolean;
  clientLogs: SystemLogEntry[];
  serverLogs: SystemLogEntry[];
  logsLoading: boolean;
  logsError: string | null;
  logsAuthRequired: boolean;
  logsLastUpdatedAt: number | null;
  setLivePolling: (enabled: boolean) => void;
  refreshNow: () => Promise<void>;
  startPolling: (intervalMs?: number) => () => void;
  fetchLogs: (limit?: number) => Promise<void>;
  appendClientLog: (entry: AuditEntry) => void;
  clearClientLogs: () => void;
  startLogStream: () => () => void;
}

function readClientSnapshot(): {
  client: ClientDiagnosticsSnapshot;
  clientProcesses: BackgroundProcessHealth[];
} {
  const session = useSessionStore.getState();
  const net = useNetworkStore.getState();
  const agents = useAgentOSStore.getState();
  const settings = useSettingsStore.getState();
  const location = useLocationStore.getState();
  const battery = useBatteryStore.getState();
  const wgl = session.webglStats;

  const perf = typeof performance !== "undefined"
    ? (performance as Performance & {
        memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number };
      })
    : undefined;
  const mem = perf?.memory;
  const jsHeapUsedMb = mem ? Math.round((mem.usedJSHeapSize / (1024 * 1024)) * 10) / 10 : null;
  const jsHeapLimitMb = mem ? Math.round((mem.jsHeapSizeLimit / (1024 * 1024)) * 10) / 10 : null;

  const nav = typeof navigator !== "undefined"
    ? (navigator as Navigator & { deviceMemory?: number })
    : undefined;

  const logicalCores = nav?.hardwareConcurrency ?? 4;
  const deviceMemoryGb =
    typeof nav?.deviceMemory === "number" && Number.isFinite(nav.deviceMemory)
      ? nav.deviceMemory
      : null;

  const activeSessions = Object.values(agents.sessions).filter(
    (s) =>
      s.status === "queued" ||
      s.status === "planning" ||
      s.status === "awaiting-plan-approval" ||
      s.status === "awaiting-step-approval"
  ).length;
  const totalSessions = Object.keys(agents.sessions).length;
  const swReady =
    typeof navigator !== "undefined" &&
    "serviceWorker" in navigator &&
    Boolean(navigator.serviceWorker.controller);
  const voice = useVoiceStore.getState();

  const rendererHealthy = wgl.available
    ? wgl.fps > 0 && wgl.fps < 20
      ? "degraded"
      : "healthy"
    : wgl.contextLostCount > 0
      ? "offline"
      : "idle";

  const clientProcesses: BackgroundProcessHealth[] = [
    {
      id: "spatial-renderer",
      name: "3D Glass WebGL Engine",
      scope: "client",
      status: rendererHealthy,
      detail: `${session.gpuName ?? wgl.version} · ${wgl.drawCalls} draws · ${wgl.gpuMemoryEstimateMb} MB VRAM est.`,
      metric: wgl.available
        ? wgl.fps > 0
          ? `${wgl.fps} FPS (${wgl.frameTimeMs} ms)`
          : "0 FPS (DEMAND IDLE)"
        : wgl.contextLostCount > 0
          ? "CONTEXT LOST"
          : "UNAVAILABLE",
    },
    {
      id: "battery-monitor",
      name: "Hardware Power & Battery",
      scope: "client",
      status: !battery.supported
        ? "idle"
        : battery.healthLabel === "CRITICAL" || battery.healthLabel === "LOW"
          ? "degraded"
          : "healthy",
      detail: battery.detail,
      metric:
        battery.supported && battery.healthPct !== null
          ? `${battery.chargePct}% · ${battery.healthLabel}`
          : "UNSUPPORTED",
    },
    {
      id: "agent-executor",
      name: "Agent Worker Queue",
      scope: "client",
      status: agents.approvals.length > 0 ? "degraded" : activeSessions > 0 ? "healthy" : "idle",
      detail: `${totalSessions} session(s) · ${agents.approvals.length} pending approval`,
      metric: activeSessions > 0 ? `${activeSessions} ACTIVE` : "IDLE",
    },
    {
      id: "network-poller",
      name: "Network Latency Monitor",
      scope: "client",
      status: !net.online ? "offline" : net.quality === "slow" ? "degraded" : "healthy",
      detail: net.connectionType ? `${net.connectionType} link` : "HTTPS transport",
      metric: net.overallRttMs !== null ? `${net.overallRttMs} ms` : net.online ? "CHECKING" : "OFFLINE",
    },
    {
      id: "voice-subsystem",
      name: "Voice STT & TTS Pipeline",
      scope: "client",
      status: voice.availability.stt ? "healthy" : "idle",
      detail: `Provider ${voice.providerId.toUpperCase()}`,
      metric: voice.wakeEnabled ? "WAKE ON" : "ON-DEMAND",
    },
    {
      id: "service-worker",
      name: "Offline PWA Service Worker",
      scope: "client",
      status: swReady ? "healthy" : "idle",
      detail: swReady ? "Active shell cache controller" : "Standard browser navigation",
      metric: swReady ? "ACTIVE" : "STANDBY",
    },
    {
      id: "privacy-geo",
      name: "Geolocation Privacy Guard",
      scope: "client",
      status: session.privacyLocked ? "idle" : settings.geolocationEnabled ? "healthy" : "idle",
      detail: session.privacyLocked
        ? "Privacy lock active — coordinates withheld"
        : settings.geolocationEnabled
          ? `Opted in (${location.status})`
          : "Opt-out default (private)",
      metric: settings.geolocationEnabled && !session.privacyLocked ? "OPT-IN" : "PRIVATE",
    },
  ];

  return {
    client: {
      fps: wgl.available ? session.fps : 0,
      gpuName: session.gpuName ?? "WebGL2",
      logicalCores,
      deviceMemoryGb,
      jsHeapUsedMb,
      jsHeapLimitMb,
      webgl: wgl,
    },
    clientProcesses,
  };
}

let inFlightDiag: Promise<void> | null = null;
let inFlightLogs: Promise<void> | null = null;
let logSeq = 0;

function logFingerprint(e: { ts: number; source: string; action: string; detail?: string }): string {
  return `${e.ts}|${e.source}|${e.action}|${e.detail ?? ""}`;
}

function toClientLogEntry(entry: AuditEntry): SystemLogEntry {
  return {
    id: `cli-${entry.ts}-${++logSeq}`,
    ts: entry.ts,
    severity: entry.severity,
    source: entry.source,
    action: entry.action,
    ok: entry.ok,
    ...(entry.detail ? { detail: entry.detail } : {}),
    scope: "client",
  };
}

export const useDiagnosticsStore = create<DiagnosticsState>((set, get) => ({
  loading: false,
  error: null,
  server: null,
  client: {
    fps: 0,
    gpuName: "WebGL2",
    logicalCores: 4,
    deviceMemoryGb: null,
    jsHeapUsedMb: null,
    jsHeapLimitMb: null,
    webgl: { ...DEFAULT_WEBGL_TELEMETRY },
  },
  clientProcesses: [],
  cpuHistory: [],
  memoryHistory: [],
  latencyHistory: [],
  fpsHistory: [],
  gpuPressureHistory: [],
  lastUpdatedAt: null,
  livePolling: true,
  clientLogs: [],
  serverLogs: [],
  logsLoading: false,
  logsError: null,
  logsAuthRequired: false,
  logsLastUpdatedAt: null,

  setLivePolling: (livePolling) => set({ livePolling }),

  appendClientLog: (entry) => {
    const fp = logFingerprint(entry);
    set((s) => {
      if (s.clientLogs.some((item) => logFingerprint(item) === fp)) {
        return s;
      }
      const next = [...s.clientLogs, toClientLogEntry(entry)].slice(-MAX_LOG_ENTRIES);
      return { clientLogs: next };
    });
  },

  clearClientLogs: () => set({ clientLogs: [] }),

  fetchLogs: async (limit = 100) => {
    if (inFlightLogs) return inFlightLogs;
    const bounded = Math.max(1, Math.min(MAX_LOG_ENTRIES, Math.floor(limit)));
    set({ logsLoading: true, logsError: null });

    inFlightLogs = (async () => {
      try {
        const res = await fetch(`/api/diag/logs?limit=${bounded}`, {
          method: "GET",
          cache: "no-store",
          credentials: "same-origin",
        });
        if (res.status === 401) {
          set({
            logsLoading: false,
            logsAuthRequired: true,
            logsError: null,
            serverLogs: [],
            logsLastUpdatedAt: Date.now(),
          });
          return;
        }
        if (!res.ok) {
          throw new Error(`Logs endpoint returned HTTP ${res.status}`);
        }
        const payload = (await res.json()) as { logs?: SystemLogEntry[] };
        const serverLogs = Array.isArray(payload.logs) ? payload.logs.slice(-MAX_LOG_ENTRIES) : [];
        set({
          logsLoading: false,
          logsAuthRequired: false,
          logsError: null,
          serverLogs,
          logsLastUpdatedAt: Date.now(),
        });
      } catch (err) {
        set({
          logsLoading: false,
          logsError: err instanceof Error ? err.message : "Failed to load server logs",
        });
      } finally {
        inFlightLogs = null;
      }
    })();

    return inFlightLogs;
  },

  startLogStream: () => {
    if (vault.isUnlocked) {
      void readAuditLog()
        .then((entries) => {
          if (!entries.length) return;
          set((s) => {
            const seen = new Set(s.clientLogs.map(logFingerprint));
            const hydrated: SystemLogEntry[] = [];
            for (const entry of entries.slice(-MAX_LOG_ENTRIES)) {
              const fp = logFingerprint(entry);
              if (seen.has(fp)) continue;
              seen.add(fp);
              hydrated.push(toClientLogEntry(entry));
            }
            if (!hydrated.length) return s;
            const merged = [...hydrated, ...s.clientLogs]
              .sort((a, b) => a.ts - b.ts)
              .slice(-MAX_LOG_ENTRIES);
            return { clientLogs: merged };
          });
        })
        .catch(() => undefined);
    }

    void get().fetchLogs();

    const onAuditEvent = (event: Event) => {
      const detail = (event as CustomEvent<AuditEntry>).detail;
      if (!detail || typeof detail.ts !== "number" || typeof detail.source !== "string") return;
      get().appendClientLog(detail);
    };

    if (typeof window !== "undefined") {
      window.addEventListener("vyom:audit", onAuditEvent);
    }

    return () => {
      if (typeof window !== "undefined") {
        window.removeEventListener("vyom:audit", onAuditEvent);
      }
    };
  },

  refreshNow: async () => {
    if (inFlightDiag) return inFlightDiag;
    set({ loading: true, error: null });

    inFlightDiag = (async () => {
      try {
        const res = await fetch("/api/diag?details=1", {
          method: "GET",
          cache: "no-store",
          credentials: "same-origin",
        });
        if (!res.ok) {
          throw new Error(`Diagnostics endpoint returned HTTP ${res.status}`);
        }
        const payload = (await res.json()) as { diagnostics?: SystemDiagnosticsSnapshot };
        const server = payload.diagnostics ?? null;
        const { client, clientProcesses } = readClientSnapshot();
        const net = useNetworkStore.getState();

        const prev = get();
        const nextCpu = server
          ? [...prev.cpuHistory, server.cpu.hostUtilizationPct].slice(-HISTORY_LIMIT)
          : prev.cpuHistory;
        const nextMem = server
          ? [...prev.memoryHistory, server.memory.hostUsedPct].slice(-HISTORY_LIMIT)
          : prev.memoryHistory;
        const nextLat =
          net.overallRttMs !== null
            ? [...prev.latencyHistory, net.overallRttMs].slice(-HISTORY_LIMIT)
            : prev.latencyHistory;
        const nextFps = [...prev.fpsHistory, client.webgl.fps].slice(-HISTORY_LIMIT);
        const nextGpu = [...prev.gpuPressureHistory, client.webgl.gpuMemoryPressurePct].slice(
          -HISTORY_LIMIT
        );

        set({
          loading: false,
          error: null,
          server,
          client,
          clientProcesses,
          cpuHistory: nextCpu,
          memoryHistory: nextMem,
          latencyHistory: nextLat,
          fpsHistory: nextFps,
          gpuPressureHistory: nextGpu,
          lastUpdatedAt: Date.now(),
        });
      } catch (err) {
        const { client, clientProcesses } = readClientSnapshot();
        const prev = get();
        set({
          loading: false,
          error: err instanceof Error ? err.message : "Failed to collect diagnostics",
          client,
          clientProcesses,
          fpsHistory: [...prev.fpsHistory, client.webgl.fps].slice(-HISTORY_LIMIT),
          gpuPressureHistory: [
            ...prev.gpuPressureHistory,
            client.webgl.gpuMemoryPressurePct,
          ].slice(-HISTORY_LIMIT),
          lastUpdatedAt: Date.now(),
        });
      } finally {
        inFlightDiag = null;
      }
    })();

    return inFlightDiag;
  },

  startPolling: (intervalMs = 4_000) => {
    void get().refreshNow();
    const timer = setInterval(() => {
      if (!get().livePolling) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void get().refreshNow();
      void get().fetchLogs();
    }, intervalMs);
    return () => clearInterval(timer);
  },
}));
