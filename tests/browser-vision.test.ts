/* Browser vision provider — real pixel-analysis math on synthetic frames,
   live provenance, and honest capability boundaries (no OCR/document claims).
   The provider registry is stateful; this file attaches and detaches its own
   providers around each assertion group. */

import { describe, expect, it, beforeAll } from "vitest";
import { vault } from "../core/security/vault";
import { analyzeFrame, browserVisionProvider, type FrameSnapshot } from "../core/vision/browser-provider";
import { attachVisionProvider, runVisionAnalysis, visionProviderStatus } from "../core/vision/providers";
import { VisionError } from "../core/vision/types";

const SECRET = "browser vision secret 42";

beforeAll(async () => {
  await vault.wipe();
  await vault.create(SECRET);
});

function solidFrame(w: number, h: number, r: number, g: number, b: number): Uint8Array {
  const px = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    px[i * 4] = r;
    px[i * 4 + 1] = g;
    px[i * 4 + 2] = b;
    px[i * 4 + 3] = 255;
  }
  return px;
}

function snap(pixels: Uint8Array | Uint8ClampedArray, previous?: Uint8Array | Uint8ClampedArray): FrameSnapshot {
  const side = Math.sqrt(pixels.length / 4);
  return { source: "camera", width: side, height: side, pixels, previousPixels: previous };
}

describe("analyzeFrame — real statistics", () => {
  it("measures brightness of a white frame as bright", () => {
    const stats = analyzeFrame(snap(solidFrame(32, 32, 255, 255, 255)));
    expect(stats.brightness).toBeGreaterThan(240);
  });

  it("measures a black frame as dark", () => {
    const stats = analyzeFrame(snap(solidFrame(32, 32, 0, 0, 0)));
    expect(stats.brightness).toBeLessThan(5);
  });

  it("classifies warm vs cool tone from channel balance", () => {
    expect(analyzeFrame(snap(solidFrame(16, 16, 220, 120, 40))).tone).toBe("warm");
    expect(analyzeFrame(snap(solidFrame(16, 16, 40, 120, 220))).tone).toBe("cool");
    expect(analyzeFrame(snap(solidFrame(16, 16, 128, 128, 128))).tone).toBe("neutral");
  });

  it("detects motion between differing frames and stillness between identical ones", () => {
    const a = solidFrame(32, 32, 10, 10, 10);
    const b = solidFrame(32, 32, 200, 200, 200);
    expect(analyzeFrame(snap(b, a)).motion).toBeGreaterThan(0.5);
    expect(analyzeFrame(snap(a, a)).motion).toBe(0);
  });

  it("reports zero motion when no previous frame exists", () => {
    expect(analyzeFrame(snap(solidFrame(8, 8, 90, 90, 90))).motion).toBe(0);
  });

  it("rejects malformed frames with a typed error", () => {
    expect(() => analyzeFrame({ source: "camera", width: 0, height: 0, pixels: new Uint8Array(4) })).toThrow(VisionError);
    expect(() => analyzeFrame({ source: "camera", width: 64, height: 64, pixels: new Uint8Array(16) })).toThrow(VisionError);
  });
});

describe("browserVisionProvider — honest capabilities", () => {
  it("declares objects/screen but NOT ocr/document", () => {
    expect(browserVisionProvider.capabilities).toContain("objects");
    expect(browserVisionProvider.capabilities).toContain("screen");
    expect(browserVisionProvider.capabilities).not.toContain("ocr");
    expect(browserVisionProvider.capabilities).not.toContain("document");
  });

  it("analyzes a real snapshot with LIVE provenance and numeric output", async () => {
    attachVisionProvider(browserVisionProvider, "test");
    expect(visionProviderStatus().status).toBe("real");
    const out = await runVisionAnalysis("objects", snap(solidFrame(32, 32, 250, 250, 250)), "test");
    expect(out.provenance).toBe("live");
    expect(out.text).toContain("brightness=");
    expect(out.text).toContain("no ML model");
    expect(out.labels).toContain("bright-scene");
    attachVisionProvider(null, "test");
  });

  it("refuses OCR honestly while the browser provider is attached", async () => {
    attachVisionProvider(browserVisionProvider, "test");
    await expect(runVisionAnalysis("ocr", "some text", "test")).rejects.toThrow(/cannot serve modality 'ocr'/);
    attachVisionProvider(null, "test");
  });

  it("requires a FrameSnapshot — strings are rejected with guidance", async () => {
    attachVisionProvider(browserVisionProvider, "test");
    await expect(runVisionAnalysis("screen", "just text", "test")).rejects.toThrow(/FrameSnapshot/);
    attachVisionProvider(null, "test");
  });
});