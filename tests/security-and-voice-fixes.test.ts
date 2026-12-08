/* Regression tests for API security hardening, WebAuthn RP handling,
   CSRF same-origin verification, rate-limit budget isolation, and Voice STT
   server registry & relay behavior. */

import { afterEach, describe, expect, it, vi } from "vitest";
import { getRateLimitProvider } from "../app/api/_lib/rate-limit";
import { rpConfig } from "../app/api/_lib/rp";
import { verifySameOrigin } from "../app/api/_lib/origin";
import { issueSession, verifySession } from "../app/api/_lib/session";
import { createServerSTTProvider } from "../core/voice/server/registry";
import { resolveVoiceId, getPublicAiConfig } from "../core/ai/config";
import { DEFAULT_DASHBOARD_VISIBILITY, DASHBOARD_GROUPS } from "../core/settings/settings";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("API rate-limiter budget isolation", () => {
  it("isolates distinct (windowMs, max) rate limit budgets across routes", () => {
    const strict = getRateLimitProvider(60_000, 2);
    const generous = getRateLimitProvider(60_000, 5);
    const key = `isolation-key-${Date.now()}`;

    expect(strict.consume(key).allowed).toBe(true);
    expect(strict.consume(key).allowed).toBe(true);
    expect(strict.consume(key).allowed).toBe(false);

    // Must not share state or overwrite generous budget (max 5).
    for (let i = 0; i < 5; i++) {
      expect(generous.consume(key).allowed).toBe(true);
    }
    expect(generous.consume(key).allowed).toBe(false);
  });
});

describe("WebAuthn relying-party configuration", () => {
  it("strips ports from rpId and preserves reverse-proxy HTTPS origin cleanly", () => {
    const local = rpConfig("localhost:3000");
    expect(local.rpId).toBe("localhost");
    expect(local.rpOrigin).toBe("http://localhost:3000");

    const preview = rpConfig("ais-dev-abc.asia-southeast1.run.app:443", "https://ais-dev-abc.asia-southeast1.run.app:443", "https");
    expect(preview.rpId).toBe("ais-dev-abc.asia-southeast1.run.app");
    expect(preview.rpOrigin).toBe("https://ais-dev-abc.asia-southeast1.run.app:443");
  });

  it("ignores mismatched Origin header when deriving expectedOrigin", () => {
    const cfg = rpConfig("app.example.com", "https://evil.example.net", "https");
    expect(cfg.rpId).toBe("app.example.com");
    expect(cfg.rpOrigin).toBe("https://app.example.com");
  });
});

describe("CSRF same-origin verification", () => {
  it("blocks cross-site Sec-Fetch-Site and mismatched Origin headers", () => {
    const crossSite = new Request("https://vyom.example/api/ai/stream", {
      method: "POST",
      headers: {
        host: "vyom.example",
        "sec-fetch-site": "cross-site",
        origin: "https://vyom.example",
      },
    });
    expect(verifySameOrigin(crossSite)?.status).toBe(403);

    const badOrigin = new Request("https://vyom.example/api/ai/stream", {
      method: "POST",
      headers: {
        host: "vyom.example",
        origin: "https://attacker.example",
      },
    });
    expect(verifySameOrigin(badOrigin)?.status).toBe(403);

    const nullOrigin = new Request("https://vyom.example/api/ai/stream", {
      method: "POST",
      headers: {
        host: "vyom.example",
        origin: "null",
      },
    });
    expect(verifySameOrigin(nullOrigin)?.status).toBe(403);
  });

  it("permits genuine same-origin requests including embedded HTTPS frames", () => {
    const sameOrigin = new Request("https://vyom.example/api/ai/stream", {
      method: "POST",
      headers: {
        "x-forwarded-host": "vyom.example",
        "sec-fetch-site": "same-origin",
        origin: "https://vyom.example",
      },
    });
    expect(verifySameOrigin(sameOrigin)).toBeNull();
  });
});

describe("Session token fallback CSPRNG secret", () => {
  it("issues and verifies signed JWTs safely even when VYOM_SESSION_SECRET is unset", async () => {
    vi.stubEnv("VYOM_SESSION_SECRET", "");
    const token = await issueSession("operator-test", ["ai", "voice"]);
    const payload = await verifySession(token);
    expect(payload?.sub).toBe("operator-test");
    expect(payload?.scopes).toEqual(["ai", "voice"]);
  });
});

describe("Voice server STT provider resolution", () => {
  it("resolves Gemini STT automatically when GEMINI_API_KEY is configured", () => {
    vi.stubEnv("VOICE_SERVER_STT_PROVIDER", "");
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    const provider = createServerSTTProvider();
    expect(provider?.id).toBe("gemini");
  });

  it("honors explicit openai-whisper override when configured", () => {
    vi.stubEnv("VOICE_SERVER_STT_PROVIDER", "openai-whisper");
    const provider = createServerSTTProvider();
    expect(provider?.id).toBe("openai-whisper");
  });
});

describe("AI voice ID and minimal Home dashboard configuration", () => {
  it("defaults AI voice ID to ibbx9zDYGvLgtYzRbqqG and exposes non-secret metadata", () => {
    vi.stubEnv("VYOM_AI_VOICE_ID", "");
    expect(resolveVoiceId()).toBe("ibbx9zDYGvLgtYzRbqqG");
    const cfg = getPublicAiConfig();
    expect(cfg.voice.id).toBe("ibbx9zDYGvLgtYzRbqqG");
  });

  it("keeps Home dashboard minimal by default and groups optional controls into checkboxes", () => {
    expect(DEFAULT_DASHBOARD_VISIBILITY.showSystemChip).toBe(true);
    expect(DEFAULT_DASHBOARD_VISIBILITY.showLatencyChip).toBe(true);
    expect(DEFAULT_DASHBOARD_VISIBILITY.showBatteryChip).toBe(true);
    for (const [k, v] of Object.entries(DEFAULT_DASHBOARD_VISIBILITY)) {
      if (k !== "showSystemChip" && k !== "showLatencyChip" && k !== "showBatteryChip") {
        expect(v).toBe(false);
      }
    }
    const keys = DASHBOARD_GROUPS.flatMap((g) => g.items.map((item) => item.key));
    expect(keys.length).toBe(Object.keys(DEFAULT_DASHBOARD_VISIBILITY).length);
  });
});
