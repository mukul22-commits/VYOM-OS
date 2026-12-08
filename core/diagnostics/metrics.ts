/* System Diagnostics core types and server telemetry collector.
   Collects strictly sanitized host/runtime metrics (CPU utilization, memory
   footprint, load averages, event loop lag, and background worker health) with
   zero secrets, user directories, or environment variable leaks. */

import os from "node:os";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { deriveSharedCloudOrigin } from "@/core/network/phone-url";

export type HealthTone = "healthy" | "degraded" | "idle" | "offline";

export interface CpuTelemetry {
  hostUtilizationPct: number;
  processUtilizationPct: number;
  coreCount: number;
  architecture: string;
  model: string;
  loadAvg1m: number;
  loadAvg5m: number;
  loadAvg15m: number;
}

export interface MemoryTelemetry {
  hostTotalMb: number;
  hostUsedMb: number;
  hostFreeMb: number;
  hostUsedPct: number;
  processRssMb: number;
  processHeapUsedMb: number;
  processHeapTotalMb: number;
  processExternalMb: number;
}

export interface BackgroundProcessHealth {
  id: string;
  name: string;
  scope: "server" | "client";
  status: HealthTone;
  detail: string;
  metric?: string;
}

export interface SystemDiagnosticsSnapshot {
  capturedAt: number;
  uptimeSec: number;
  nodeVersion: string;
  platform: string;
  eventLoopLagMs: number;
  activeHandlesEstimate: number;
  cpu: CpuTelemetry;
  memory: MemoryTelemetry;
  processes: BackgroundProcessHealth[];
}

export interface WebGLDiagnosticsTelemetry {
  available: boolean;
  webgl2: boolean;
  version: string;
  fps: number;
  targetFps: number;
  frameTimeMs: number;
  frameBudgetPct: number;
  drawCalls: number;
  triangles: number;
  points: number;
  lines: number;
  geometries: number;
  textures: number;
  programs: number;
  gpuMemoryEstimateMb: number;
  gpuMemoryPressurePct: number;
  contextLostCount: number;
  lastEvent: string | null;
}

export interface ClientDiagnosticsSnapshot {
  fps: number;
  gpuName: string;
  logicalCores: number;
  deviceMemoryGb: number | null;
  jsHeapUsedMb: number | null;
  jsHeapLimitMb: number | null;
  webgl: WebGLDiagnosticsTelemetry;
}

interface CpuSample {
  idle: number;
  total: number;
}

function readCpuTotals(): CpuSample {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    idle += cpu.times.idle;
    total +=
      cpu.times.user +
      cpu.times.nice +
      cpu.times.sys +
      cpu.times.idle +
      cpu.times.irq;
  }
  return { idle, total };
}

let prevHostCpu: CpuSample | null = null;
let prevProcCpu: NodeJS.CpuUsage | null = null;
let prevProcTimeMs = Date.now();
let lastHostPct = 12;
let lastProcPct = 2;

const loopHistogram = monitorEventLoopDelay({ resolution: 20 });
loopHistogram.enable();

export function getLanOrigins(port = process.env.PORT || "3000"): string[] {
  const ifaces = os.networkInterfaces();
  const origins: string[] = [];
  for (const list of Object.values(ifaces)) {
    if (!list) continue;
    for (const addr of list) {
      if (addr.family === "IPv4" && !addr.internal && addr.address) {
        origins.push(`http://${addr.address}:${port}`);
      }
    }
  }
  return origins.slice(0, 4);
}

export function getPhoneReachabilityHints(): {
  sharedOrigin: string | null;
  lanOrigins: string[];
} {
  const appUrl = process.env.APP_URL?.trim() || "";
  const sharedOrigin = appUrl ? deriveSharedCloudOrigin(appUrl) ?? appUrl : null;
  return {
    sharedOrigin,
    lanOrigins: getLanOrigins(),
  };
}

