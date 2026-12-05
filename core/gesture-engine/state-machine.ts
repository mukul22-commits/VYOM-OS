/* Gesture state machine — Section 2.5 (improved).
   Casual gestures (rotate/expand/collapse/freeze) confirm immediately. Guarded
   gestures (fist → privacy lock, circle → open) must be *armed* by a first
   detection and confirmed by a second within a short window, so a stray hand
   can never lock the OS or launch modules by accident. Emits only confirmed
   hits; the caller feeds raw recognizer hits and reads the phase for the HUD. */

import type { GestureName } from "../security/permissions";
import type { GesturePhase } from "@/stores/gestures";

export interface MachineHit {
  name: GestureName;
  confidence: number;
  at: number;
}

/** Gestures that require arming before they are allowed to act. */
const GUARDED: GestureName[] = ["fist", "circle"];
const ARM_WINDOW_MS = 2500;

export class GestureStateMachine {
  private phase: GesturePhase = "idle";
  private armedGesture: GestureName | null = null;
  private armedAt = 0;

  /** Feed a raw recognizer hit; returns a confirmed hit or null (armed/ignored). */
  feed(hit: MachineHit): MachineHit | null {
    const now = performance.now();

    if (this.armedGesture && now - this.armedAt > ARM_WINDOW_MS) {
      this.reset();
    }

    if (GUARDED.includes(hit.name)) {
      if (this.armedGesture === hit.name) {
        this.reset();
        return hit; // second detection within the window — confirmed
      }
      this.armedGesture = hit.name;
      this.armedAt = now;
      this.phase = "armed";
      return null;
    }

    this.reset();
    return hit;
  }

  /** Abort any pending arm (e.g. privacy lock engaged). */
  disarm(): void {
    this.reset();
  }

  get state(): { phase: GesturePhase; armedGesture: GestureName | null } {
    return { phase: this.phase, armedGesture: this.armedGesture };
  }

  private reset(): void {
    this.phase = "idle";
    this.armedGesture = null;
    this.armedAt = 0;
  }
}