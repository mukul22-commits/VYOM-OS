/* Scene root — the 3D WebGL Canvas everything renders inside.
   Boots an infinite-volume spatial room with fog, particles, camera drift,
   Rapier physics, refractive 3D crystal glass carousel, selective bloom, and
   real-time WebGL telemetry. Removes 2D fallback deck and recovers directly
   into the 3D WebGL engine on context loss. */

import { Component, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Environment, Lightformer, Trail } from "@react-three/drei";
import { Physics } from "@react-three/rapier";
import * as THREE from "three";
import { useSessionStore } from "@/stores/session";
import { useGestureStore } from "@/stores/gestures";
import { useShellStore } from "@/stores/shell";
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
  const [capsReady, setCapsReady] = useState(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [canvasEpoch, setCanvasEpoch] = useState(0);
  const autoRecoveriesRef = useRef(0);

  useEffect(() => {
    const caps = detectBrowserCapabilities();
    const store = useSessionStore.getState();
    if (caps.softwareGpu || caps.lowEndDevice) {
      store.setSoftwareGpu(true);
      store.setQuality("low");
      store.setEffectiveQuality("low");
    }
    if (caps.prefersReducedMotion) {
      store.setMotionEnabled(false);
    }
    store.setTelemetry({
      gpuName: caps.webgl ? caps.gpuRenderer : "WebGL unavailable",
    });
    store.setWebglStats({
      available: caps.webgl,
      webgl2: caps.webgl2,
      version: caps.webgl2 ? "WebGL 2.0" : caps.webgl ? "WebGL 1.0" : "Unavailable",
      lastEvent: caps.webgl ? "Initialized" : "No WebGL context",
    });
    if (!caps.webgl) {
      setRecoveryError("WebGL hardware/software context unavailable in this browser.");
    }
    setCapsReady(true);
  }, []);

  if (!capsReady) {
    return null;
  }

  if (recoveryError) {
    if (!ready) {
      return null;
    }
    return (
      <div
        className="modal-overlay"
        style={{ zIndex: 5, pointerEvents: "auto" }}
        role="region"
        aria-label="3D Glass Engine Recovery"
      >
        <div className="modal">
          <div className="modal-title">3D GLASS ENGINE STANDBY</div>
          <div className="modal-sub">{recoveryError}</div>
          <div className="modal-actions">
            <button
              type="button"
              className="glass-btn primary"
              onClick={() => {
                setRecoveryError(null);
                setCanvasEpoch((n) => n + 1);
              }}
            >
              REBUILD 3D GLASS SCENE
            </button>
          </div>
        </div>
      </div>
    );
  }

  const demandLoop =
    stage === "vault" ||
    stage === "integrity" ||
    stage === "idle" ||
    !motionEnabled ||
    (softwareGpu && panel !== "none");

  return (
    <SceneErrorBoundary key={canvasEpoch} onError={(msg) => setRecoveryError(msg)}>
      <Canvas
        key={canvasEpoch}
        frameloop={demandLoop ? "demand" : "always"}
        shadows={false}
        dpr={softwareGpu ? 0.75 : lowQuality ? [0.6, 1.1] : [0.75, 1.8]}
        gl={{
          antialias: !lowQuality && !softwareGpu,
          powerPreference: "high-performance",
          alpha: true,
        }}
        onCreated={({ gl }) => {
          gl.setClearColor(0x000000, 0);
          gl.toneMapping = THREE.ACESFilmicToneMapping;
          gl.toneMappingExposure = 1.12;
          gl.domElement.addEventListener("webglcontextlost", (e) => {
            e.preventDefault();
            if (autoRecoveriesRef.current < 2) {
              autoRecoveriesRef.current += 1;
              setTimeout(() => {
                setRecoveryError(null);
                setCanvasEpoch((n) => n + 1);
              }, 350);
              return;
            }
            setRecoveryError("WebGL context lost — tap Rebuild to reinitialize the 3D crystal stage.");
          });
          gl.domElement.addEventListener("webglcontextrestored", () => {
            autoRecoveriesRef.current = 0;
            setRecoveryError(null);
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
          <hemisphereLight args={["#9bc4ff", "#071024", softwareGpu ? 0.9 : 0.65]} />
          {softwareGpu ? (
            <>
              <directionalLight position={[4, 6, 8]} intensity={1.1} color="#cfe5ff" />
              <directionalLight position={[-6, -2, -5]} intensity={0.45} color="#63d8ff" />
            </>
          ) : (
            <Environment resolution={lowQuality ? 64 : 128} frames={1}>
              <Lightformer intensity={2.6} position={[0, 6, 5]} scale={[9, 2.8, 1]} color="#b4d5ff" />
              <Lightformer intensity={1.8} position={[-7, 2.5, -4]} scale={[6, 3.2, 1]} color="#ffffff" />
              <Lightformer intensity={1.6} position={[7, 1.5, 3]} scale={[5, 3.2, 1]} color="#7ed8ff" />
              <Lightformer intensity={1.2} position={[0, -4, -5]} scale={[10, 2, 1]} color="#6f9cff" />
            </Environment>
          )}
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