export function collectServerDiagnostics(opts: {
  aiConfigured: boolean;
  integrityReady: boolean;
  authMode: "authenticated" | "guest";
}): SystemDiagnosticsSnapshot {
  const curHost = readCpuTotals();
  if (prevHostCpu) {
    const idleDelta = curHost.idle - prevHostCpu.idle;
    const totalDelta = curHost.total - prevHostCpu.total;
    if (totalDelta > 0) {
      lastHostPct = Math.max(
        0,
        Math.min(100, Math.round(((totalDelta - idleDelta) / totalDelta) * 1000) / 10)
      );
    }
  }
  prevHostCpu = curHost;

  const nowMs = Date.now();
  const curProc = process.cpuUsage();
  const coreCount = Math.max(1, os.cpus().length);
  if (prevProcCpu) {
    const elapsedMs = Math.max(50, nowMs - prevProcTimeMs);
    const userDiffMs = (curProc.user - prevProcCpu.user) / 1000;
    const sysDiffMs = (curProc.system - prevProcCpu.system) / 1000;
    const rawPct = ((userDiffMs + sysDiffMs) / (elapsedMs * coreCount)) * 100;
    lastProcPct = Math.max(0, Math.min(100, Math.round(rawPct * 10) / 10));
  }
  prevProcCpu = curProc;
  prevProcTimeMs = nowMs;

  const totalBytes = os.totalmem();
  const freeBytes = os.freemem();
  const usedBytes = Math.max(0, totalBytes - freeBytes);
  const mem = process.memoryUsage();
  const toMb = (b: number) => Math.round((b / (1024 * 1024)) * 10) / 10;
  const hostTotalMb = Math.round(totalBytes / (1024 * 1024));
  const hostUsedMb = Math.round(usedBytes / (1024 * 1024));
  const hostFreeMb = Math.round(freeBytes / (1024 * 1024));
  const hostUsedPct =
    totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 1000) / 10 : 0;

  const loads = os.loadavg();
  const lagMs = Math.max(0, Math.round((loopHistogram.mean / 1e6) * 10) / 10);
  loopHistogram.reset();

  const procInternal = process as NodeJS.Process & {
    _getActiveHandles?: () => unknown[];
  };
  const activeHandlesEstimate =
    typeof procInternal._getActiveHandles === "function"
      ? procInternal._getActiveHandles().length
      : 0;

  const firstCpu = os.cpus()[0];
  const cpuModel = (firstCpu?.model ?? "Virtual CPU").replace(/\s+/g, " ").trim().slice(0, 64);

  const processes: BackgroundProcessHealth[] = [
    {
      id: "http-core",
      name: "Core HTTP Runtime",
      scope: "server",
      status: lagMs > 120 ? "degraded" : "healthy",
      detail: `Node ${process.version} event loop`,
      metric: `${lagMs} ms lag`,
    },
    {
      id: "ai-gateway",
      name: "AI Provider Gateway",
      scope: "server",
      status: opts.aiConfigured ? "healthy" : "idle",
      detail: opts.aiConfigured ? "Gemini / OpenAI relay armed" : "No API key configured",
      metric: opts.aiConfigured ? "READY" : "STANDBY",
    },
    {
      id: "integrity-manifest",
      name: "Integrity Verifier",
      scope: "server",
      status: opts.integrityReady ? "healthy" : "degraded",
      detail: opts.integrityReady ? "Signed app manifest verified" : "Manifest missing",
      metric: opts.integrityReady ? "VERIFIED" : "DEGRADED",
    },
    {
      id: "session-auth",
      name: "Auth & Vault Relay",
      scope: "server",
      status: "healthy",
      detail: opts.authMode === "authenticated" ? "Active encrypted session" : "Guest / pre-unlock mode",
      metric: opts.authMode.toUpperCase(),
    },
  ];

  return {
    capturedAt: nowMs,
    uptimeSec: Math.round(process.uptime()),
    nodeVersion: process.version,
    platform: `${os.platform()} ${os.arch()}`,
    eventLoopLagMs: lagMs,
    activeHandlesEstimate,
    cpu: {
      hostUtilizationPct: lastHostPct,
      processUtilizationPct: lastProcPct,
      coreCount,
      architecture: os.arch(),
      model: cpuModel,
      loadAvg1m: Math.round((loads[0] ?? 0) * 100) / 100,
      loadAvg5m: Math.round((loads[1] ?? 0) * 100) / 100,
      loadAvg15m: Math.round((loads[2] ?? 0) * 100) / 100,
    },
    memory: {
      hostTotalMb,
      hostUsedMb,
      hostFreeMb,
      hostUsedPct,
      processRssMb: toMb(mem.rss),
      processHeapUsedMb: toMb(mem.heapUsed),
      processHeapTotalMb: toMb(mem.heapTotal),
      processExternalMb: toMb(mem.external),
    },
    processes,
  };
}
