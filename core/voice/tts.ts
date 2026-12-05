/* TTS manager — routes speech through VYOM's authenticated AI Voice endpoint
   (/api/voice/tts with configured voiceId ibbx9zDYGvLgtYzRbqqG), plays WAV/MP3
   safely via Blob ObjectURLs (CSP-clean), ducks ambient synth during speech,
   supports instant barge-in cancel, and falls back gracefully to WebSpeechTTS. */

import { createTTSProvider } from "./providers";
import type { TTSProvider } from "./providers/types";
import { audio } from "@/core/audio/synth";
import { useAiStore } from "@/stores/ai";

const MAX_CHUNK = 180; // chars per fallback WebSpeech utterance

function chunkSentences(text: string): string[] {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (cleaned.length === 0) return [];
  const parts = cleaned.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [cleaned];
  const chunks: string[] = [];
  let current = "";
  for (const part of parts) {
    if ((current + part).length > MAX_CHUNK && current) {
      chunks.push(current);
      current = part;
    } else {
      current += part;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function base64ToBlobUrl(base64: string, mimeType: string): string {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  return URL.createObjectURL(blob);
}

export class TTSManager {
  private provider: TTSProvider | null = null;
  private chunkIndex = 0;
  private chunks: string[] = [];
  private onAllEnded: (() => void) | null = null;
  private activeAudio: HTMLAudioElement | null = null;
  private activeBlobUrl: string | null = null;
  private activeAbort: AbortController | null = null;
  private serverSpeaking = false;

  constructor() {
    const provider = createTTSProvider();
    if (provider.available()) this.provider = provider;
  }

  get available(): boolean {
    return this.provider !== null || (typeof window !== "undefined" && typeof Audio !== "undefined");
  }

  get speaking(): boolean {
    return this.serverSpeaking || (this.provider?.speaking ?? false);
  }

  get activeVoiceId(): string {
    return useAiStore.getState().config?.voice?.id ?? "ibbx9zDYGvLgtYzRbqqG";
  }

  /** Speak text via AI Voice ID first, falling back smoothly to browser WebSpeech. */
  speak(text: string, opts: { onend?: () => void; voiceId?: string; style?: string } = {}): void {
    const cleaned = text.replace(/\s+/g, " ").trim();
    if (!cleaned) {
      opts.onend?.();
      return;
    }
    this.cancel();
    this.onAllEnded = opts.onend ?? null;
    audio.setDuck(0.85);

    if (typeof window !== "undefined" && typeof fetch !== "undefined" && typeof Audio !== "undefined") {
      void this.speakWithServer(cleaned, opts.voiceId, opts.style);
      return;
    }

    this.speakWebSpeechFallback(cleaned);
  }

  private async speakWithServer(text: string, voiceId?: string, style?: string): Promise<void> {
    const controller = new AbortController();
    this.activeAbort = controller;
    this.serverSpeaking = true;

    try {
      const res = await fetch("/api/voice/tts", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          text: text.slice(0, 900),
          voiceId: voiceId ?? this.activeVoiceId,
          style,
        }),
      });

      if (controller.signal.aborted) return;

      if (!res.ok) {
        this.serverSpeaking = false;
        this.speakWebSpeechFallback(text);
        return;
      }

      const data = (await res.json()) as { audioBase64?: string; mimeType?: string };
      if (!data.audioBase64 || controller.signal.aborted) {
        this.serverSpeaking = false;
        this.speakWebSpeechFallback(text);
        return;
      }

      const url = base64ToBlobUrl(data.audioBase64, data.mimeType || "audio/wav");
      if (controller.signal.aborted) {
        URL.revokeObjectURL(url);
        return;
      }

      const el = new Audio(url);
      this.activeBlobUrl = url;
      this.activeAudio = el;

      const finish = () => {
        if (this.activeAudio === el) {
          this.activeAudio = null;
        }
        if (this.activeBlobUrl === url) {
          URL.revokeObjectURL(url);
          this.activeBlobUrl = null;
        }
        this.serverSpeaking = false;
        audio.setDuck(0);
        const cb = this.onAllEnded;
        this.onAllEnded = null;
        cb?.();
      };

      el.onended = finish;
      el.onerror = () => {
        if (this.activeAudio === el) this.activeAudio = null;
        if (this.activeBlobUrl === url) {
          URL.revokeObjectURL(url);
          this.activeBlobUrl = null;
        }
        this.serverSpeaking = false;
        this.speakWebSpeechFallback(text);
      };

      await el.play().catch((err: unknown) => {
        const blocked = err instanceof Error && err.name === "NotAllowedError";
        if (this.activeAudio === el) this.activeAudio = null;
        if (this.activeBlobUrl === url) {
          URL.revokeObjectURL(url);
          this.activeBlobUrl = null;
        }
        this.serverSpeaking = false;
        if (blocked && this.provider) {
          this.speakWebSpeechFallback(text);
        } else {
          audio.setDuck(0);
          const cb = this.onAllEnded;
          this.onAllEnded = null;
          cb?.();
        }
      });
    } catch {
      if (controller.signal.aborted) return;
      this.serverSpeaking = false;
      this.speakWebSpeechFallback(text);
    } finally {
      if (this.activeAbort === controller) {
        this.activeAbort = null;
      }
    }
  }

  private speakWebSpeechFallback(text: string): void {
    if (!this.provider) {
      audio.setDuck(0);
      const cb = this.onAllEnded;
      this.onAllEnded = null;
      cb?.();
      return;
    }
    this.chunks = chunkSentences(text);
    this.chunkIndex = 0;
    if (this.chunks.length === 0) {
      audio.setDuck(0);
      const cb = this.onAllEnded;
      this.onAllEnded = null;
      cb?.();
      return;
    }
    this.speakNext();
  }

  private speakNext(): void {
    if (!this.provider) return;
    const text = this.chunks[this.chunkIndex];
    if (!text) {
      audio.setDuck(0);
      const cb = this.onAllEnded;
      this.onAllEnded = null;
      cb?.();
      return;
    }
    this.chunkIndex++;
    this.provider.speak(text, { onend: () => this.speakNext() });
  }

  /** Interrupt current speech (barge-in / cancel). */
  cancel(): void {
    this.activeAbort?.abort();
    this.activeAbort = null;
    if (this.activeAudio) {
      try {
        this.activeAudio.pause();
        this.activeAudio.currentTime = 0;
      } catch {
        /* ignore */
      }
      this.activeAudio = null;
    }
    if (this.activeBlobUrl) {
      URL.revokeObjectURL(this.activeBlobUrl);
      this.activeBlobUrl = null;
    }
    this.serverSpeaking = false;
    if (this.provider) {
      this.provider.cancel();
    }
    this.chunks = [];
    this.chunkIndex = 0;
    audio.setDuck(0);
    const cb = this.onAllEnded;
    this.onAllEnded = null;
    cb?.();
  }
}

export const tts = new TTSManager();