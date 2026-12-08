/* Glass card — Section 2.3/2.6.
   RoundedBox crystal pane + hollow neon bevel frame + module 3D glyph +
   frosted typography band showing Card Name, Tagline, and What This Card Does +
   selection pulse. Uses useEffect-managed CanvasTexture (React 19 Strict Mode safe)
   and DoubleSide material so text labels are always visible. */

import { useEffect, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { RoundedBox } from "@react-three/drei";
import { RigidBody } from "@react-three/rapier";
import * as THREE from "three";
import { useSceneStore } from "@/stores/scene";
import { useSessionStore } from "@/stores/session";
import { useGestureStore } from "@/stores/gestures";
import { useShellStore } from "@/stores/shell";
import { MODULES } from "@/modules/registry";
import { Spring, SpringVector3, springPresets } from "@/core/animation/springs";
import { GlassMaterial } from "./glass-material";
import { ModuleVisual } from "./module-visual";

const RADIUS = 7.4;
const INTERACTION_SPHERE = 5.4;
const FLOOR_Y = -7;

interface CardProps {
  index: number;
  lazy?: boolean;
}

export function Card({ index }: CardProps) {
  const config = MODULES[index];
  const phase = useRef(index * 1.37 + 0.6);

  const obj = useRef<THREE.Group>(null);
  const [mode, setMode] = useState<"orbit" | "dropped">("orbit");
  const modeRef = useRef<"orbit" | "dropped">("orbit");
  const dropStart = useRef(0);

  const pointerDownPos = useRef<{ x: number; y: number } | null>(null);
  const didDrag = useRef(false);

  const pos = useRef(new SpringVector3(springPresets.orbit));
  const rot = useRef(new SpringVector3(springPresets.orbit));
  const scale = useRef(new Spring(springPresets.idle));
  const floatAmp = useRef(0.11 + (index % 3) * 0.05);

  const camera = useThree((s) => s.camera);

  const cardState = useSceneStore((s) => s.cardStates[index]?.state ?? "idle");
  const lowQuality = useSessionStore((s) => s.softwareGpu || s.effectiveQuality === "low");
  const draggedCard = useSceneStore((s) => s.draggedCard);
  const dragNdc = useSceneStore((s) => s.dragNdc);
  const expandedModule = useSceneStore((s) => s.expandedModule);
  const focusedModule = useSceneStore((s) => s.focusedModule);
  const setDragged = useSceneStore((s) => s.setDragged);
  const setDragNdc = useSceneStore((s) => s.setDragNdc);
  const selectCard = useSceneStore((s) => s.selectCard);
  const setHovered = useSceneStore((s) => s.setHovered);
  const expandModule = useSceneStore((s) => s.expandModule);
  const collapseModule = useSceneStore((s) => s.collapseModule);
  const focusModule = useSceneStore((s) => s.focusModule);

  const dragged = draggedCard === index;
  const expanded = expandedModule === config.id;
  const focused = focusedModule === config.id;
  const recede = expandedModule !== null && !expanded && !focused;
  const active = expanded || focused;
  const highlighted = active || cardState === "hovered" || cardState === "selected";

  const targetPos = useRef(new THREE.Vector3());
  const currentPos = useRef(new THREE.Vector3());
  const currentRot = useRef(new THREE.Vector3());
  const slotVec = useRef(new THREE.Vector3());
  const snappedInit = useRef(false);

  useFrame((state, dt) => {
    const t = state.clock.elapsedTime;
    const s = useSceneStore.getState();
    const g = useGestureStore.getState();
    const motion = useSessionStore.getState().motionEnabled;

    // --- resolve target position ------------------------------------------
    const slotAngle = (index / MODULES.length) * Math.PI * 2 + s.rigAngle;
    const slot = slotVec.current;
    const floatOffset = motion ? Math.sin(t * 0.7 + phase.current) * floatAmp.current : 0;
    slot.set(
      Math.sin(slotAngle) * RADIUS,
      0.45 + floatOffset,
      Math.cos(slotAngle) * RADIUS
    );

    if (focused) {
      scale.current.setConfig(springPresets.focus);
      scale.current.setTarget(1.12);
      rot.current.setTarget(0, 0, 0);
      pos.current.setConfig(springPresets.focus);
      pos.current.setTarget(0, 0.52, RADIUS + 0.75);
    } else if (expanded) {
      scale.current.setConfig(springPresets.expanded);
      scale.current.setTarget(1.08);
      rot.current.setTarget(0, 0, 0);
      pos.current.setConfig(springPresets.expanded);
      pos.current.setTarget(0, 0.52, RADIUS + 0.55);
    } else if (dragged && (dragNdc || g.tracking !== "off")) {
      const ndc = dragNdc ?? (g.hand ? { x: g.hand.x, y: g.hand.y } : null);
      if (ndc) {
        const v = slotVec.current.set(ndc.x, ndc.y, 0.5).unproject(camera);
        const dir = v.sub(camera.position).normalize();
        const denom = dir.y;
        if (Math.abs(denom) > 1e-5) {
          const dist = (0.7 - camera.position.y) / denom;
          targetPos.current.copy(camera.position).addScaledVector(dir, dist);
        }
      }
      scale.current.setConfig(springPresets.dragging);
      scale.current.setTarget(1.15);
      rot.current.setTarget(0, 0, Math.sin(t * 3) * 0.03);
      pos.current.setConfig(springPresets.dragging);
      pos.current.setTarget(targetPos.current.x, targetPos.current.y, targetPos.current.z);
    } else {
      const faceOut = Math.atan2(slot.x, slot.z);
      const scl = recede ? 0.5 : cardState === "selected" ? 1.12 : cardState === "hovered" ? 1.06 : 1;
      scale.current.setConfig(springPresets.idle);
      scale.current.setTarget(scl);
      rot.current.setConfig(springPresets.idle);
      rot.current.setTarget(0, faceOut, 0);
      pos.current.setConfig(springPresets.orbit);
      pos.current.setTarget(slot.x, slot.y, slot.z);
    }

    if (!snappedInit.current) {
      snappedInit.current = true;
      const faceOut = Math.atan2(slot.x, slot.z);
      pos.current.snapTo(slot.x, slot.y, slot.z);
      rot.current.snapTo(0, faceOut, 0);
      scale.current.snapTo(1);
    }

    // --- update springs ----------------------------------------------------
    pos.current.update(dt, currentPos.current);
    rot.current.update(dt, currentRot.current);
    const sc = scale.current.update(dt);

    // --- physics handoff ---------------------------------------------------
    if (modeRef.current === "orbit") {
      if (obj.current) {
        obj.current.position.set(currentPos.current.x, currentPos.current.y, currentPos.current.z);
        obj.current.rotation.set(currentRot.current.x, currentRot.current.y, currentRot.current.z);
      }
    } else {
      if (obj.current) {
        const world = obj.current.position;
        const dist = Math.hypot(world.x, world.z);
        const settled =
          Math.abs(world.y - FLOOR_Y) < 0.35 && performance.now() - dropStart.current > 1200;
        if (dist > INTERACTION_SPHERE || settled) {
          modeRef.current = "orbit";
          setMode("orbit");
          pos.current.snapTo(world.x, world.y, world.z);
          pos.current.setTarget(slot.x, slot.y, slot.z);
        }
      }
    }

    if (obj.current) {
      obj.current.scale.set(sc, sc, sc);
    }
  });

  const updateDragNdcFromClient = (clientX: number, clientY: number, target: EventTarget | null) => {
    const el = target as HTMLElement | null;
    const rect = el?.getBoundingClientRect?.();
    if (!rect || rect.width === 0 || rect.height === 0) return;
    setDragNdc({
      x: ((clientX - rect.left) / rect.width) * 2 - 1,
      y: -((clientY - rect.top) / rect.height) * 2 + 1,
    });
  };

  const endDrag = () => {
    pointerDownPos.current = null;
    if (!didDrag.current) return;
    setDragged(null);
    setDragNdc(null);
    modeRef.current = "dropped";
    setMode("dropped");
    dropStart.current = performance.now();
  };

  const openTargetWorkspace = () => {
    const shell = useShellStore.getState();
    if (config.panel === "module-app") {
      shell.openModuleApp(config.id);
    } else if (config.panel !== "none") {
      shell.openPanel(config.panel);
    }
  };

  const edgeOpacity = active ? 0.85 : highlighted ? 0.68 : 0.42;

  return (
    <group>
      <RigidBody
        type={mode === "dropped" ? "dynamic" : "kinematicPosition"}
        colliders="cuboid"
        friction={0.7}
        restitution={0.35}
        position={[0, 0, 0]}
        rotation={[0, 0, 0]}
      >
        <group
          ref={obj}
          onPointerOver={(e) => {
            e.stopPropagation();
            if (!dragged) setHovered(index);
          }}
          onPointerOut={() => {
            setHovered(null);
            if (pointerDownPos.current && !didDrag.current) {
              pointerDownPos.current = null;
            }
          }}
          onPointerDown={(e) => {
            if (e.button === 2) return;
            const ne = e.nativeEvent as PointerEvent | undefined;
            didDrag.current = false;
            pointerDownPos.current = ne ? { x: ne.clientX, y: ne.clientY } : { x: 0, y: 0 };
          }}
          onPointerMove={(e) => {
            if (!pointerDownPos.current) return;
            const ne = e.nativeEvent as PointerEvent | undefined;
            if (!ne) return;
            const dx = ne.clientX - pointerDownPos.current.x;
            const dy = ne.clientY - pointerDownPos.current.y;
            if (!didDrag.current && Math.hypot(dx, dy) > 8) {
              didDrag.current = true;
              setDragged(index);
              modeRef.current = "dropped";
              setMode("dropped");
              dropStart.current = performance.now();
            }
            if (didDrag.current) {
              updateDragNdcFromClient(ne.clientX, ne.clientY, ne.target);
            }
          }}
          onPointerUp={() => endDrag()}
          onClick={(e) => {
            e.stopPropagation();
            if (didDrag.current) {
              didDrag.current = false;
              return;
            }
            if (focused || expanded) {
              openTargetWorkspace();
              collapseModule();
            } else {
              selectCard(index);
              expandModule(config.id, index);
            }
          }}
        >
          {/* Outer 3D beveled refractive crystal glass slab */}
          <RoundedBox args={[2.14, 3.14, 0.11]} radius={0.044} smoothness={lowQuality ? 3 : 6} renderOrder={2}>
            <GlassMaterial accent={config.accent} roughness={0.06} />
          </RoundedBox>

          {/* Inner recessed 3D optical core pane for dual-layer glass parallax depth */}
          <RoundedBox args={[1.92, 2.9, 0.038]} position={[0, 0, 0.012]} radius={0.022} smoothness={2} renderOrder={3}>
            <meshPhysicalMaterial
              color="#0a1c42"
              transparent
              opacity={0.18}
              roughness={0.12}
              metalness={0.12}
              clearcoat={0.85}
              clearcoatRoughness={0.08}
              envMapIntensity={1.25}
              depthWrite={false}
            />
          </RoundedBox>

          {/* Diagonal 3D glass sheen reflection band */}
          <mesh position={[-0.22, 0.45, 0.058]} rotation={[0, 0, -0.35]} renderOrder={4}>
            <planeGeometry args={[0.38, 2.6]} />
            <meshBasicMaterial
              color="#ffffff"
              transparent
              opacity={highlighted ? 0.1 : 0.05}
              blending={THREE.AdditiveBlending}
              depthWrite={false}
            />
          </mesh>

          {/* Physical 3D metallic-glass perimeter bevel rails & chamfered brackets */}
          <group position={[0, 0, 0.058]}>
            <mesh position={[0, 1.52, 0]} renderOrder={6}>
              <boxGeometry args={[2.04, 0.026, 0.022]} />
              <meshStandardMaterial
                color="#dcebff"
                metalness={0.82}
                roughness={0.16}
                emissive={config.accent}
                emissiveIntensity={highlighted ? 1.15 : edgeOpacity}
                toneMapped={false}
              />
            </mesh>
            <mesh position={[0, -1.52, 0]} renderOrder={6}>
              <boxGeometry args={[2.04, 0.026, 0.022]} />
              <meshStandardMaterial
                color="#dcebff"
                metalness={0.82}
                roughness={0.16}
                emissive={config.accent}
                emissiveIntensity={highlighted ? 0.95 : edgeOpacity * 0.8}
                toneMapped={false}
              />
            </mesh>
            <mesh position={[-1.02, 0, 0]} renderOrder={6}>
              <boxGeometry args={[0.026, 3.02, 0.022]} />
              <meshStandardMaterial
                color="#dcebff"
                metalness={0.82}
                roughness={0.16}
                emissive={config.accent}
                emissiveIntensity={highlighted ? 1.05 : edgeOpacity * 0.88}
                toneMapped={false}
              />
            </mesh>
            <mesh position={[1.02, 0, 0]} renderOrder={6}>
              <boxGeometry args={[0.026, 3.02, 0.022]} />
              <meshStandardMaterial
                color="#dcebff"
                metalness={0.82}
                roughness={0.16}
                emissive={config.accent}
                emissiveIntensity={highlighted ? 1.05 : edgeOpacity * 0.88}
                toneMapped={false}
              />
            </mesh>
            {[
              [-0.96, 1.46],
              [0.96, 1.46],
              [-0.96, -1.46],
              [0.96, -1.46],
            ].map(([cx, cy], idx) => (
              <mesh key={idx} position={[cx, cy, 0.008]} renderOrder={7}>
                <boxGeometry args={[0.09, 0.09, 0.032]} />
                <meshStandardMaterial
                  color="#eef5ff"
                  metalness={0.9}
                  roughness={0.12}
                  emissive={config.accent}
                  emissiveIntensity={highlighted ? 1.25 : 0.45}
                  toneMapped={false}
                />
              </mesh>
            ))}
          </group>

          {/* Top category badge on glass header */}
          <LabelPlane
            text={config.category.toUpperCase()}
            color="#a9c5ff"
            position={[0, 1.24, 0.068]}
            height={0.14}
            fontSize={36}
          />

          {/* Procedural 3D module glyph inside card window */}
          <group position={[0, 0.44, 0.095]} scale={0.82}>
            <ModuleVisual kind={config.visual} accent={config.accent} active={highlighted} />
          </group>

          {/* Crisp frosted glass title + explicit role/work bands */}
          <LabelPlane
            text={config.name.toUpperCase()}
            color={config.accent}
            position={[0, -0.58, 0.068]}
            height={0.32}
            bold
            accent={config.accent}
          />
          <LabelPlane
            text={config.tagline}
            color="#e6f0ff"
            position={[0, -0.94, 0.068]}
            height={0.16}
            fontSize={42}
          />
          <LabelPlane
            text={config.work}
            color="#9dc2ff"
            position={[0, -1.24, 0.068]}
            height={0.22}
            fontSize={32}
            maxLines={2}
            cardBg
          />

          {/* Selection pulse ring */}
          {(cardState === "selected" || active) && (
            <SelectionPulse color={config.accent} active={active} />
          )}
        </group>
      </RigidBody>
    </group>
  );
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = "";
  for (const word of words) {
    const test = cur ? `${cur} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && cur) {
      lines.push(cur);
      cur = word;
      if (lines.length >= maxLines - 1) break;
    } else {
      cur = test;
    }
  }
  if (cur) lines.push(cur);
  return lines.slice(0, maxLines);
}

function LabelPlane({
  text,
  color,
  position,
  height,
  bold = false,
  accent,
  fontSize,
  maxLines = 1,
  cardBg = false,
}: {
  text: string;
  color: string;
  position: [number, number, number];
  height: number;
  bold?: boolean;
  accent?: string;
  fontSize?: number;
  maxLines?: number;
  cardBg?: boolean;
}) {
  const [texture, setTexture] = useState<THREE.CanvasTexture | null>(null);

  useEffect(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1024;
    canvas.height = maxLines > 1 ? 192 : 128;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (bold || cardBg) {
        const grad = ctx.createLinearGradient(0, 0, canvas.width, 0);
        grad.addColorStop(0, "rgba(8, 18, 42, 0.08)");
        grad.addColorStop(0.15, "rgba(10, 22, 50, 0.62)");
        grad.addColorStop(0.85, "rgba(10, 22, 50, 0.62)");
        grad.addColorStop(1, "rgba(8, 18, 42, 0.08)");
        ctx.fillStyle = grad;
        ctx.fillRect(40, 10, canvas.width - 80, canvas.height - 20);
        if (accent) {
          ctx.fillStyle = accent;
          ctx.globalAlpha = 0.55;
          ctx.fillRect(120, 10, canvas.width - 240, 4);
          ctx.globalAlpha = 1;
        }
      }
      const px = fontSize ?? (bold ? 68 : 42);
      ctx.font = `${bold ? "700" : "500"} ${px}px system-ui, -apple-system, sans-serif`;
      ctx.fillStyle = color;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.shadowColor = bold ? color : "rgba(0,0,0,0.8)";
      ctx.shadowBlur = bold ? 14 : 6;

      if (maxLines > 1) {
        const lines = wrapLines(ctx, text, canvas.width - 140, maxLines);
        const lineHeight = px * 1.25;
        const startY = canvas.height / 2 - ((lines.length - 1) * lineHeight) / 2;
        lines.forEach((line, i) => {
          ctx.fillText(line, canvas.width / 2, startY + i * lineHeight);
        });
      } else {
        ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 2);
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    setTexture(tex);

    return () => {
      tex.dispose();
    };
  }, [text, color, bold, accent, fontSize, maxLines, cardBg]);

  if (!texture) return null;

  const width = maxLines > 1 ? height * 8.2 : height * 7.2;

  return (
    <mesh position={position} renderOrder={10}>
      <planeGeometry args={[Math.min(1.92, width), height]} />
      <meshBasicMaterial
        map={texture}
        transparent
        side={THREE.DoubleSide}
        depthWrite={false}
        toneMapped={false}
      />
    </mesh>
  );
}

function SelectionPulse({ color, active }: { color: string; active: boolean }) {
  const ref = useRef<THREE.Mesh>(null);
  const pulse = useRef(new Spring({ stiffness: 60, damping: 12 }));

  useFrame((state, dt) => {
    if (!ref.current) return;
    pulse.current.setTarget(active ? 1 : 0.35);
    const v = pulse.current.update(dt);
    const s = 1.15 + v * 0.5 + Math.sin(state.clock.elapsedTime * 4) * 0.05;
    ref.current.scale.set(s, s, s);
    (ref.current.material as THREE.MeshBasicMaterial).opacity = 0.5 * v;
  });

  return (
    <mesh ref={ref} position={[0, 0, -0.06]} rotation={[0, 0, 0]}>
      <ringGeometry args={[0.98, 1.0, 48]} />
      <meshBasicMaterial color={color} transparent opacity={0.5} blending={THREE.AdditiveBlending} depthWrite={false} />
    </mesh>
  );
}

export const CARD_SLOT = { radius: RADIUS, interactionSphere: INTERACTION_SPHERE, floorY: FLOOR_Y };
