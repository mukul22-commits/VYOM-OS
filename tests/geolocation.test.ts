import { describe, expect, it, vi, beforeEach } from "vitest";
import { DEFAULT_SETTINGS } from "@/core/settings/settings";
import { roundCoordinate } from "@/core/location/geolocation";
import { useSettingsStore } from "@/stores/settings";
import { useSessionStore } from "@/stores/session";
import { useLocationStore } from "@/stores/location";
import { buildUnifiedAppContext } from "@/core/personal/bridge";

describe("Secure geolocation toggle & privacy safeguards", () => {
  beforeEach(() => {
    useSettingsStore.setState({ ...DEFAULT_SETTINGS, hydrated: true });
    useSessionStore.setState({ privacyLocked: false });
    useLocationStore.setState({
      status: "disabled",
      coords: null,
      error: null,
      precise: false,
    });
  });

  it("defaults geolocationEnabled to false (opt-in privacy by default)", () => {
    expect(DEFAULT_SETTINGS.geolocationEnabled).toBe(false);
    expect(useSettingsStore.getState().geolocationEnabled).toBe(false);
    expect(useLocationStore.getState().status).toBe("disabled");
  });

  it("rounds coordinates cleanly to protect operator privacy (~1.1 km neighborhood default)", () => {
    expect(roundCoordinate(37.774929, 2)).toBe(37.77);
    expect(roundCoordinate(-122.419418, 2)).toBe(-122.42);
    expect(roundCoordinate(37.774929, 4)).toBe(37.7749);
  });

  it("refuses location acquisition when disabled in settings or when privacy lock is active", async () => {
    const spy = vi.fn();
    Object.defineProperty(globalThis, "navigator", {
      value: { geolocation: { getCurrentPosition: spy } },
      configurable: true,
    });

    const deniedOff = await useLocationStore.getState().requestLocation();
    expect(deniedOff).toBeNull();
    expect(spy).not.toHaveBeenCalled();

    useSettingsStore.getState().setGeolocationEnabled(true);
    useSessionStore.setState({ privacyLocked: true });
    const deniedLocked = await useLocationStore.getState().requestLocation();
    expect(deniedLocked).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  it("includes minimized geolocation in AI context ONLY when opted in, unlocked, and available", () => {
    useLocationStore.setState({
      status: "ready",
      coords: {
        latitude: 37.77,
        longitude: -122.42,
        accuracyMeters: 500,
        timezone: "America/Los_Angeles",
        capturedAt: Date.now(),
      },
      error: null,
      precise: false,
    });

    // Disabled by default -> must NOT expose coordinates to AI Assistant
    let blocks = buildUnifiedAppContext();
    expect(blocks.some((b) => b.source === "device-geolocation")).toBe(false);

    // Enabled + unlocked -> attaches fenced approximate location
    useSettingsStore.getState().setGeolocationEnabled(true);
    blocks = buildUnifiedAppContext();
    const geoBlock = blocks.find((b) => b.source === "device-geolocation");
    expect(geoBlock).toBeDefined();
    expect(geoBlock?.untrusted).toBe(true);
    expect(geoBlock?.text).toContain("37.77, -122.42");

    // Privacy lock activated -> omits geolocation even if cached coords exist
    useSessionStore.setState({ privacyLocked: true });
    blocks = buildUnifiedAppContext();
    expect(blocks.some((b) => b.source === "device-geolocation")).toBe(false);

    // clearLocation wipes transient coordinates immediately
    useSessionStore.setState({ privacyLocked: false });
    useLocationStore.getState().clearLocation("test-wipe");
    expect(useLocationStore.getState().coords).toBeNull();
    expect(buildUnifiedAppContext().some((b) => b.source === "device-geolocation")).toBe(false);
  });
});
