/* Relay STT — records mic audio via MediaRecorder and uploads it to the server
   STT relay (/api/voice/stt), where Gemini / Whisper keys stay server-side.
   Supports clean mime-type negotiation, push-to-talk finish (`stop()`) vs abort
   (`cancel()`), and automatic vault session bootstrap retry on 401. */

import type { STTCallbacks, STTProvider } from "./types";
import { pickSupportedAudioMime } from "@/core/platform/capabilities";
import { vault } from "@/core/security/vault";

function pickRecorderMimeType(): string | undefined {
  return pickSupportedAudioMime() ?? undefined;
}

function normalizeMicError(err: unknown): Error {
  const name = err instanceof DOMException || err instanceof Error ? err.name : "";
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return new Error("No microphone device found.");
  }
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return new Error("Microphone permission blocked by browser or frame policy.");
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return new Error("Microphone is busy or unavailable in another app/tab.");
  }
  return err instanceof Error ? err : new Error("Unable to access microphone.");
}

export class RelaySTT implements STTProvider {
  readonly id = "relay";
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private callbacks: STTCallbacks | null = null;
  private mimeType = "audio/webm";
  private aborted = false;
  private activeRecording = false;

  available(): boolean {
    return (
      typeof navigator !== "undefined" &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      typeof MediaRecorder !== "undefined"
    );
  }

  async start(callbacks: STTCallbacks): Promise<void> {
    if (this.activeRecording) return;
    this.callbacks = callbacks;
    this.aborted = false;
    this.chunks = [];

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      this.callbacks?.onError(normalizeMicError(err));
      this.callbacks = null;
      return;
    }

    if (this.aborted) {
      this.releaseStream();
      return;
    }

    this.callbacks?.onReady?.();

    try {
      const negotiated = pickRecorderMimeType();
      this.recorder = negotiated
        ? new MediaRecorder(this.stream, { mimeType: negotiated })
        : new MediaRecorder(this.stream);
      this.mimeType = this.recorder.mimeType || negotiated || "audio/mp4";
      this.activeRecording = true;

      this.recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) this.chunks.push(e.data);
      };
      this.recorder.onerror = () => {
        const cb = this.callbacks;
        this.cleanup();
        cb?.onError(new Error("Microphone recording error."));
      };
      this.recorder.onstop = () => {
        const cb = this.callbacks;
        const captured = this.chunks.slice();
        const mime = this.mimeType;
        const wasAborted = this.aborted;
        this.cleanup();
        if (!wasAborted && cb) {
          void this.transcribe(captured, mime, cb);
        }
      };

      this.recorder.start(250);
      this.callbacks?.onInterim("Recording… tap MIC or SEND when done");
    } catch (err) {
      const cb = this.callbacks;
      this.cleanup();
      cb?.onError(err instanceof Error ? err : new Error("Unable to start audio recorder"));
    }
  }

  /** Finish recording cleanly and transcribe the captured utterance. */
  stop(): void {
    this.aborted = false;
    if (this.recorder && this.recorder.state !== "inactive") {
      try {
        this.recorder.stop();
        return;
      } catch {
        /* fall through to cleanup */
      }
    }
    this.releaseStream();
  }

  /** Abort immediately and discard buffered audio. */
  cancel(): void {
    this.aborted = true;
    this.callbacks = null;
    if (this.recorder && this.recorder.state !== "inactive") {
      try {
        this.recorder.stop();
      } catch {
        /* ignore */
      }
    }
    this.cleanup();
  }

  private releaseStream(): void {
    this.stream?.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
        /* ignore */
      }
    });
    this.stream = null;
  }

  private cleanup(): void {
    this.activeRecording = false;
    this.recorder = null;
    this.chunks = [];
    this.callbacks = null;
    this.releaseStream();
  }

  private async transcribe(chunks: Blob[], mime: string, cb: STTCallbacks): Promise<void> {
    const totalSize = chunks.reduce((acc, c) => acc + c.size, 0);
    if (chunks.length === 0 || totalSize === 0) {
      cb.onError(new Error("No audio captured — speak for a moment before sending."));
      return;
    }
    const cleanMime = mime.split(";")[0] || "audio/webm";
    const ext = cleanMime.includes("mp4") ? "m4a" : cleanMime.includes("ogg") ? "ogg" : "webm";
    const blob = new Blob(chunks, { type: mime });
    const form = new FormData();
    form.append("audio", blob, `utterance.${ext}`);

    try {
      let res = await fetch("/api/voice/stt", { method: "POST", credentials: "same-origin", body: form });
      if (res.status === 401) {
        const claim = vault.getSessionClaim();
        const boot = claim
          ? await fetch("/api/auth/vault-bootstrap", {
              method: "POST",
              credentials: "same-origin",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ vaultClaim: claim }),
            }).catch(() => null)
          : null;
        if (boot?.ok) {
          const retryForm = new FormData();
          retryForm.append("audio", blob, `utterance.${ext}`);
          res = await fetch("/api/voice/stt", { method: "POST", credentials: "same-origin", body: retryForm });
        }
      }
      if (!res.ok) {
        const msg =
          res.status === 401
            ? "Voice session expired — unlock vault or sign in with passkey."
            : res.status === 503
              ? "Server speech transcription is not configured (set GEMINI_API_KEY)."
              : `Speech transcription failed (${res.status}).`;
        cb.onError(new Error(msg));
        return;
      }
      const data = (await res.json()) as { transcript?: string; error?: string };
      if (data.error) {
        cb.onError(new Error(data.error));
        return;
      }
      const text = (data.transcript ?? "").trim();
      if (!text) {
        cb.onError(new Error("Didn't catch any speech — try speaking a little closer to the mic."));
        return;
      }
      cb.onFinal(text);
    } catch (err) {
      cb.onError(err instanceof Error ? err : new Error("Speech upload failed."));
    }
  }
}