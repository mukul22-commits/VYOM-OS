/* Gesture engine bus — bridges MediaPipe hand tracking to the app.
   Owns camera lifecycle (consent-gated) and the recognizer loop. Results
   publish to the Zustand gesture store. Falls back to `fallback` mode on any
   failure so the mouse/keyboard input path stays fully functional.

   NOTE (worker → main thread): inference originally ran in a module worker,
   but @mediapipe/tasks-vision cannot spawn its own pthread workers from
   inside a nested worker ("init did not return a callable function" — known
   MediaPipe limitation). The landmarker now runs on the main thread with the
   GPU delegate; hand landmarking is a few ms per frame. Video never leaves
   the device either way. */

import { requestConsent } from "../security/consent";
import { FilesetResolver, HandLandmarker } from "@mediapipe/tasks-vision";
import { GestureRecognizer, type HandResult } from "./recognizers";
import type { WorkerHand } from "./types";
import { useGestureStore } from "@/stores/gestures";
import { audit } from "../security/audit-log";

const WASM_PATH = "/mediapipe";
const MODEL_URL = "/mediapipe/hand_landmarker.task";

export class HandTrackingSession {
  private landmarker: HandLandmarker | null = null;
  private raf = 0;
  private stream: MediaStream | null = null;
  private recognizer = new GestureRecognizer();
  private stopped = false;
  private pending: HandResult[] = [];
  private lastVideoTime = -1;

  constructor(private video: HTMLVideoElement) {}

  async start(): Promise<void> {
    await requestConsent("camera", "hand-tracking");

    this.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
      audio: false,
    });
    this.video.srcObject = this.stream;
    this.video.muted = true;
    this.video.playsInline = true;
    await this.video.play();

    const baseOpts = {
      runningMode: "VIDEO" as const,
      numHands: 2,
      minHandDetectionConfidence: 0.6,
      minHandPresenceConfidence: 0.6,
      minTrackingConfidence: 0.6,
    };

    try {
      const fileset = await FilesetResolver.forVisionTasks(WASM_PATH);
      try {
        this.landmarker = await HandLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL_URL, delegate: "GPU" },
          ...baseOpts,
        });
      } catch {
        this.landmarker = await HandLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL_URL, delegate: "CPU" },
          ...baseOpts,
        });
      }
    } catch (err) {
      this.fail(err instanceof Error ? err.message : String(err));
      return;
    }

    audit("gesture", "tracker-ready", { ok: true });
    useGestureStore.getState().setTracking("searching");
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }

  stop(preserveStatus = false): void {
    this.stopped = true;
    cancelAnimationFrame(this.raf);
    try {
      this.landmarker?.close();
    } catch {
      /* already closed */
    }
    this.landmarker = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.video.srcObject) {
      this.video.srcObject = null;
    }
    if (!preserveStatus) {
      useGestureStore.getState().setTracking("off");
    }
  }

  get active(): boolean {
    return !this.stopped;
  }

  private loop(): void {
    if (this.stopped) return;
    const lm = this.landmarker;
    if (lm && this.video.readyState >= 2 && this.video.currentTime !== this.lastVideoTime) {
      this.lastVideoTime = this.video.currentTime;
      try {
        const res = lm.detectForVideo(this.video, performance.now());
        const hands: WorkerHand[] = (res.landmarks ?? []).map((pts, i) => ({
          landmarks: pts.map((p) => ({ x: p.x, y: p.y, z: p.z })),
          score: res.handedness?.[i]?.[0]?.score ?? 0,
          handedness: res.handedness?.[i]?.[0]?.categoryName ?? "unknown",
        }));
        if (hands.length > 0 && useGestureStore.getState().tracking === "searching") {
          useGestureStore.getState().setTracking("tracking");
        }
        this.pending = hands.map((h) => ({ landmarks: h.landmarks, score: h.score, handedness: h.handedness }));
        this.pumpRecognition(performance.now());
      } catch {
        // transient detection errors are non-fatal
      }
    }
    this.raf = requestAnimationFrame(this.loop);
  }

  private pumpRecognition(timestampMs: number): void {
    const hits = this.recognizer.update(this.pending, timestampMs);
    const store = useGestureStore.getState();
    if (this.pending.length > 0) {
      const hand = this.pending[0];
      const center = {
        x: hand.landmarks.reduce((s, l) => s + l.x, 0) / hand.landmarks.length,
        y: hand.landmarks.reduce((s, l) => s + l.y, 0) / hand.landmarks.length,
      };
      store.setHand({
        x: center.x * 2 - 1,
        y: -(center.y * 2 - 1),
        z: 0.5,
        pinch: 0.5,
        open: 0.8,
        confidence: hand.score,
        fps: 30,
      });
    } else {
      store.setHand(null);
    }
    for (const hit of hits) {
      audit("gesture", `detected:${hit.name}`, { ok: true, detail: String(hit.confidence) });
      store.pushGesture(hit.name, hit.confidence);
    }
  }

  private fail(message: string): void {
    audit("gesture", "tracker-unavailable", { severity: "warn", ok: false, detail: message });
    useGestureStore.getState().setTracking("fallback");
    this.stop(true);
  }
}