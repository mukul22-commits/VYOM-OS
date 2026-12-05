/* Scene root — the Canvas everything renders inside.
   Boots a single infinite-volume room with fog, particles, camera drift,
   Rapier physics, glass carousel, selective bloom, and adaptive quality.
   Includes WebGL capability probing, React ErrorBoundary, context-loss
   fallback, and an interactive 2D glassmorphic card deck fallback when
   WebGL is unavailable or fails on constrained/hardened browsers. */

import { Component, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Environment, Lightformer, Trail } from "@react-three/drei";
import { Physics } from "@react-three/rapier";
import * as THREE from "three";
import { ChevronLeft, ChevronRight, ExternalLink, Layers } from "lucide-react";
import { useSessionStore } from "@/stores/session";
import { useGestureStore } from "@/stores/gestures";
import { useSceneStore } from "@/stores/scene";
import { useShellStore } from "@/stores/shell";
import { MODULES } from "@/modules/registry";
import { detectBrowserCapabilities } from "@/core/platform/capabilities";
import { Room } from "./room";
import { ParticleField } from "./particle-field";
import { CameraDrift } from "./camera-drift";
import { Carousel } from "./carousel";
import { Fx } from "./fx";
import { AdaptiveQuality } from "./adaptive";
import { SceneProbe } from "./scene-probe";

const NOFX =
  typeof window !== "undefined" && new URLSearchParams(window.location.search).has("nofx");

const PROBE =
  typeof window !== "undefined" && new URLSearchParams(window.location.search).get("probe") === "1";

function HandTrail() {
  const camera = useThree((s) => s.camera);
  const hand = useGestureStore((s) => s.hand);
  const tracking = useGestureStore((s) => s.tracking);
  const sphere = useRef<THREE.Mesh>(null);
  const tmp = useRef(new THREE.Vector3());

  useEffect(() => {
    void camera;
  }, [camera]);

  useFrame(() => {
    if (!sphere.current) return;
    if (tracking !== "tracking" || !hand) {
      sphere.current.visible = false;
      return;
    }
    sphere.current.visible = true;
    const v = tmp.current.set(hand.x, hand.y, 0.5).unproject(camera);
    const dir = v.sub(camera.position).normalize();
    const denom = dir.y;
    if (Math.abs(denom) < 1e-5) return;
    const dist = (0.7 - camera.position.y) / denom;
    sphere.current.position.copy(camera.position).addScaledVector(dir, dist);
  });

  return (
    <Trail width={0.14} length={5} color="#7fb4ff" attenuation={(t) => t * t}>
      <mesh ref={sphere}>
        <sphereGeometry args={[0.02, 8, 8]} />
        <meshBasicMaterial color="#cfe0ff" transparent opacity={0.9} />
      </mesh>
    </Trail>
  );
}

function ParticleCount() {
  const quality = useSessionStore((s) => s.effectiveQuality);
  const [count, setCount] = useState(3000);
  useEffect(() => {
    setCount(quality === "high" ? 3000 : quality === "medium" ? 1800 : 700);
  }, [quality]);
  return <ParticleField count={count} />;
}

interface BoundaryProps {
  onError: (reason: string) => void;
  children: ReactNode;
}

class SceneErrorBoundary extends Component<BoundaryProps, { hasError: boolean }> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(err: unknown) {
    this.props.onError(err instanceof Error ? err.message : "3D WebGL renderer failed");
  }

  render() {
    if (this.state.hasError) return null;
    return this.props.children;
  }
}

