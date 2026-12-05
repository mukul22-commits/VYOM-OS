/* Perpetual camera drift — Section 2.2.
   A slow Lissajous path with tiny rotational noise. Paused when the palm-freeze
   gesture engages, and eased toward focus when a module is focused. */

import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { useSessionStore } from "@/stores/session";
import { useSceneStore } from "@/stores/scene";

const BASE = { x: 0, y: 0.6, z: 15.4 };

export function CameraDrift() {
  const ampX = useRef({ x: BASE.x, y: BASE.y, z: BASE.z });

  useFrame((state, dt) => {
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.05) : 0;
    const session = useSessionStore.getState();
    const frozen = session.frozen;
    const reducedMotion = !session.motionEnabled;
    const focused = useSceneStore.getState().focusedModule !== null;
    const t = state.clock.elapsedTime;

    const cam = state.camera;
    let tx = BASE.x;
    let ty = BASE.y;
    let tz = BASE.z;
    let lookY = BASE.y;

    const drifting = !frozen && !reducedMotion;
    if (drifting) {
      tx += Math.sin(t * 0.13) * 1.6 + Math.sin(t * 0.31) * 0.4;
      ty += Math.sin(t * 0.17) * 0.55 + Math.cos(t * 0.41) * 0.25;
      tz += Math.sin(t * 0.11 + 1.2) * 0.8;
    }
    if (focused) {
      // ease toward the focused card in front of the user
      tz = 13.4;
      lookY = 0.48;
    }

    // spring toward target so drift is buoyant, not linear
    const k = safeDt > 0 ? 1 - Math.exp(-safeDt * 1.6) : 0;
    ampX.current.x += (tx - ampX.current.x) * k;
    ampX.current.y += (ty - ampX.current.y) * k;
    ampX.current.z += (tz - ampX.current.z) * k;

    cam.position.set(ampX.current.x, ampX.current.y, ampX.current.z);

    const nx = drifting ? Math.sin(t * 0.21) * 0.02 : 0;
    const ny = drifting ? Math.cos(t * 0.17) * 0.015 : 0;
    cam.rotation.z = cam.rotation.z + (nx - cam.rotation.z) * 0.08;
    cam.lookAt(0, lookY, 0);
    cam.rotation.z += ny;
  });

  return null;
}
