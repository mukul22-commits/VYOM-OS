import { create } from "zustand";
import type { ActiveCapture } from "@/core/vision/privacy";
import { activeCaptures, getContinuousCapturePolicy } from "@/core/vision/privacy";

interface PrivacyState {
  captures: ActiveCapture[];
  policy: "never" | "session-only" | "always";
  refresh: () => void;
}

export const usePrivacyStore = create<PrivacyState>((set) => ({
  captures: [],
  policy: "never",
  refresh: () => set({ captures: activeCaptures(), policy: getContinuousCapturePolicy() }),
}));

/** Returns true when at least one capture of the given kind is active. */
export function isCaptureActive(kind: ActiveCapture["kind"]): boolean {
  return activeCaptures().some((c) => c.kind === kind);
}