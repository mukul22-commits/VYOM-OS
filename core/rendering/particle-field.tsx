/* Drifting particle field — Section 2.2.
   GPU-instanced points (~3k) with curl-like drift, blue-white palette. No
   per-particle draw calls. Particle count adapts to the quality ladder. */

import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { useSessionStore } from "@/stores/session";

const MAX_PARTICLES = 4096;

function buildPositions(count: number): Float32Array {
  const pos = new Float32Array(count * 3);
  const rng = mulberry32(1337);
  for (let i = 0; i < count; i++) {
    const r = Math.cbrt(rng()) * 22;
    const theta = rng() * Math.PI * 2;
    const phi = Math.acos(2 * rng() - 1);
    pos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    pos[i * 3 + 1] = r * Math.cos(phi) * 0.7;
    pos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
  }
  return pos;
}

function buildColors(count: number): Float32Array {
  const colors = new Float32Array(count * 3);
  const rng = mulberry32(4242);
  const palette = [
    new THREE.Color("#9fc3ff"),
    new THREE.Color("#6f96e8"),
    new THREE.Color("#ffffff"),
    new THREE.Color("#4d7fd6"),
  ];
  for (let i = 0; i < count; i++) {
    const c = palette[Math.floor(rng() * palette.length)].clone();
    const f = 0.55 + rng() * 0.45;
    colors[i * 3] = c.r * f;
    colors[i * 3 + 1] = c.g * f;
    colors[i * 3 + 2] = c.b * f;
  }
  return colors;
}

export function ParticleField({ count = 3000 }: { count?: number }) {
  const ref = useRef<THREE.Points>(null);
  const geometry = useMemo(() => {
    const n = Math.min(count, MAX_PARTICLES);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(buildPositions(n), 3));
    geo.setAttribute("color", new THREE.BufferAttribute(buildColors(n), 3));
    return geo;
  }, [count]);

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uPixelRatio: { value: 1 },
    }),
    []
  );

  useFrame((state, dt) => {
    const session = useSessionStore.getState();
    if (!session.frozen && session.motionEnabled) {
      uniforms.uTime.value += dt;
    }
    if (ref.current) {
      const mat = ref.current.material as THREE.ShaderMaterial;
      mat.uniforms.uTime.value = uniforms.uTime.value;
      if (!session.frozen && session.motionEnabled) {
        ref.current.rotation.y += dt * 0.008;
      }
    }
  });

  return (
    <points ref={ref} geometry={geometry}>
      <shaderMaterial
        vertexShader={`
          uniform float uTime;
          attribute vec3 color;
          varying vec3 vColor;
          void main() {
            vColor = color;
            vec3 p = position;
            p.x += sin(uTime * 0.18 + p.z * 0.5) * 0.4;
            p.y += cos(uTime * 0.14 + p.x * 0.6) * 0.35;
            p.z += sin(uTime * 0.2 + p.y * 0.4) * 0.4;
            vec4 mv = modelViewMatrix * vec4(p, 1.0);
            gl_PointSize = (2.2 * (1.0 + sin(uTime * 0.9 + p.x))) / -mv.z;
            gl_Position = projectionMatrix * mv;
          }
        `}
        fragmentShader={`
          varying vec3 vColor;
          void main() {
            vec2 c = gl_PointCoord - 0.5;
            float d = length(c);
            float a = smoothstep(0.5, 0.1, d) * 0.85;
            if (a < 0.01) discard;
            gl_FragColor = vec4(vColor, a);
          }
        `}
        transparent
        depthWrite={false}
        blending={THREE.AdditiveBlending}
        uniforms={uniforms}
      />
    </points>
  );
}

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
