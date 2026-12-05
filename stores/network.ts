"use client";

/* Client network latency store — tracks real round-trip speed to VYOM backend
   services and updates cleanly on browser online/offline transitions. */

import { create } from "zustand";
import {
  measureBackendLatency,
  type NetworkSnapshot,
} from "@/core/network/latency";

interface NetworkState extends NetworkSnapshot {
  measuring: boolean;
  measureNow: () => Promise<void>;
  startPolling: (intervalMs?: number) => () => void;
}

let inFlight: Promise<void> | null = null;

export const useNetworkStore = create<NetworkState>((set) => ({
  online: typeof navigator !== "undefined" ? navigator.onLine : true,
  quality: "measuring",
  overallRttMs: null,
  connectionType: null,
  downlinkMbps: null,
  updatedAt: null,
  services: [],
  measuring: false,

  measureNow: async () => {
    if (inFlight) return inFlight;
    set({ measuring: true });
    inFlight = (async () => {
      try {
        const snapshot = await measureBackendLatency();
        set({ ...snapshot, measuring: false });
      } catch {
        set({
          online: false,
          quality: "offline",
          overallRttMs: null,
          measuring: false,
          updatedAt: Date.now(),
        });
      } finally {
        inFlight = null;
      }
    })();
    return inFlight;
  },

  startPolling: (intervalMs = 12_000) => {
    const trigger = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void useNetworkStore.getState().measureNow();
    };

    const onOnline = () => {
      set({ online: true });
      void useNetworkStore.getState().measureNow();
    };
    const onOffline = () => {
      set({
        online: false,
        quality: "offline",
        overallRttMs: null,
        updatedAt: Date.now(),
      });
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void useNetworkStore.getState().measureNow();
      }
    };

    void useNetworkStore.getState().measureNow();
    const timer = setInterval(trigger, intervalMs);

    if (typeof window !== "undefined") {
      window.addEventListener("online", onOnline);
      window.addEventListener("offline", onOffline);
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility);
    }

    return () => {
      clearInterval(timer);
      if (typeof window !== "undefined") {
        window.removeEventListener("online", onOnline);
        window.removeEventListener("offline", onOffline);
      }
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility);
      }
    };
  },
}));
