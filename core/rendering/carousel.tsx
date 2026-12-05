/* The Glass Carousel — Section 2.3.
   Ten cards on a circular rig. The rig itself is a Rapier kinematic body
   driven by a spring; a RigDriver turns store swipes into momentum + overshoot
   decay. Dropped cards become dynamic Rapier bodies and are reclaimed by the
   card's reclaim spring. */

import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { RigidBody, CuboidCollider } from "@react-three/rapier";
import * as THREE from "three";
import { useSceneStore } from "@/stores/scene";
import { useSessionStore } from "@/stores/session";
import { Spring, springPresets, Momentum } from "@/core/animation/springs";
import { Card, CARD_SLOT } from "./card";
import { MODULES } from "@/modules/registry";

/** Spring timeline: rigTarget + swipe velocity → visual rig angle. */
function RigDriver() {
  const angle = useRef(new Spring(springPresets.rig));
  const momentum = useRef(new Momentum(0.945));

  useFrame((_, dt) => {
    const frozen = useSessionStore.getState().frozen;
    if (frozen) return;

    const s = useSceneStore.getState();
    const vel = momentum.current.update(dt);

    angle.current.setTarget(s.rigTarget);
    const a = angle.current.update(dt) + vel * 0.12;

    s.setRigAngle(a);
  });

  return null;
}

export function Carousel() {
  const rigRef = useRef<THREE.Group>(null);
  const rigAngle = useSceneStore((s) => s.rigAngle);

  useFrame((_, dt) => {
    if (rigRef.current) {
      rigRef.current.rotation.y = useSceneStore.getState().rigAngle;
    }
  });

  return (
    <group>
      {/* the rig: one kinematic Rapier body, driven by spring target updates */}
      <RigidBody type="kinematicPosition" position={[0, 0, 0]} rotation={[0, rigAngle, 0]}>
        <group ref={rigRef} />
      </RigidBody>

      <RigDriver />

      {MODULES.map((config, i) => (
        <Card key={config.id} index={i} lazy={false} />
      ))}

      {/* invisible floor for dropped cards to settle on */}
      <CuboidCollider
        position={[0, CARD_SLOT.floorY - 0.5, 0]}
        args={[40, 0.5, 40]}
        restitution={0.4}
        friction={0.8}
      />
    </group>
  );
}