export function SpatialFallbackDeck({ reason }: { reason: string }) {
  const selectedCard = useSceneStore((s) => s.selectedCard) ?? 0;
  const selectCard = useSceneStore((s) => s.selectCard);
  const openModule = useSceneStore((s) => s.openModule);
  const openPanel = useShellStore((s) => s.openPanel);
  const openModuleApp = useShellStore((s) => s.openModuleApp);

  const safeIdx = ((selectedCard % MODULES.length) + MODULES.length) % MODULES.length;
  const active = MODULES[safeIdx];

  const activateModule = (idx: number) => {
    const mod = MODULES[idx];
    if (!mod) return;
    openModule(idx);
    if (mod.panel === "module-app") openModuleApp(mod.id);
    else if (mod.panel !== "none") openPanel(mod.panel);
  };

  return (
    <section
      className="spatial-fallback-deck"
      aria-label="2D Spatial Card Deck (WebGL fallback)"
      data-testid="spatial-fallback-deck"
    >
      <div className="spatial-fallback-header">
        <span className="spatial-fallback-badge">
          <Layers size={13} /> 2D COMPATIBILITY DECK · {reason}
        </span>
      </div>

      <div className="spatial-fallback-stage">
        <button
          type="button"
          className="glass-btn spatial-nav-btn"
          aria-label="Previous glass card"
          onClick={() => selectCard((safeIdx - 1 + MODULES.length) % MODULES.length)}
        >
          <ChevronLeft size={16} />
        </button>

        <div
          className="spatial-fallback-focus"
          style={{ ["--acc" as string]: active.accent }}
        >
          <div className="spatial-fallback-cat">{active.category.toUpperCase()}</div>
          <h2 className="spatial-fallback-title">{active.name.toUpperCase()}</h2>
          <p className="spatial-fallback-tagline">{active.tagline}</p>
          <p className="spatial-fallback-work">{active.work}</p>
          <button
            type="button"
            className="glass-btn primary"
            onClick={() => activateModule(safeIdx)}
          >
            <ExternalLink size={13} /> OPEN {active.name.toUpperCase()}
          </button>
        </div>

        <button
          type="button"
          className="glass-btn spatial-nav-btn"
          aria-label="Next glass card"
          onClick={() => selectCard((safeIdx + 1) % MODULES.length)}
        >
          <ChevronRight size={16} />
        </button>
      </div>

      <div className="spatial-fallback-strip" role="listbox" aria-label="Glass cards">
        {MODULES.map((m, idx) => (
          <button
            key={m.id}
            type="button"
            role="option"
            aria-selected={idx === safeIdx}
            className={`spatial-fallback-pill ${idx === safeIdx ? "selected" : ""}`}
            style={{ ["--acc" as string]: m.accent }}
            onClick={() => {
              selectCard(idx);
              if (idx === safeIdx) activateModule(idx);
            }}
          >
            <span className="spatial-fallback-pill-name">{m.name}</span>
            <span className="spatial-fallback-pill-cat">{m.category.split(" ")[0]}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

export function SpatialScene() {
  const stage = useSessionStore((s) => s.stage);
  const ready = stage === "ready";
  const privacyLocked = useSessionStore((s) => s.privacyLocked);
  const quality = useSessionStore((s) => s.effectiveQuality);
  const lowQuality = quality === "low";
  const softwareGpu = useSessionStore((s) => s.softwareGpu);
  const qualityPreference = useSessionStore((s) => s.quality);
  const motionEnabled = useSessionStore((s) => s.motionEnabled);
  const panel = useShellStore((s) => s.panel);
  const [fallbackReason, setFallbackReason] = useState<string | null>(null);

  useEffect(() => {
    const caps = detectBrowserCapabilities();
    if (caps.softwareGpu || caps.lowEndDevice) {
      useSessionStore.getState().setSoftwareGpu(true);
      useSessionStore.getState().setQuality("low");
    }
    if (caps.prefersReducedMotion) {
      useSessionStore.getState().setMotionEnabled(false);
    }
    if (!caps.webgl) {
      setFallbackReason(
        caps.gpuRenderer === "fallback2d-forced"
          ? "Compatibility mode"
          : "WebGL unavailable"
      );
      useSessionStore.getState().setTelemetry({ gpuName: caps.gpuRenderer });
    }
  }, []);

  if (fallbackReason) {
    return <SpatialFallbackDeck reason={fallbackReason} />;
  }

  const demandLoop =
    stage === "vault" ||
    stage === "integrity" ||
    stage === "idle" ||
    !motionEnabled ||
    (softwareGpu && panel !== "none");

  return (
    <SceneErrorBoundary onError={(msg) => setFallbackReason(msg)}>
      <Canvas
        frameloop={demandLoop ? "demand" : "always"}
        shadows={false}
        dpr={softwareGpu ? 0.65 : lowQuality ? [0.5, 1] : [0.6, 1.6]}
        gl={{
          antialias: !lowQuality && !softwareGpu,
          powerPreference: "high-performance",
          alpha: true,
        }}
        onCreated={({ gl }) => {
          gl.setClearColor(0x000000, 0);
          gl.domElement.addEventListener("webglcontextlost", (e) => {
            e.preventDefault();
            setFallbackReason("WebGL context lost");
          });
        }}
        camera={{ position: [0, 0.65, 15.4], fov: 50, near: 0.1, far: 120 }}
        style={{
          position: "absolute",
          inset: 0,
          zIndex: 1,
          background: "transparent",
          touchAction: "none",
        }}
      >
        <fog attach="fog" args={["#04081a", 18, 42]} />

        <AdaptiveQuality>
          {PROBE && <SceneProbe />}
          <Room />
          <ParticleCount />
          <Physics gravity={[0, -9.8, 0]}>
            <Carousel />
          </Physics>
          <CameraDrift />
          {ready && !privacyLocked && <HandTrail />}
          <hemisphereLight args={["#9bc4ff", "#071024", 0.55]} />
          <Environment resolution={lowQuality ? 64 : 128} frames={1}>
            <Lightformer intensity={2.4} position={[0, 5, 4]} scale={[8, 2.5, 1]} color="#9ec8ff" />
            <Lightformer intensity={1.6} position={[-6, 2, -4]} scale={[5, 3, 1]} color="#ffffff" />
            <Lightformer intensity={1.4} position={[6, 1, 2]} scale={[4, 3, 1]} color="#7ed8ff" />
            <Lightformer intensity={1.1} position={[0, -4, -5]} scale={[10, 2, 1]} color="#6f9cff" />
          </Environment>
          {/* Post-processing blacks out entire scenes on some software/broken
              GPU drivers, and GPU-string detection is racy — so bloom is now
              OPT-IN: only an explicit "high" preference on a healthy GPU.
              Everyone else renders un-bloomed but CORRECT. */}
          {qualityPreference === "high" && !softwareGpu && !NOFX && (
            <Suspense fallback={null}>
              <Fx />
            </Suspense>
          )}
        </AdaptiveQuality>
      </Canvas>
    </SceneErrorBoundary>
  );
}
