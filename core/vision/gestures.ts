/* Gesture status for the multimodal layer — a typed summary built from the
   gesture engine's tracking state. The actual hand-tracking session lives in
   core/gesture-engine/bus.ts (camera consent + MediaPipe worker); this module
   only describes that state for the multimodal context and never fabricates a
   gesture that was not detected. */

import { useGestureStore } from "@/stores/gestures";

export type GestureStatus = "off" | "searching" | "tracking" | "fallback";

export interface GestureSummary {
  tracking: GestureStatus;
  lastGesture: string | null;
  handPresent: boolean;
}

export function gestureStatus(): GestureSummary {
  const state = useGestureStore.getState();
  const tracking = state.tracking as GestureStatus;
  const lastGesture = state.lastGesture?.name ?? null;
  return { tracking, lastGesture, handPresent: state.hand !== null };
}

export function describeGesture(summary: GestureSummary): string {
  if (summary.tracking === "off") return "hand tracking off";
  if (summary.tracking === "searching") return "hand tracking searching for hands";
  if (summary.tracking === "fallback") return "hand tracking unavailable — fallback input";
  const gesture = summary.lastGesture ?? "no gesture yet";
  return `hand tracking active (last gesture: ${gesture})`;
}