/* Adaptive quality & real-time WebGL telemetry — Section 2.9 (upgraded).
   Measures actual frame rate, smoothed frame time, draw calls, triangles,
   geometries, textures, shader programs, and estimated GPU memory pressure
   directly from Three.js WebGLRenderer (`gl.info`), publishing snapshots once
   per second without triggering per-frame React re-renders. */

import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { AdaptiveDpr, PerformanceMonitor } from "@react-three/drei";
import { useSessionStore } from "@/stores/session";
import type { EffectiveQuality } from "@/stores/session";

function resolveTier(
  preference: "auto" | "low" | "medium" | "high",
  budgetMs: number
): EffectiveQuality {
  if (preference === "high") return "high";
  if (preference === "medium") return "medium";
  if (preference === "low") return "low";
  if (budgetMs > 22) return "low";
  if (budgetMs > 17.5) return "medium";
  return "high";
}

function computeGpuMemoryMetrics(opts: {
  geometries: number;
  textures: number;
  triangles: number;
  programs: number;
  frameTimeMs: number;
  softwareGpu: boolean;
  lowQuality: boolean;
}): { estimateMb: number; pressurePct: number } {
  const nav =
    typeof navigator !== "undefined"
      ? (navigator as Navigator & { deviceMemory?: number })
      : undefined;
  const deviceMemGb =
    typeof nav?.deviceMemory === "number" && Number.isFinite(nav.deviceMemory)
      ? nav.deviceMemory
      : null;

  // Geometry buffers + procedural CanvasTexture atlases + FBO/bloom render targets
  const geoMb = opts.geometries * 0.38 + opts.triangles * 0.00014;
  const texMb = opts.textures * 2.4;
  const progMb = opts.programs * 0.35;
  const targetMb = opts.lowQuality ? 8 : 26;
  const estimateMb = Math.round((geoMb + texMb + progMb + targetMb) * 10) / 10;

  const budgetMb = opts.softwareGpu
    ? 140
    : deviceMemGb !== null
      ? Math.max(192, Math.min(1024, deviceMemGb * 96))
      : 384;

  const memRatio = Math.min(1, estimateMb / budgetMb);
  const frameRatio = opts.frameTimeMs > 0 ? Math.min(1, opts.frameTimeMs / 33.3) : 0;
  const pressurePct = Math.max(
    1,
    Math.min(100, Math.round(memRatio * 68 + frameRatio * 32))
  );
  return { estimateMb, pressurePct };
}

export function AdaptiveQuality({ children }: { children: React.ReactNode }) {
  const gl = useThree((s) => s.gl);
  const fpsRef = useRef({
    frames: 0,
    lastSampleAt: performance.now(),
    lastFrameAt: performance.now(),
    accumFrameMs: 0,
    fps: 0,
    contextLostCount: 0,
  });

  const quality = useSessionStore((s) => s.quality);
  const frameBudgetMs = useSessionStore((s) => s.frameBudgetMs);

  useFrame(() => {
    const r = fpsRef.current;
    const now = performance.now();
    const stepMs = now - r.lastFrameAt;
    r.lastFrameAt = now;
    r.frames += 1;
    if (stepMs > 0 && stepMs < 250) {
      r.accumFrameMs += stepMs;
    }
  });

  useEffect(() => {
    const canvas = gl.domElement;
    const onLost = () => {
      fpsRef.current.contextLostCount += 1;
      useSessionStore.getState().setTelemetry({ fps: 0 });
      useSessionStore.getState().setWebglStats({
        available: false,
        fps: 0,
        frameTimeMs: 0,
        frameBudgetPct: 0,
        contextLostCount: fpsRef.current.contextLostCount,
        lastEvent: "Context lost",
      });
    };
    const onRestored = () => {
      useSessionStore.getState().setWebglStats({
        available: true,
        contextLostCount: fpsRef.current.contextLostCount,
        lastEvent: "Context restored",
      });
    };
    canvas.addEventListener("webglcontextlost", onLost);
    canvas.addEventListener("webglcontextrestored", onRestored);

    const publish = () => {
      const r = fpsRef.current;
      const now = performance.now();
      const dt = now - r.lastSampleAt;
      r.lastSampleAt = now;
      const frames = r.frames;
      const fps = dt > 0 && frames > 0 ? Math.round(frames / (dt / 1000)) : 0;
      const avgFrameMs =
        frames > 0 && r.accumFrameMs > 0
          ? Math.round((r.accumFrameMs / frames) * 10) / 10
          : fps > 0
            ? Math.round((1000 / fps) * 10) / 10
            : 0;
      r.fps = fps;
      r.frames = 0;
      r.accumFrameMs = 0;

      const session = useSessionStore.getState();
      const info = gl.info;
      const isLost = gl.getContext().isContextLost();
      const drawCalls = info.render.calls;
      const triangles = info.render.triangles;
      const points = info.render.points;
      const lines = info.render.lines;
      const geometries = info.memory.geometries;
      const textures = info.memory.textures;
      const programs = info.programs?.length ?? 0;

      const mem = computeGpuMemoryMetrics({
        geometries,
        textures,
        triangles,
        programs,
        frameTimeMs: avgFrameMs,
        softwareGpu: session.softwareGpu,
        lowQuality: session.effectiveQuality === "low",
      });

      const targetFps = 60;
      const frameBudgetPct =
        avgFrameMs > 0 ? Math.min(200, Math.round((avgFrameMs / (1000 / targetFps)) * 100)) : 0;

      session.setTelemetry({ fps });
      session.setWebglStats({
        available: !isLost,
        webgl2: Boolean(gl.capabilities.isWebGL2),
        version: gl.capabilities.isWebGL2 ? "WebGL 2.0" : "WebGL 1.0",
        fps,
        targetFps,
        frameTimeMs: avgFrameMs,
        frameBudgetPct,
        drawCalls,
        triangles,
        points,
        lines,
        geometries,
        textures,
        programs,
        gpuMemoryEstimateMb: isLost ? 0 : mem.estimateMb,
        gpuMemoryPressurePct: isLost ? 0 : mem.pressurePct,
        contextLostCount: r.contextLostCount,
        lastEvent: isLost ? "Context lost" : frames > 0 ? "Active render" : "Demand idle",
      });
    };

    const immediate = setTimeout(publish, 250);
    const id = setInterval(publish, 1000);
    return () => {
      clearTimeout(immediate);
      clearInterval(id);
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
    };
  }, [gl]);

  useEffect(() => {
    const tier = resolveTier(quality, frameBudgetMs);
    useSessionStore.getState().setEffectiveQuality(tier);
  }, [quality, frameBudgetMs]);

  return (
    <>
      <AdaptiveDpr pixelated={false} />
      <PerformanceMonitor
        onDecline={() => useSessionStore.getState().setTelemetry({ frameBudgetMs: 24 })}
        onIncline={() => useSessionStore.getState().setTelemetry({ frameBudgetMs: 16.6 })}
        flipflops={3}
        bounds={(refreshrate) => (refreshrate > 90 ? [0.6, 1] : [0.45, 0.9])}
      >
        {children}
      </PerformanceMonitor>
    </>
  );
}