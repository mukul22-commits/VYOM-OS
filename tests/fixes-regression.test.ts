/* Regression tests for 3D spring stability, AI config placeholder rejection,
   Gemini candidate timeout/503 failover, and VoiceManager lifecycle/permission flow. */

import { afterEach, describe, expect, it, vi } from "vitest";
import { Momentum, Spring, springPresets } from "../core/animation/springs";
import { getPublicAiConfig, providerConfigured, resolveProviderConfigs } from "../core/ai/config";

const mockGenerateContentStream = vi.fn();

vi.mock("@google/genai", () => {
  class MockGoogleGenAI {
    models = {
      generateContentStream: mockGenerateContentStream,
    };
  }
  return { GoogleGenAI: MockGoogleGenAI };
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("Spring & Momentum frame-stall numerical stability", () => {
  it("never diverges on extreme dt spikes, negative dt, or NaN", () => {
    const spring = new Spring(springPresets.orbit);
    spring.setTarget(7.4);

    // Simulate several multi-second WebGL/WASM stall frames
    for (let i = 0; i < 10; i++) {
      const v = spring.update(5.0);
      expect(Number.isFinite(v)).toBe(true);
      expect(Math.abs(v)).toBeLessThan(20);
    }

    expect(Number.isFinite(spring.update(NaN))).toBe(true);
    expect(Number.isFinite(spring.update(-1))).toBe(true);

    const mom = new Momentum(0.945);
    mom.velocityValue = 1.5;
    expect(Number.isFinite(mom.update(10))).toBe(true);
    expect(mom.update(NaN)).toBe(mom.current);
  });
});

describe("AI placeholder key rejection", () => {
  it("treats MY_* and your_* placeholder values as unconfigured", () => {
    vi.stubEnv("GEMINI_API_KEY", "AIzaSyActualLookingTestKey123456789");
    vi.stubEnv("OPENAI_API_KEY", "MY_OPENAI_API_KEY");
    vi.stubEnv("ELEVENLABS_API_KEY", "your-elevenlabs-key");

    expect(providerConfigured("gemini")).toBe(true);
    expect(providerConfigured("openai")).toBe(false);
    expect(resolveProviderConfigs().map((c) => c.provider)).toEqual(["gemini"]);

    const pub = getPublicAiConfig();
    expect(pub.providers.openai.configured).toBe(false);
    expect(pub.voice.elevenLabsConfigured).toBe(false);
  });
});

describe("GeminiProvider candidate failover", () => {
  it("fails over cleanly from 503 primary model to gemini-3.5-flash-lite", async () => {
    vi.stubEnv("GEMINI_API_KEY", "AIzaSyActualLookingTestKey123456789");
    mockGenerateContentStream.mockImplementation(async ({ model }: { model: string }) => {
      if (model === "gemini-4-hydrogen") {
        const err = new Error("503 UNAVAILABLE") as Error & { status?: number };
        err.status = 503;
        throw err;
      }
      async function* chunks() {
        yield { text: "fallback ok" };
      }
      return chunks();
    });

    const { GeminiProvider } = await import("../core/ai/providers/gemini");
    const provider = new GeminiProvider("gemini-4-hydrogen");
    const stream = await provider.complete({
      system: "system",
      messages: [{ role: "user", content: "hello" }],
      options: {
        temperature: 0.7,
        maxOutputTokens: 256,
      },
      signal: new AbortController().signal,
    });

    const reader = stream.getReader();
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toBe("fallback ok");
    expect(mockGenerateContentStream).toHaveBeenCalledTimes(2);
    expect(mockGenerateContentStream.mock.calls[1]?.[0]?.model).toBe("gemini-3.5-flash-lite");
  });
});

describe("VoiceManager frame policy, relay permission timing & dispose safety", () => {
  it("reports frame policy block and resets micPermitted when microphone feature is disallowed", async () => {
    const startMock = vi.fn();
    vi.stubGlobal("window", {
      isSecureContext: true,
      dispatchEvent: vi.fn(),
      SpeechRecognition: undefined,
      webkitSpeechRecognition: undefined,
    });
    vi.stubGlobal("CustomEvent", class CustomEvent { constructor(public type: string, public init?: unknown) {} });
    vi.stubGlobal("navigator", {
      mediaDevices: { getUserMedia: vi.fn() },
    });
    vi.stubGlobal("MediaRecorder", class {});
    vi.stubGlobal("document", {
      permissionsPolicy: { allowsFeature: (f: string) => f !== "microphone" },
    });

    const { voiceManager } = await import("../core/voice/manager");
    const { useVoiceStore } = await import("../core/voice/store");

    useVoiceStore.setState({
      micPermitted: true,
      micMuted: false,
      wakeEnabled: true,
      status: "idle",
      error: null,
    });

    voiceManager.init();
    await voiceManager.toggleMic();

    const state = useVoiceStore.getState();
    expect(state.micPermitted).toBe(false);
    expect(state.status).toBe("idle");
    expect(state.error).toMatch(/frame policy/i);
    expect(startMock).not.toHaveBeenCalled();

    voiceManager.dispose();
  });

  it("fails over WebSpeechSTT to RelaySTT on not-allowed when micPermitted is true, and dispose does not restart wake", async () => {
    const webStart = vi.fn();
    const webCancel = vi.fn();
    const relayStart = vi.fn();

    class FakeSpeechRec {
      lang = "en-US";
      continuous = true;
      interimResults = true;
      maxAlternatives = 1;
      onresult: null | (() => void) = null;
      onend: null | (() => void) = null;
      onerror: null | ((e: { error: string }) => void) = null;
      start() {
        webStart();
        this.onerror?.({ error: "not-allowed" });
      }
      stop() {}
      abort() {
        webCancel();
      }
    }

    vi.stubGlobal("window", {
      isSecureContext: true,
      dispatchEvent: vi.fn(),
      SpeechRecognition: FakeSpeechRec,
    });
    vi.stubGlobal("CustomEvent", class CustomEvent { constructor(public type: string, public init?: unknown) {} });
    vi.stubGlobal("navigator", {
      mediaDevices: {
        getUserMedia: vi.fn().mockResolvedValue({
          getTracks: () => [{ stop: relayStart }],
        }),
      },
    });
    vi.stubGlobal("MediaRecorder", class {
      state = "inactive";
      mimeType = "audio/webm";
      start() {}
      stop() {}
    });
    vi.stubGlobal("document", {});

    const { voiceManager } = await import("../core/voice/manager");
    const { useVoiceStore } = await import("../core/voice/store");

    useVoiceStore.setState({
      micPermitted: true,
      micMuted: false,
      wakeEnabled: true,
      status: "idle",
      error: null,
    });

    voiceManager.init();
    await voiceManager.toggleMic();

    expect(useVoiceStore.getState().providerId).toBe("relay");

    voiceManager.dispose();
    expect(useVoiceStore.getState().status).toBe("idle");
  });
});
