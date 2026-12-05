/* Phase 12 — vision & multimodal. Covers: no-provider default, permission
   denial, camera unavailable, screen unavailable, OCR/model failures, privacy
   policy (no continuous capture by default), redaction, and intent resolution. */

import { describe, expect, it, beforeAll, beforeEach, afterAll } from "vitest";
import { vault } from "../core/security/vault";
import {
  attachVisionProvider,
  fixtureVisionProvider,
  runVisionAnalysis,
  visionProviderStatus,
} from "../core/vision/providers";
import { CameraSession } from "../core/vision/camera";
import { ScreenCaptureSession } from "../core/vision/screen";
import { recognizeText, understandDocument, recognizeObjects } from "../core/vision/ops";
import {
  getContinuousCapturePolicy,
  setContinuousCapturePolicy,
  canStartCapture,
  registerCapture,
  endCapture,
  activeCaptures,
} from "../core/vision/privacy";
import { VisionError } from "../core/vision/types";
import type { VisionModality, VisionAnalysisOutput } from "../core/vision/types";
import { buildContext, redact, contextSummary } from "../core/multimodal/context-engine";
import { parseIntent, resolveIntent } from "../core/multimodal/intent";

beforeAll(async () => {
  await vault.wipe();
  await vault.create("vision test secret 77");
  attachVisionProvider(null, "test");
});

beforeEach(() => {
  setContinuousCapturePolicy("never", "test");
});

afterAll(() => {
  attachVisionProvider(null, "test");
});

describe("provider availability", () => {
  it("defaults to not-available with no provider", async () => {
    attachVisionProvider(null, "test");
    expect(visionProviderStatus().status).toBe("not-available");
    await expect(runVisionAnalysis("ocr", {}, "test")).rejects.toMatchObject({ kind: "not-available" });
  });

  it("fixture provider is explicitly labeled and never default", async () => {
    attachVisionProvider(fixtureVisionProvider, "test");
    expect(visionProviderStatus().status).toBe("fixture");
    const output = await runVisionAnalysis("ocr", "hello world", "test");
    expect(output.provenance).toBe("lab");
    expect(output.text).toContain("[LAB OCR]");
  });

  it("rejects modalities the provider cannot serve", async () => {
    const limited = { ...fixtureVisionProvider, capabilities: ["ocr"] as VisionModality[] };
    attachVisionProvider(limited, "test");
    await expect(runVisionAnalysis("objects", {}, "test")).rejects.toMatchObject({ kind: "not-available" });
  });
});

describe("camera & screen sessions", () => {
  it("denies capture under default policy without session scope", async () => {
    const cam = new CameraSession("background"); // continuous purpose
    await expect(cam.start()).rejects.toMatchObject({ kind: "permission-denied" });
  });

  it("fails with camera-unavailable when mediaDevices is missing", async () => {
    const cam = new CameraSession("session");
    await expect(cam.start()).rejects.toMatchObject({ kind: "camera-unavailable" });
    expect(cam.active).toBe(false);
  });

  it("fails with screen-unavailable when getDisplayMedia is missing", async () => {
    const screen = new ScreenCaptureSession("session");
    await expect(screen.start()).rejects.toMatchObject({ kind: "screen-unavailable" });
  });

  it("permits session-scoped capture under the default never policy", () => {
    expect(canStartCapture("session").allowed).toBe(true);
    expect(canStartCapture("background").allowed).toBe(false);
  });

  it("registers and ends captures for the privacy indicator", () => {
    const id = registerCapture("camera", "test session");
    expect(activeCaptures().some((c) => c.kind === "camera")).toBe(true);
    endCapture(id);
    expect(activeCaptures().some((c) => c.kind === "camera")).toBe(false);
  });
});

