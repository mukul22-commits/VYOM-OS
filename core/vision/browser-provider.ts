/* Browser vision provider — REAL on-device analysis of live camera/screen
   frames using Web APIs (getUserMedia/getDisplayMedia → canvas pixel grab).
   Honest scope: this is heuristic PIXEL ANALYSIS (brightness, color tone,
   motion, detail density) computed with real math on real frames, labeled
   provenance "live". It is NOT OCR and NOT ML object recognition — those
   modalities are deliberately not declared as capabilities. */

import { audit } from "../security/audit-log";
import { VisionError, type VisionAnalysisInput, type VisionAnalysisOutput, type VisionProvider } from "./types";

export interface FrameSnapshot {
  source: "camera" | "screen";
  width: number;
  height: number;
  /** RGBA pixels (as from canvas getImageData). */
  pixels: Uint8ClampedArray | Uint8Array;
  /** Optional previous frame for motion estimation. */
  previousPixels?: Uint8ClampedArray | Uint8Array;
}

export interface FrameStats {
  brightness: number; // 0..255 mean luma
  tone: "warm" | "cool" | "neutral";
  motion: number; // 0..1 mean abs channel diff vs previous frame
  detail: number; // 0..1 normalized horizontal gradient density
}

/** Pure frame statistics — real math, unit-testable without a DOM. */
export function analyzeFrame(snapshot: FrameSnapshot): FrameStats {
  const { width, height, pixels } = snapshot;
  if (!width || !height || pixels.length < width * height * 4) {
    throw new VisionError("processing-failed", `frame too small or malformed (${width}x${height}, ${pixels.length} bytes)`);
  }
  const step = Math.max(1, Math.floor((width * height) / 4096)); // sample ~4k px
  let lumaSum = 0;
  let rSum = 0;
  let bSum = 0;
  let count = 0;
  let gradientSum = 0;
  for (let i = 0; i < width * height; i += step) {
    const o = i * 4;
    const r = pixels[o];
    const g = pixels[o + 1];
    const b = pixels[o + 2];
    lumaSum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
    rSum += r;
    bSum += b;
    count += 1;
    const right = o + 4 < pixels.length ? o + 4 : o;
    gradientSum += Math.abs(pixels[right] - r);
  }
  const brightness = lumaSum / count;
  const warmth = (rSum - bSum) / count;
  const tone: FrameStats["tone"] = warmth > 12 ? "warm" : warmth < -12 ? "cool" : "neutral";

  let motion = 0;
  if (snapshot.previousPixels && snapshot.previousPixels.length === pixels.length) {
    let diffSum = 0;
    let samples = 0;
    for (let i = 0; i < width * height; i += step * 4) {
      const o = i * 4;
      diffSum += (Math.abs(pixels[o] - snapshot.previousPixels[o]) + Math.abs(pixels[o + 1] - snapshot.previousPixels[o + 1]) + Math.abs(pixels[o + 2] - snapshot.previousPixels[o + 2])) / 3;
      samples += 1;
    }
    motion = Math.min(1, diffSum / Math.max(1, samples) / 64);
  }

  const detail = Math.min(1, gradientSum / count / 48);
  return { brightness, tone, motion, detail };
}

/** Grab a real frame from a video element via canvas. Browser-only. */
export function grabFrame(video: HTMLVideoElement, source: "camera" | "screen", previous?: Uint8ClampedArray): { snapshot: FrameSnapshot; pixels: Uint8ClampedArray } {
  const width = video.videoWidth || 320;
  const height = video.videoHeight || 240;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new VisionError("processing-failed", "canvas 2D context unavailable");
  ctx.drawImage(video, 0, 0, width, height);
  const imageData = ctx.getImageData(0, 0, width, height);
  return {
    snapshot: { source, width, height, pixels: imageData.data, previousPixels: previous },
    pixels: imageData.data,
  };
}

function labelsFor(stats: FrameStats): string[] {
  const labels: string[] = [];
  if (stats.brightness > 170) labels.push("bright-scene");
  else if (stats.brightness > 80) labels.push("mid-brightness");
  else labels.push("dark-scene");
  if (stats.tone !== "neutral") labels.push(`${stats.tone}-tone`);
  if (stats.motion > 0.12) labels.push("motion-detected");
  else if (stats.motion > 0) labels.push("mostly-static");
  if (stats.detail > 0.35) labels.push("high-detail");
  else labels.push("low-detail");
  return labels;
}

/**
 * Real browser provider — analyzes live frames from the active camera/screen
 * session. Declares only what it truly does: scene statistics for the
 * "objects" and "screen" modalities. OCR/document are NOT capabilities.
 */
export const browserVisionProvider: VisionProvider = {
  id: "browser-live",
  name: "Browser live frames (heuristic)",
  capabilities: ["objects", "screen"],
  async analyze(input: VisionAnalysisInput): Promise<VisionAnalysisOutput> {
    const snapshot = input.data as FrameSnapshot;
    if (!snapshot || typeof snapshot !== "object" || !("pixels" in snapshot)) {
      throw new VisionError("processing-failed", "browser provider requires a FrameSnapshot (grab a frame from an active capture session)");
    }
    const stats = analyzeFrame(snapshot);
    const labels = labelsFor(stats);
    audit("vision", "browser-frame-analysis", { ok: true, detail: `${snapshot.source} ${snapshot.width}x${snapshot.height}` });
    return {
      text:
        `[LIVE ${snapshot.source.toUpperCase()} FRAME ${snapshot.width}x${snapshot.height}] ` +
        `heuristic pixel analysis — no ML model, not object recognition. ` +
        `brightness=${stats.brightness.toFixed(1)}/255 · tone=${stats.tone} · motion=${(stats.motion * 100).toFixed(1)}% · detail=${(stats.detail * 100).toFixed(1)}%.`,
      labels,
      confidence: 0.9,
      provenance: "live",
    };
  },
};