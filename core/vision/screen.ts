/* Screen capture session — explicit display-capture consent, session-scoped,
   stopped on demand. Typed failures: permission-denied, screen-unavailable. */

import { requestConsent } from "../security/consent";
import { canStartCapture, registerCapture, endCapture } from "./privacy";
import { VisionError } from "./types";

export class ScreenCaptureSession {
  private stream: MediaStream | null = null;
  private captureId: string | null = null;

  constructor(private purpose = "vision-screen") {}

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
      await requestConsent("screen", this.purpose);
    } catch (err) {
      throw new VisionError("permission-denied", String(err));
    }
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getDisplayMedia) {
      throw new VisionError("screen-unavailable", "getDisplayMedia API unavailable");
    }
    try {
      this.stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
    } catch (err) {
      throw new VisionError("screen-unavailable", String(err));
    }
    this.captureId = registerCapture("screen", this.purpose);
  }

  async stop(): Promise<void> {
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.captureId) endCapture(this.captureId);
    this.captureId = null;
  }
}