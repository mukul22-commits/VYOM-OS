/* Camera capture session — consent-gated, session-scoped, explicitly stopped.
   Typed failures: permission-denied (consent or policy), camera-unavailable
   (API missing or hardware failure). Never continuous by default. */

import { requestConsent } from "../security/consent";
import { canStartCapture, registerCapture, endCapture } from "./privacy";
import { VisionError } from "./types";

export class CameraSession {
  private stream: MediaStream | null = null;
  private captureId: string | null = null;

  constructor(private purpose = "vision") {}

  get active(): boolean {
    return this.captureId !== null;
  }

  /** Live stream while a session is active (for frame grabbing). */
  getStream(): MediaStream | null {
    return this.stream;
  }

  async start(): Promise<void> {
    const policy = canStartCapture(this.purpose);
    if (!policy.allowed) throw new VisionError("permission-denied", policy.reason);
    try {
      await requestConsent("camera", this.purpose);
    } catch (err) {
      throw new VisionError("permission-denied", String(err));
    }
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      throw new VisionError("camera-unavailable", "mediaDevices API unavailable");
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    } catch (err) {
      throw new VisionError("camera-unavailable", String(err));
    }
    this.captureId = registerCapture("camera", this.purpose);
  }

  async stop(): Promise<void> {
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.captureId) endCapture(this.captureId);
    this.captureId = null;
  }
}