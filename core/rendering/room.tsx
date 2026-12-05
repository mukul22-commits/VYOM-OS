/* The Room — Section 2.2.
   Layered volumetric fog, soft rotating god-ray shafts, blue rim light with
   white fill. No walls, no stars, no galaxies — living light only. Orange is
   reserved for warnings (drawn separately when privacyLocked). */

import { useRef, useMemo } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { useSessionStore } from "@/stores/session";
import type { EnvironmentId } from "@/stores/session";

/* Per-environment tints. "minimal-studio" is the current, default look and is
   kept byte-identical; the others are subtle hue/opacity shifts. */
const ENV_TINTS: Record<EnvironmentId, { shaft: string; fog: string; fogMid: string; fogDeep: string; rim: string; fill: string; ambient: string; fogOpacity: number }> = {
  "minimal-studio": { shaft: "#8fb8ff", fog: "#274b7a", fogMid: "#1c3a66", fogDeep: "#335c96", rim: "#5a9bff", fill: "#ffffff", ambient: "#cfe3ff", fogOpacity: 1 },
  "dark-lab": { shaft: "#7d9ef0", fog: "#1e2f52", fogMid: "#16263f", fogDeep: "#283d63", rim: "#4f7fe0", fill: "#d9e6ff", ambient: "#b8cdf5", fogOpacity: 0.9 },
  "glass-observatory": { shaft: "#9fd0ff", fog: "#2c4f82", fogMid: "#20406a", fogDeep: "#3a5f94", rim: "#6fa8ff", fill: "#ffffff", ambient: "#d9e9ff", fogOpacity: 1.05 },
  "industrial-command": { shaft: "#7ba0c9", fog: "#22334a", fogMid: "#18263a", fogDeep: "#2c405c", rim: "#4d7ba8", fill: "#e6edf5", ambient: "#b9c9dc", fogOpacity: 1.1 },
  "ocean-platform": { shaft: "#8fd4e8", fog: "#1f4a5e", fogMid: "#16394a", fogDeep: "#2a5d72", rim: "#55a8c9", fill: "#ffffff", ambient: "#c4ecf5", fogOpacity: 1.1 },
  "fog-chamber": { shaft: "#9aa8c8", fog: "#2b3550", fogMid: "#1f2740", fogDeep: "#374463", rim: "#6a7fae", fill: "#e8ecf5", ambient: "#c6d0e6", fogOpacity: 1.2 },
};

function FogLayer({ color, y, height, opacity, speed }: {
  color: string;
  y: number;
  height: number;
  opacity: number;
  speed: number;
}) {
  const ref = useRef<THREE.Mesh>(null);
  const uniforms = useMemo(
    () => ({
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: opacity },
      uTime: { value: 0 },
    }),
    [color, opacity]
  );
  useFrame((_, dt) => {
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.05) : 0;
    uniforms.uTime.value += safeDt * speed;
    if (ref.current) {
      ref.current.position.x = Math.sin(uniforms.uTime.value * 0.02) * 3;
    }
  });
  return (
    <mesh ref={ref} position={[0, y, 0]}>
      <planeGeometry args={[80, 14]} />
      <shaderMaterial
        vertexShader={`
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `}
        fragmentShader={`
          uniform vec3 uColor;
          uniform float uOpacity;
          uniform float uTime;
          varying vec2 vUv;
          float fbm(vec2 p) {
            float v = 0.0;
            float a = 0.5;
            for (int i = 0; i < 4; i++) {
              v += a * sin(p.x * 1.2 + uTime + float(i) * 1.7) * sin(p.y * 0.9 + uTime * 0.8 + float(i) * 2.3);
              p = p * 2.0;
              a *= 0.5;
            }
            return v;
          }
          void main() {
            float n = fbm(vUv * vec2(4.0, 1.0));
            float band = smoothstep(0.0, 0.35, vUv.y) * smoothstep(1.0, 0.65, vUv.y);
            float alpha = band * (0.28 + n * 0.22) * uOpacity;
            gl_FragColor = vec4(uColor, alpha);
          }
        `}
        transparent
        depthWrite={false}
        side={THREE.DoubleSide}
        uniforms={uniforms}
      />
    </mesh>
  );
}

export function Room() {
  const privacyLocked = useSessionStore((s) => s.privacyLocked);
  const environment = useSessionStore((s) => s.environment);
  const softwareGpu = useSessionStore((s) => s.softwareGpu);
  const effectiveQuality = useSessionStore((s) => s.effectiveQuality);
  const lightRoom = softwareGpu || effectiveQuality === "low";
  const tint = ENV_TINTS[environment] ?? ENV_TINTS["minimal-studio"];
  const shafts = useRef<THREE.Group>(null);

  useFrame((state, dt) => {
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.05) : 0;
    if (shafts.current && !useSessionStore.getState().frozen) {
      shafts.current.rotation.y += safeDt * 0.012;
      shafts.current.rotation.z = Math.sin(state.clock.elapsedTime * 0.05) * 0.06;
    }
  });

  return (
    <group>
      {/* god-ray shafts */}
      <group ref={shafts}>
        {[0, 1, 2].map((i) => (
          <mesh
            key={i}
            position={[Math.sin(i * 2.1) * 6, 3 + i * 0.6, Math.cos(i * 2.1) * 6]}
            rotation={[Math.PI / 2.6, i * 1.2, 0.3 + i * 0.4]}
          >
            <coneGeometry args={[1.6, 11, 6, 1, true]} />
            <meshBasicMaterial
              color={tint.shaft}
              transparent
              opacity={0.045}
              side={THREE.DoubleSide}
              depthWrite={false}
              blending={THREE.AdditiveBlending}
            />
          </mesh>
        ))}
      </group>

      {/* layered fog (subtle veil so live dashboard wallpaper shines through) */}
      <FogLayer color={tint.fog} y={-2} height={9} opacity={0.18 * tint.fogOpacity} speed={0.3} />
      {!lightRoom && (
        <>
          <FogLayer color={tint.fogMid} y={3} height={10} opacity={0.14} speed={0.45} />
          <FogLayer color={tint.fogDeep} y={-6} height={14} opacity={0.2 * tint.fogOpacity} speed={0.22} />
        </>
      )}

      {/* rim + fill lights */}
      <ambientLight intensity={0.4} color={tint.ambient} />
      <directionalLight position={[-8, 9, 6]} intensity={1.5} color={tint.rim} />
      <pointLight position={[6, -4, -8]} intensity={0.6} color={tint.fill} />
      <pointLight position={[0, 0, 0]} intensity={0.4} color="#9fb9ff" />

      {/* warning state: the only orange element */}
      {privacyLocked && (
        <pointLight position={[0, 1.5, 3]} intensity={2.2} color="#ff7a3c" />
      )}

      {/* subtle floor haze for depth cue */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -8, 0]}>
        <circleGeometry args={[30, 48]} />
        <meshBasicMaterial color="#0a1733" transparent opacity={0.16} depthWrite={false} />
      </mesh>
    </group>
  );
}
