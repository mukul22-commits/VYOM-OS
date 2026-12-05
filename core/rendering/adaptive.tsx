/* Adaptive quality — Section 2.9 (upgraded).
   Frame-time governor: adjusts dpr (resolution), particle count, bloom quality,
   and postprocessing. A quality ladder resolves the user preference
   (auto/low/medium/high) against measured frame time and publishes the
   effective tier to the session store, where the scene consumes it. */

import { useEffect, useRef } from "react";
import { useFrame } from "@react-three/fiber";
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
  // auto: fast frames → high fidelity; slow frames step down
  if (budgetMs > 20) return "low";
  if (budgetMs > 17) return "medium";
  return "high";
}

export function AdaptiveQuality({ children }: { children: React.ReactNode }) {
  const fpsRef = useRef({ frames: 0, last: performance.now(), fps: 0 });

  const quality = useSessionStore((s) => s.quality);
  const frameBudgetMs = useSessionStore((s) => s.frameBudgetMs);

  useFrame(() => {
    fpsRef.current.frames += 1;
  });

  useEffect(() => {
    const id = setInterval(() => {
      const r = fpsRef.current;
      const now = performance.now();
      const dt = now - r.last;
      r.last = now;
      r.fps = dt > 0 ? Math.round(r.frames / (dt / 1000)) : 0;
      r.frames = 0;
      useSessionStore.getState().setTelemetry({ fps: r.fps });
    }, 1000);
    return () => clearInterval(id);
  }, []);

  // quality ladder: publish the resolved tier for the scene to consume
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