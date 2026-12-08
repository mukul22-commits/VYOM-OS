import { create } from "zustand";

export type BootStage =
  | "idle"
  | "integrity"
  | "vault"
  | "engine"
  | "handshake"
  | "ready"
  | "error";

export type IntegrityState =
  | { state: "pending" }
  | { state: "verified"; version: string }
  | { state: "failed"; reason: string }
  | { state: "dev" };

export type EnvironmentId =
  | "minimal-studio"
  | "dark-lab"
  | "glass-observatory"
  | "industrial-command"
  | "ocean-platform"
  | "fog-chamber";

export type AudioState = "offline" | "listening" | "thinking" | "streaming" | "speaking" | "interrupted";

export type QualityPreference = "auto" | "low" | "medium" | "high";
export type EffectiveQuality = "low" | "medium" | "high";

import type { WebGLDiagnosticsTelemetry } from "@/core/diagnostics/metrics";

export const DEFAULT_WEBGL_TELEMETRY: WebGLDiagnosticsTelemetry = {
  available: false,
  webgl2: false,
  version: "Probing…",
  fps: 0,
  targetFps: 60,
  frameTimeMs: 0,
  frameBudgetPct: 0,
  drawCalls: 0,
  triangles: 0,
  points: 0,
  lines: 0,
  geometries: 0,
  textures: 0,
  programs: 0,
  gpuMemoryEstimateMb: 0,
  gpuMemoryPressurePct: 0,
  contextLostCount: 0,
  lastEvent: null,
};

interface SessionState {
  stage: BootStage;
  bootError: string | null;

  integrity: IntegrityState;
  vaultUnlocked: boolean;
  vaultInitialized: boolean;
  authenticated: boolean;

  frozen: boolean;
  privacyLocked: boolean;

  activeModule: string | null;
  environment: EnvironmentId;
  audioState: AudioState;

  quality: QualityPreference;
  softwareGpu: boolean;
  effectiveQuality: EffectiveQuality;
  motionEnabled: boolean;

  fps: number;
  gpuName: string | null;
  frameBudgetMs: number;
  webglStats: WebGLDiagnosticsTelemetry;

  setStage: (s: BootStage) => void;
  setBootError: (e: string | null) => void;
  setIntegrity: (i: IntegrityState) => void;
  setVaultUnlocked: (v: boolean) => void;
  setVaultInitialized: (v: boolean) => void;
  setAuthenticated: (v: boolean) => void;
  setFrozen: (v: boolean) => void;
  setPrivacyLocked: (v: boolean) => void;
  setActiveModule: (m: string | null) => void;
  setEnvironment: (e: EnvironmentId) => void;
  setAudioState: (a: AudioState) => void;
  setQuality: (q: QualityPreference) => void;
  setEffectiveQuality: (q: EffectiveQuality) => void;
  setSoftwareGpu: (v: boolean) => void;
  setMotionEnabled: (v: boolean) => void;
  setTelemetry: (t: Partial<Pick<SessionState, "fps" | "gpuName" | "frameBudgetMs">>) => void;
  setWebglStats: (w: Partial<WebGLDiagnosticsTelemetry>) => void;
}

export const useSessionStore = create<SessionState>((set) => ({
  stage: "idle",
  bootError: null,

  integrity: { state: "pending" },
  vaultUnlocked: false,
  vaultInitialized: false,
  authenticated: false,

  frozen: false,
  privacyLocked: false,

  activeModule: null,
  environment: "minimal-studio",
  audioState: "offline",

  quality: "auto",
  effectiveQuality: "high",
  softwareGpu: false,
  motionEnabled: true,

  fps: 0,
  gpuName: null,
  frameBudgetMs: 16.6,
  webglStats: { ...DEFAULT_WEBGL_TELEMETRY },

  setStage: (stage) => set({ stage }),
  setBootError: (bootError) => set({ bootError, stage: bootError ? "error" : undefined }),
  setIntegrity: (integrity) => set({ integrity }),
  setVaultUnlocked: (vaultUnlocked) => set({ vaultUnlocked }),
  setVaultInitialized: (vaultInitialized) => set({ vaultInitialized }),
  setAuthenticated: (authenticated) => set({ authenticated }),
  setFrozen: (frozen) => set({ frozen }),
  setPrivacyLocked: (privacyLocked) => set({ privacyLocked }),
  setActiveModule: (activeModule) => set({ activeModule }),
  setEnvironment: (environment) => set({ environment }),
  setAudioState: (audioState) => set({ audioState }),
  setQuality: (quality) => set({ quality }),
  setEffectiveQuality: (effectiveQuality) => set({ effectiveQuality }),
  setSoftwareGpu: (v) => set({ softwareGpu: v }),
  setMotionEnabled: (motionEnabled) => set({ motionEnabled }),
  setTelemetry: (t) => set(t),
  setWebglStats: (w) =>
    set((s) => ({
      webglStats: { ...s.webglStats, ...w },
    })),
}));
