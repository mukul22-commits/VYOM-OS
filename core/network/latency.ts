/* Real backend network latency & service speed probe.
   Measures actual HTTP round-trip latency (ms) to VYOM backend services
   (/api/diag, /api/integrity, /api/ai/config), honors browser online/offline
   transitions, and reads optional NetworkInformation API downlink hints. */

export type ServiceId = "core" | "integrity" | "ai";

export type NetworkQuality = "measuring" | "fast" | "good" | "slow" | "offline";

export interface ServiceLatencySample {
  id: ServiceId;
  label: string;
  endpoint: string;
  rttMs: number | null;
  ok: boolean;
  status: number | null;
  detail: string;
}

export interface NetworkSnapshot {
  online: boolean;
  quality: NetworkQuality;
  overallRttMs: number | null;
  connectionType: string | null;
  downlinkMbps: number | null;
  updatedAt: number | null;
  services: ServiceLatencySample[];
}

interface NetworkInfoLike {
  effectiveType?: string;
  downlink?: number;
}

const PROBE_TIMEOUT_MS = 4_500;

const SERVICE_PROBES: { id: ServiceId; label: string; endpoint: string }[] = [
  { id: "core", label: "Core API", endpoint: "/api/diag" },
  { id: "integrity", label: "Integrity", endpoint: "/api/integrity" },
  { id: "ai", label: "AI Gateway", endpoint: "/api/ai/config" },
];

export function classifyLatency(
  online: boolean,
  samples: ServiceLatencySample[]
): { quality: NetworkQuality; overallRttMs: number | null } {
  if (!online) {
    return { quality: "offline", overallRttMs: null };
  }
  const core = samples.find((s) => s.id === "core");
  const measured = samples.filter((s) => typeof s.rttMs === "number" && s.status !== null);
  if (measured.length === 0) {
    return { quality: "offline", overallRttMs: null };
  }

  const rtt =
    core && typeof core.rttMs === "number" && core.status !== null
      ? Math.round(core.rttMs)
      : Math.round(
          measured.reduce((sum, s) => sum + (s.rttMs ?? 0), 0) / measured.length
        );

  if (rtt < 120) return { quality: "fast", overallRttMs: rtt };
  if (rtt < 350) return { quality: "good", overallRttMs: rtt };
  return { quality: "slow", overallRttMs: rtt };
}

function readConnectionHint(): { connectionType: string | null; downlinkMbps: number | null } {
  if (typeof navigator === "undefined") {
    return { connectionType: null, downlinkMbps: null };
  }
  const nav = navigator as Navigator & {
    connection?: NetworkInfoLike;
    mozConnection?: NetworkInfoLike;
    webkitConnection?: NetworkInfoLike;
  };
  const conn = nav.connection ?? nav.mozConnection ?? nav.webkitConnection;
  if (!conn) return { connectionType: null, downlinkMbps: null };
  return {
    connectionType: typeof conn.effectiveType === "string" ? conn.effectiveType.toUpperCase() : null,
    downlinkMbps: typeof conn.downlink === "number" && Number.isFinite(conn.downlink) ? conn.downlink : null,
  };
}

async function probeService(probe: {
  id: ServiceId;
  label: string;
  endpoint: string;
}): Promise<ServiceLatencySample> {
  const start = typeof performance !== "undefined" ? performance.now() : Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);

  try {
    const res = await fetch(probe.endpoint, {
      method: "GET",
      cache: "no-store",
      credentials: "same-origin",
      signal: controller.signal,
    });
    const end = typeof performance !== "undefined" ? performance.now() : Date.now();
    const rttMs = Math.max(1, Math.round(end - start));

    if (res.ok) {
      return {
        ...probe,
        rttMs,
        ok: true,
        status: res.status,
        detail: "connected",
      };
    }
    if (res.status === 401 && probe.id === "ai") {
      return {
        ...probe,
        rttMs,
        ok: true,
        status: res.status,
        detail: "reachable (auth pending)",
      };
    }
    return {
      ...probe,
      rttMs,
      ok: false,
      status: res.status,
      detail: `HTTP ${res.status}`,
    };
  } catch (err) {
    const aborted = (err as { name?: string } | null)?.name === "AbortError";
    return {
      ...probe,
      rttMs: null,
      ok: false,
      status: null,
      detail: aborted ? "timed out" : "unreachable",
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function measureBackendLatency(): Promise<NetworkSnapshot> {
  const navOnline = typeof navigator !== "undefined" ? navigator.onLine : true;
  const hints = readConnectionHint();

  if (!navOnline) {
    return {
      online: false,
      quality: "offline",
      overallRttMs: null,
      ...hints,
      updatedAt: Date.now(),
      services: SERVICE_PROBES.map((p) => ({
        ...p,
        rttMs: null,
        ok: false,
        status: null,
        detail: "browser offline",
      })),
    };
  }

  const samples = await Promise.all(SERVICE_PROBES.map(probeService));
  const { quality, overallRttMs } = classifyLatency(true, samples);

  return {
    online: quality !== "offline",
    quality,
    overallRttMs,
    ...hints,
    updatedAt: Date.now(),
    services: samples,
  };
}
