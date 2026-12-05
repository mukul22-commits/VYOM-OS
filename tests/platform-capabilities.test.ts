import { afterEach, describe, expect, it, vi } from "vitest";
import { detectBrowserCapabilities, pickSupportedAudioMime } from "@/core/platform/capabilities";
import { readSettings, writeSettings, DEFAULT_SETTINGS } from "@/core/settings/settings";

describe("platform capabilities & compatibility fallbacks", () => {
  const origWindow = globalThis.window;
  const origNavigator = globalThis.navigator;
  const origDocument = globalThis.document;
  const origMediaRecorder = globalThis.MediaRecorder;

  afterEach(() => {
    Object.defineProperty(globalThis, "window", { value: origWindow, configurable: true });
    Object.defineProperty(globalThis, "navigator", { value: origNavigator, configurable: true });
    Object.defineProperty(globalThis, "document", { value: origDocument, configurable: true });
    Object.defineProperty(globalThis, "MediaRecorder", { value: origMediaRecorder, configurable: true });
    vi.restoreAllMocks();
  });

  it("returns conservative SSR defaults without throwing outside browser", () => {
    const caps = detectBrowserCapabilities();
    expect(caps.browser).toBe(false);
    expect(caps.webgl).toBe(false);
    expect(caps.webAuthn).toBe(false);
    expect(caps.webAuthnReason).toBeTruthy();
  });

  it("picks Safari audio/mp4 when WebM/Ogg codecs are unsupported", () => {
    Object.defineProperty(globalThis, "MediaRecorder", {
      value: {
        isTypeSupported: (mime: string) => mime === "audio/mp4",
      },
      configurable: true,
    });
    expect(pickSupportedAudioMime()).toBe("audio/mp4");
  });

  it("flags insecure contexts and low-memory/reduced-motion devices accurately", () => {
    const matchMedia = vi.fn((q: string) => ({
      matches: q.includes("prefers-reduced-motion") || q.includes("pointer: coarse"),
    }));
    Object.defineProperty(globalThis, "window", {
      value: {
        isSecureContext: false,
        location: { search: "" },
        matchMedia,
        localStorage: {},
      },
      configurable: true,
    });
    Object.defineProperty(globalThis, "navigator", {
      value: {
        deviceMemory: 2,
        hardwareConcurrency: 2,
      },
      configurable: true,
    });
    Object.defineProperty(globalThis, "document", {
      value: {
        documentElement: {},
        createElement: () => ({ getContext: () => null }),
      },
      configurable: true,
    });

    const caps = detectBrowserCapabilities();
    expect(caps.browser).toBe(true);
    expect(caps.isSecureContext).toBe(false);
    expect(caps.webAuthn).toBe(false);
    expect(caps.webAuthnReason).toMatch(/HTTPS or localhost/i);
    expect(caps.coarsePointer).toBe(true);
    expect(caps.prefersReducedMotion).toBe(true);
    expect(caps.lowEndDevice).toBe(true);
    expect(caps.webgl).toBe(false);
  });

  it("honors OS prefers-reduced-motion on first load while preserving explicit override", async () => {
    Object.defineProperty(globalThis, "window", {
      value: {
        matchMedia: (q: string) => ({ matches: q.includes("prefers-reduced-motion") }),
      },
      configurable: true,
    });
    const first = await readSettings();
    expect(first.motionEnabled).toBe(false);

    await writeSettings({ ...DEFAULT_SETTINGS, motionEnabled: true });
    const overridden = await readSettings();
    expect(overridden.motionEnabled).toBe(true);
  });
});
