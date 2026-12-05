/* Device capability detection and adaptive quality. Detection is honest:
   every field reports what the platform actually exposes, with explicit
   "unknown" states. Adaptive quality degrades gracefully — it can always
   fall back to the non-XR desktop mode, which remains the default. */

import { audit } from "../security/audit-log";
import { QUALITY_TIERS, type DeviceCapabilities, type DisplayModeDecision, type QualityTier } from "./types";

/** Detect real device capabilities. Safe outside browsers (returns unknowns). */
export function detectCapabilities(): DeviceCapabilities {
  const caps: DeviceCapabilities = {
    webxrSupported: false,
    immersiveVr: false,
    immersiveAr: false,
    gpuRenderer: "unknown",
    deviceMemoryGb: null,
    cpuCores: null,
    detectedAt: Date.now(),
  };
  if (typeof navigator === "undefined") return caps;

  const nav = navigator as Navigator & {
    xr?: { isSessionSupported(mode: string): Promise<boolean> };
    deviceMemory?: number;
  };
  caps.cpuCores = typeof nav.hardwareConcurrency === "number" ? nav.hardwareConcurrency : null;
  caps.deviceMemoryGb = typeof nav.deviceMemory === "number" ? nav.deviceMemory : null;
  caps.webxrSupported = !!nav.xr;
  caps.gpuRenderer = probeGpuRenderer();

  // isSessionSupported is async; fire the probe and record results when done.
  if (nav.xr) {
    void nav.xr
      .isSessionSupported("immersive-vr")
      .then((ok) => {
        caps.immersiveVr = ok;
        audit("xr", "caps:vr-probe", { ok: true, detail: String(ok) });
      })
      .catch(() => undefined);
    void nav.xr
      .isSessionSupported("immersive-ar")
      .then((ok) => {
        caps.immersiveAr = ok;
        audit("xr", "caps:ar-probe", { ok: true, detail: String(ok) });
      })
      .catch(() => undefined);
  }
  return caps;
}

function probeGpuRenderer(): string {
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
    if (!gl) return "no-webgl";
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
    return renderer || "unknown";
  } catch {
    return "probe-failed";
  }
}

/**
 * Resolve the display mode. Desktop is the default and the fallback: XR modes
 * are only chosen when the platform explicitly supports them AND the operator
 * prefers XR.
 */
export function resolveDisplayMode(caps: DeviceCapabilities, preferXr: boolean): DisplayModeDecision {
  if (!preferXr) return { mode: "desktop", reason: "desktop mode selected (default)" };
  if (!caps.webxrSupported) return { mode: "desktop", reason: "WebXR unavailable on this platform — desktop fallback" };
  if (caps.immersiveAr && caps.immersiveVr) return { mode: "mr", reason: "both immersive-vr and immersive-ar supported" };
  if (caps.immersiveVr) return { mode: "vr", reason: "immersive-vr supported" };
  if (caps.immersiveAr) return { mode: "ar", reason: "immersive-ar supported" };
  return { mode: "desktop", reason: "WebXR present but no supported immersive session — desktop fallback" };
}

// ---- adaptive quality ---------------------------------------------------------

const TIER_SCORES: Record<QualityTier, number> = { minimal: 0, low: 1, medium: 2, high: 3, ultra: 4 };

export function recommendedQuality(caps: DeviceCapabilities): QualityTier {
  let score = 1; // conservative baseline
  if (caps.cpuCores !== null) score += caps.cpuCores >= 12 ? 2 : caps.cpuCores >= 6 ? 1 : 0;
  if (caps.deviceMemoryGb !== null) score += caps.deviceMemoryGb >= 8 ? 2 : caps.deviceMemoryGb >= 4 ? 1 : 0;
  const gpu = caps.gpuRenderer.toLowerCase();
  if (/rtx|radion|radeon rx|apple m[1-9]|arc/.test(gpu)) score += 2;
  else if (gpu.includes("unknown") || gpu.includes("swiftshader") || gpu.includes("basic render")) score -= 1;
  return QUALITY_TIERS[Math.max(0, Math.min(QUALITY_TIERS.length - 1, score))];
}

interface QualityState {
  tier: QualityTier;
  recommended: QualityTier;
  override: QualityTier | null;
  fpsHistory: number[];
  lastAdjustAt: number;
}

const state: QualityState = {
  tier: "medium",
  recommended: "medium",
  override: null,
  fpsHistory: [],
  lastAdjustAt: 0,
};

const LOW_FPS = 45;
const HIGH_FPS = 88;
const WINDOW = 60;

/** Record a measured frame rate sample; adapts the tier with hysteresis. */
export function recordFps(fps: number): QualityTier {
  state.fpsHistory.push(fps);
  if (state.fpsHistory.length > WINDOW) state.fpsHistory.shift();
  if (state.override) {
    state.tier = state.override;
    return state.tier;
  }
  const now = Date.now();
  if (state.fpsHistory.length < 15 || now - state.lastAdjustAt < 2000) return state.tier;
  const avg = state.fpsHistory.reduce((a, b) => a + b, 0) / state.fpsHistory.length;
  const idx = TIER_SCORES[state.tier];
  if (avg < LOW_FPS && idx > 0) {
    state.tier = QUALITY_TIERS[idx - 1];
    state.lastAdjustAt = now;
    state.fpsHistory = [];
    audit("xr", "quality:degraded", { ok: true, detail: `avg=${avg.toFixed(0)} → ${state.tier}` });
  } else if (avg > HIGH_FPS && idx < TIER_SCORES[state.recommended]) {
    state.tier = QUALITY_TIERS[idx + 1];
    state.lastAdjustAt = now;
    state.fpsHistory = [];
    audit("xr", "quality:raised", { ok: true, detail: `avg=${avg.toFixed(0)} → ${state.tier}` });
  }
  return state.tier;
}

export function initializeQuality(caps: DeviceCapabilities): QualityTier {
  state.recommended = recommendedQuality(caps);
  state.tier = state.recommended;
  state.override = null;
  state.fpsHistory = [];
  return state.tier;
}

export function setQualityOverride(tier: QualityTier | null): void {
  state.override = tier;
  if (tier) state.tier = tier;
}

export function qualityStatus(): { tier: QualityTier; recommended: QualityTier; override: QualityTier | null; samples: number } {
  return { tier: state.tier, recommended: state.recommended, override: state.override, samples: state.fpsHistory.length };
}