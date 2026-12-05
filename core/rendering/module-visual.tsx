/* Module mini-visuals â€” Section 4.1/4.2.
   Each module gets a small procedural 3D glyph shown on its glass card.
   Procedurally generated geometry (no DOM charts), spring-driven. Rendered
   lazily on first focus per the performance budget. */

import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { ModuleVisualKind } from "@/modules/registry";

function Bars({ count = 10, accent, spread = 0.16 }: { count?: number; accent: string; spread?: number }) {
  const ref = useRef<THREE.Group>(null);
  useFrame((state) => {
    if (!ref.current) return;
    const t = state.clock.elapsedTime;
    ref.current.children.forEach((child, i) => {
      const s = 0.15 + 0.85 * (0.5 + 0.5 * Math.sin(t * 1.6 + i * 0.9));
      child.scale.y = s * 0.5 + 0.18;
    });
  });
  return (
    <group ref={ref}>
      {Array.from({ length: count }, (_, i) => (
        <mesh key={i} position={[(i - (count - 1) / 2) * spread, 0.28, 0]}>
          <boxGeometry args={[0.07, 0.5, 0.07]} />
          <meshBasicMaterial color={accent} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

function Candles({ accent }: { accent: string }) {
  const ref = useRef<THREE.Group>(null);
  useFrame((state) => {
    if (!ref.current) return;
    const t = state.clock.elapsedTime;
    ref.current.children.forEach((child, i) => {
      const s = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * 1.2 + i * 1.3));
      child.scale.y = 0.1 + s * 0.5;
    });
  });
  return (
    <group ref={ref}>
      {Array.from({ length: 9 }, (_, i) => (
        <group key={i} position={[(i - 4) * 0.17, 0.3, 0]}>
          <mesh>
            <boxGeometry args={[0.09, 0.6, 0.06]} />
            <meshBasicMaterial color={accent} toneMapped={false} />
          </mesh>
          <mesh position={[0, 0.34, 0]}>
            <cylinderGeometry args={[0.012, 0.012, 0.12, 6]} />
            <meshBasicMaterial color="#d9e6ff" toneMapped={false} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

function Worlds({ accent }: { accent: string }) {
  const ref = useRef<THREE.Group>(null);
  useFrame((state, dt) => {
    if (!ref.current) return;
    ref.current.rotation.y += dt * 0.5;
    const t = state.clock.elapsedTime;
    ref.current.scale.setScalar(1 + Math.sin(t * 1.4) * 0.05);
  });
  return (
    <group ref={ref}>
      <mesh>
        <icosahedronGeometry args={[0.32, 1]} />
        <meshBasicMaterial color={accent} wireframe toneMapped={false} />
      </mesh>
      {[0, 1, 2].map((i) => (
        <mesh key={i} position={[Math.cos((i / 3) * Math.PI * 2) * 0.5, Math.sin((i / 3) * Math.PI * 2) * 0.5, 0]}>
          <sphereGeometry args={[0.05, 12, 12]} />
          <meshBasicMaterial color="#ffffff" toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

function Scoreboard({ accent }: { accent: string }) {
  return (
    <group>
      {[0, 1, 2].map((i) => (
        <mesh key={i} position={[(i - 1) * 0.24, 0.28, 0]} rotation={[0, i * 0.35 - 0.35, 0]}>
          <planeGeometry args={[0.18, 0.4]} />
          <meshBasicMaterial color={accent} transparent opacity={0.8} side={THREE.DoubleSide} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

function Timeline({ accent }: { accent: string }) {
  const ref = useRef<THREE.Group>(null);
  useFrame((state) => {
    if (!ref.current) return;
    const t = state.clock.elapsedTime;
    ref.current.children.forEach((child, i) => {
      child.position.y = 0.24 + 0.06 * Math.sin(t * 2 + i * 1.1);
    });
  });
  return (
    <group ref={ref}>
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.32, 0.36, 48]} />
        <meshBasicMaterial color={accent} toneMapped={false} />
      </mesh>
      {Array.from({ length: 8 }, (_, i) => {
        const a = (i / 8) * Math.PI * 2;
        return (
          <mesh key={i} position={[Math.cos(a) * 0.34, 0.28, Math.sin(a) * 0.34]}>
            <sphereGeometry args={[0.035, 10, 10]} />
            <meshBasicMaterial color="#ffffff" toneMapped={false} />
          </mesh>
        );
      })}
    </group>
  );
}

function Weather({ accent }: { accent: string }) {
  const ref = useRef<THREE.Group>(null);
  useFrame((state, dt) => {
    if (!ref.current) return;
    ref.current.position.y = 0.28 + Math.sin(state.clock.elapsedTime * 1.8) * 0.05;
    ref.current.children.forEach((c, i) => {
      c.rotation.z += dt * (0.4 + i * 0.1);
    });
  });
  return (
    <group ref={ref}>
      <mesh position={[-0.14, 0.1, 0]}>
        <sphereGeometry args={[0.13, 14, 14]} />
        <meshBasicMaterial color="#e8f4ff" transparent opacity={0.9} toneMapped={false} />
      </mesh>
      <mesh position={[0, 0.06, 0]}>
        <sphereGeometry args={[0.09, 14, 14]} />
        <meshBasicMaterial color="#e8f4ff" transparent opacity={0.9} toneMapped={false} />
      </mesh>
      <mesh position={[0.15, 0.1, 0]}>
        <sphereGeometry args={[0.1, 14, 14]} />
        <meshBasicMaterial color="#e8f4ff" transparent opacity={0.9} toneMapped={false} />
      </mesh>
      {[-0.2, -0.02, 0.16].map((x, i) => (
        <mesh key={i} position={[x, 0, 0]}>
          <coneGeometry args={[0.04, 0.16, 8]} />
          <meshBasicMaterial color={accent} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

function Stacks({ accent }: { accent: string }) {
  return (
    <group>
      {[0, 1, 2, 3].map((i) => (
        <mesh key={i} position={[(i - 1.5) * 0.2, 0.32 + i * 0.02, 0]} rotation={[0, (i - 1.5) * 0.12, 0]}>
          <planeGeometry args={[0.16, 0.22]} />
          <meshBasicMaterial color={accent} transparent opacity={0.9 - i * 0.16} side={THREE.DoubleSide} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

function Equalizer({ accent }: { accent: string }) {
  const ref = useRef<THREE.Group>(null);
  useFrame((state) => {
    if (!ref.current) return;
    const t = state.clock.elapsedTime;
    ref.current.children.forEach((child, i) => {
      const s = 0.5 + 0.5 * Math.sin(t * 3 + i * 0.6);
      child.scale.y = 0.08 + s * 0.6;
    });
  });
  return (
    <group ref={ref} position={[0, 0.3, 0]}>
      {Array.from({ length: 12 }, (_, i) => (
        <mesh key={i} position={[(i - 5.5) * 0.07, 0.24, 0]}>
          <boxGeometry args={[0.035, 0.6, 0.05]} />
          <meshBasicMaterial color={accent} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

function Diagnostics({ accent }: { accent: string }) {
  const needle = useRef<THREE.Mesh>(null);
  useFrame((state) => {
    if (!needle.current) return;
    const t = state.clock.elapsedTime;
    needle.current.rotation.z = -Math.PI * 0.75 + ((Math.sin(t * 0.7) + 1) / 2) * Math.PI * 0.5;
  });
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.3, 0.36, 48]} />
        <meshBasicMaterial color={accent} toneMapped={false} />
      </mesh>
      <mesh ref={needle} rotation={[0, 0, -Math.PI / 2]} position={[0, 0.3, 0]}>
        <boxGeometry args={[0.24, 0.02, 0.02]} />
        <meshBasicMaterial color="#ffffff" toneMapped={false} />
      </mesh>
      <mesh position={[0, 0.3, 0]}>
        <sphereGeometry args={[0.035, 10, 10]} />
        <meshBasicMaterial color="#d9e6ff" toneMapped={false} />
      </mesh>
    </group>
  );
}

function Cortex({ accent }: { accent: string }) {
  const ref = useRef<THREE.Group>(null);
  useFrame((state) => {
    if (!ref.current) return;
    const t = state.clock.elapsedTime;
    const s = 1 + Math.sin(t * 1.7) * 0.07;
    ref.current.scale.setScalar(s);
    ref.current.rotation.x += 0.004;
    ref.current.rotation.y += 0.006;
  });
  return (
    <group ref={ref}>
      <mesh>
        <icosahedronGeometry args={[0.3, 1]} />
        <meshBasicMaterial color={accent} wireframe toneMapped={false} />
      </mesh>
      <mesh>
        <sphereGeometry args={[0.12, 16, 16]} />
        <meshBasicMaterial color="#ffffff" transparent opacity={0.7} toneMapped={false} />
      </mesh>
    </group>
  );
}

export function ModuleVisual({ kind, accent, active }: { kind: ModuleVisualKind; accent: string; active: boolean }) {
  const glyph = (() => {
    switch (kind) {
      case "bars": return <Bars accent={accent} />;
      case "candles": return <Candles accent={accent} />;
      case "worlds": return <Worlds accent={accent} />;
      case "scoreboard": return <Scoreboard accent={accent} />;
      case "timeline": return <Timeline accent={accent} />;
      case "weather": return <Weather accent={accent} />;
      case "stacks": return <Stacks accent={accent} />;
      case "equalizer": return <Equalizer accent={accent} />;
      case "diagnostics": return <Diagnostics accent={accent} />;
      case "cortex": return <Cortex accent={accent} />;
      default: return null;
    }
  })();

  if (!glyph) return null;
  return <group scale={active ? 1.08 : 0.88}>{glyph}</group>;
}
