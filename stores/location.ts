"use client";

/* Transient in-memory geolocation store for the Personal AI Assistant.
   Coordinates are NEVER stored in localStorage or IndexedDB, are strictly
   gated on settings.geolocationEnabled && !session.privacyLocked, and are
   wiped immediately when disabled or locked. */

import { create } from "zustand";
import {
  isGeolocationPolicyBlocked,
  isGeolocationSupported,
  readCurrentPosition,
  type GeolocationStatus,
  type MinimizedCoordinates,
} from "@/core/location/geolocation";
import { useSettingsStore } from "@/stores/settings";
import { useSessionStore } from "@/stores/session";
import { audit } from "@/core/security/audit-log";

interface LocationState {
  status: GeolocationStatus;
  coords: MinimizedCoordinates | null;
  error: string | null;
  precise: boolean;
  requestLocation: (opts?: { precise?: boolean }) => Promise<MinimizedCoordinates | null>;
  clearLocation: (reason?: string) => void;
  setPrecise: (precise: boolean) => void;
  syncWithSettings: (enabled: boolean) => void;
}

let activeRequest: Promise<MinimizedCoordinates | null> | null = null;

export const useLocationStore = create<LocationState>((set, get) => ({
  status: "disabled",
  coords: null,
  error: null,
  precise: false,

  setPrecise: (precise) => set({ precise }),

  syncWithSettings: (enabled) => {
    if (!enabled) {
      set({ status: "disabled", coords: null, error: null });
      return;
    }
    const cur = get().status;
    if (cur === "disabled") {
      set({ status: "idle", error: null });
    }
  },

  clearLocation: (reason) => {
    const hadCoords = Boolean(get().coords);
    const enabled = useSettingsStore.getState().geolocationEnabled;
    set({
      status: enabled ? "idle" : "disabled",
      coords: null,
      error: null,
    });
    if (hadCoords || reason) {
      audit("location", reason ?? "cleared", { ok: true });
    }
  },

  requestLocation: async (opts) => {
    const enabled = useSettingsStore.getState().geolocationEnabled;
    const locked = useSessionStore.getState().privacyLocked;
    if (!enabled || locked) {
      set({
        status: enabled ? "idle" : "disabled",
        coords: null,
        error: locked
          ? "Location withheld while privacy lock is active."
          : "Geolocation is disabled in System Settings.",
      });
      return null;
    }

    if (!isGeolocationSupported()) {
      set({
        status: "unavailable",
        coords: null,
        error: "Browser geolocation is unavailable or requires HTTPS.",
      });
      return null;
    }

    if (isGeolocationPolicyBlocked()) {
      set({
        status: "denied",
        coords: null,
        error: "Location permission blocked by embedded frame policy.",
      });
      return null;
    }

    if (activeRequest) return activeRequest;

    const precise = opts?.precise ?? get().precise;
    set({ status: "requesting", error: null });

    activeRequest = (async () => {
      try {
        const coords = await readCurrentPosition(precise);
        // Re-check toggles after async browser prompt in case operator turned it off mid-prompt
        if (!useSettingsStore.getState().geolocationEnabled || useSessionStore.getState().privacyLocked) {
          set({ status: "disabled", coords: null, error: null });
          return null;
        }
        set({ status: "ready", coords, error: null });
        audit("location", "acquired", {
          ok: true,
          detail: `${coords.latitude},${coords.longitude}`,
        });
        return coords;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Unable to acquire location.";
        const denied = /denied|blocked/i.test(msg);
        set({
          status: denied ? "denied" : "error",
          coords: null,
          error: msg,
        });
        audit("location", denied ? "denied" : "error", { ok: false, detail: msg });
        return null;
      } finally {
        activeRequest = null;
      }
    })();

    return activeRequest;
  },
}));
