"use client";

/* Hardware battery store — manages live Battery Status API subscription and
   exposes charge percentage, power health index, and charging state to the HUD
   and System Diagnostics. */

import { create } from "zustand";
import {
  INITIAL_BATTERY_SNAPSHOT,
  readBatteryState,
  subscribeBatteryMonitor,
  type BatterySnapshot,
} from "@/core/platform/battery";

interface BatteryState extends BatterySnapshot {
  initialized: boolean;
  refreshNow: () => Promise<void>;
  startMonitoring: () => () => void;
}

export const useBatteryStore = create<BatteryState>((set) => ({
  ...INITIAL_BATTERY_SNAPSHOT,
  initialized: false,

  refreshNow: async () => {
    const snap = await readBatteryState();
    set({ ...snap, initialized: true });
  },

  startMonitoring: () => {
    let cleanup: (() => void) | null = null;
    let active = true;

    void subscribeBatteryMonitor((snap) => {
      if (!active) return;
      set({ ...snap, initialized: true });
    }).then((unsub) => {
      if (!active) {
        unsub();
      } else {
        cleanup = unsub;
      }
    });

    const fallbackPoll = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void readBatteryState().then((snap) => {
        if (active) set({ ...snap, initialized: true });
      });
    }, 30_000);

    return () => {
      active = false;
      clearInterval(fallbackPoll);
      cleanup?.();
    };
  },
}));
