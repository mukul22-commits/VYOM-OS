import { create } from "zustand";
import type { GestureName } from "@/core/security/permissions";

export type TrackingStatus = "off" | "requesting" | "searching" | "tracking" | "fallback";

export interface HandPose {
  x: number;
  y: number; // NDC
  z: number;
  pinch: number; // 0..1 (0 = pinched)
  open: number; // 0..1
  confidence: number;
  fps: number;
}

export interface GestureEvent {
  name: GestureName;
  confidence: number;
  at: number;
}

export type GesturePhase = "idle" | "armed" | "confirming";

interface GestureState {
  tracking: TrackingStatus;
  hand: HandPose | null;
  lastGesture: GestureEvent | null;
  trailHistory: { x: number; y: number; z: number }[];

  /** State-machine phase for guarded gestures (e.g. fist → privacy lock). */
  phase: GesturePhase;
  armedGesture: GestureName | null;

  setTracking: (t: TrackingStatus) => void;
  setHand: (h: HandPose | null) => void;
  pushGesture: (name: GestureName, confidence: number) => void;
  clearTrail: () => void;
  setPhase: (p: GesturePhase, armed?: GestureName | null) => void;
}

export const useGestureStore = create<GestureState>((set) => ({
  tracking: "off",
  hand: null,
  lastGesture: null,
  trailHistory: [],

  phase: "idle",
  armedGesture: null,

  setTracking: (tracking) => set({ tracking }),
  setHand: (hand) =>
    set((s) => ({
      hand,
      trailHistory: hand
        ? [...s.trailHistory.slice(-40), { x: hand.x, y: hand.y, z: hand.z }]
        : s.trailHistory,
    })),
  pushGesture: (name, confidence) =>
    set({ lastGesture: { name, confidence, at: Date.now() } }),
  clearTrail: () => set({ trailHistory: [] }),
  setPhase: (phase, armedGesture = null) => set({ phase, armedGesture }),
}));