describe("vision operations failure paths", () => {
  it("OCR fails with a typed not-available error without a provider", async () => {
    attachVisionProvider(null, "test");
    await expect(recognizeText("anything", "test")).rejects.toMatchObject({ kind: "not-available" });
    await expect(understandDocument("doc", "test")).rejects.toMatchObject({ kind: "not-available" });
    await expect(recognizeObjects("obj", "test")).rejects.toMatchObject({ kind: "not-available" });
  });

  it("processing failures surface as processing-failed", async () => {
    const broken = {
      id: "broken",
      name: "Broken provider",
      capabilities: ["ocr", "document", "objects", "screen"] as VisionModality[],
      async analyze(): Promise<VisionAnalysisOutput> {
        throw new Error("model crashed");
      },
    };
    attachVisionProvider(broken, "test");
    await expect(runVisionAnalysis("ocr", {}, "test")).rejects.toMatchObject({ kind: "processing-failed" });
  });

  it("VisionError carries the kind for clean UI handling", () => {
    const err = new VisionError("permission-denied", "nope");
    expect(err.kind).toBe("permission-denied");
    expect(err.message).toBe("nope");
  });
});

describe("privacy policy", () => {
  it("defaults to never for continuous capture", () => {
    expect(getContinuousCapturePolicy()).toBe("never");
  });

  it("allows continuous capture only after explicit policy change", () => {
    expect(canStartCapture("background").allowed).toBe(false);
    setContinuousCapturePolicy("always", "operator");
    expect(canStartCapture("background").allowed).toBe(true);
    setContinuousCapturePolicy("never", "operator");
    expect(canStartCapture("background").allowed).toBe(false);
  });
});

describe("multimodal context & redaction", () => {
  it("redacts emails, phones, IPs and paths before exposing context", () => {
    const ctx = buildContext({
      screenText: "contact bob@example.com at +1 555 123 4567, server 10.0.0.5, file C:\\Users\\x\\log.txt",
    });
    expect(ctx.screenText).not.toContain("bob@example.com");
    expect(ctx.screenText).not.toContain("555");
    expect(ctx.screenText).not.toContain("10.0.0.5");
    expect(ctx.screenText).toContain("[redacted-email]");
    expect(ctx.screenText).toContain("[redacted-phone]");
    expect(ctx.screenText).toContain("[redacted-ip]");
    expect(ctx.redacted).toBe(true);
    expect(ctx.modalities).toContain("screen");
  });

  it("redact() leaves safe text intact", () => {
    expect(redact("no sensitive data here")).toBe("no sensitive data here");
  });

  it("builds a context summary across modalities", () => {
    const ctx = buildContext({ transcript: "open the app", documentText: "draft v2", gesture: "hand tracking active" });
    const summary = contextSummary(ctx);
    expect(summary).toContain("voice: open the app");
    expect(summary).toContain("document: draft v2");
    expect(summary).toContain("gesture: hand tracking active");
    expect(ctx.modalities).toEqual(["voice", "document", "gesture"]);
  });
});

describe("intent resolver", () => {
  it("parses the four example intents", () => {
    expect(parseIntent("VYOM, read this document").action).toBe("document-read");
    expect(parseIntent("VYOM, explain this error on screen").action).toBe("screen-explain");
    expect(parseIntent("VYOM, identify the important information here").action).toBe("extract-key-info");
    expect(parseIntent("VYOM, open the relevant investigation").action).toBe("open-investigation");
    expect(parseIntent("random chatter").action).toBe("unknown");
  });

  it("reports missing modalities and blocks execution", () => {
    const ctx = buildContext({ transcript: "hello" });
    const r = resolveIntent("read this document", ctx);
    expect(r.satisfied).toBe(false);
    expect(r.missing).toContain("document");
    expect(r.plan).toContain("missing modality");
  });

  it("executes when the context satisfies the intent", () => {
    const ctx = buildContext({ documentText: "the document body", transcript: "read it" });
    const r = resolveIntent("VYOM, read this document", ctx);
    expect(r.satisfied).toBe(true);
    expect(r.intent.action).toBe("document-read");
  });
});