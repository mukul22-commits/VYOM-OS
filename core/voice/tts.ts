/* Authenticated server TTS with WebSpeech fallback. A generation token prevents
   cancelled/replaced requests and old audio callbacks from restarting speech. */
import { createTTSProvider } from "./providers";
import type { TTSProvider } from "./providers/types";
import { audio } from "@/core/audio/synth";
import { useAiStore } from "@/stores/ai";

export type SpeechPlaybackState = "idle" | "preparing" | "speaking";
const MAX_CHUNK = 180;

function chunkSentences(text: string): string[] {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return [];
  const parts = cleaned.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [cleaned];
  const chunks: string[] = [];
  let current = "";
  for (const part of parts) {
    if ((current + part).length > MAX_CHUNK && current) {
      chunks.push(current);
      current = part;
    } else current += part;
  }
  if (current) chunks.push(current);
  return chunks;
}

function base64ToBlobUrl(base64: string, mimeType: string): string {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: mimeType }));
}

export class TTSManager {
  private provider: TTSProvider | null = null;
  private chunkIndex = 0;
  private chunks: string[] = [];
  private onAllEnded: (() => void) | null = null;
  private activeAudio: HTMLAudioElement | null = null;
  private activeBlobUrl: string | null = null;
  private activeAbort: AbortController | null = null;
  private generation = 0;
  private playback: SpeechPlaybackState = "idle";
  private listeners = new Set<() => void>();

  constructor() {
    const provider = createTTSProvider();
    if (provider.available()) this.provider = provider;
  }

  get available(): boolean {
    return this.provider !== null || (typeof window !== "undefined" && typeof Audio !== "undefined");
  }
  /** Includes synthesis in progress, preserving barge-in behaviour. */
  get speaking(): boolean { return this.playback !== "idle"; }
  get activeVoiceId(): string {
    return useAiStore.getState().config?.voice?.id ?? "ibbx9zDYGvLgtYzRbqqG";
  }

  // Stable primitive snapshots for useSyncExternalStore, including hydration.
  getPlaybackState = (): SpeechPlaybackState => this.playback;
  getServerPlaybackState = (): SpeechPlaybackState => "idle";
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private setPlayback(state: SpeechPlaybackState): void {
    if (this.playback === state) return;
    this.playback = state;
    this.listeners.forEach((listener) => listener());
  }

  speak(text: string, opts: { onend?: () => void; voiceId?: string; style?: string } = {}): void {
    const cleaned = text.replace(/\s+/g, " ").trim();
    if (!cleaned) { opts.onend?.(); return; }
    this.cancel();
    const generation = this.generation;
    this.onAllEnded = opts.onend ?? null;
    audio.setDuck(0.85);
    this.setPlayback("preparing");
    if (typeof window !== "undefined" && typeof fetch !== "undefined" && typeof Audio !== "undefined") {
      void this.speakWithServer(cleaned, generation, opts.voiceId, opts.style);
    } else this.speakWebSpeechFallback(cleaned, generation);
  }

  private releaseAudio(): void {
    const el = this.activeAudio;
    this.activeAudio = null;
    if (el) {
      el.onended = null;
      el.onerror = null;
      el.onplaying = null;
      try { el.pause(); el.currentTime = 0; } catch { /* Already detached. */ }
    }
    if (this.activeBlobUrl) URL.revokeObjectURL(this.activeBlobUrl);
    this.activeBlobUrl = null;
  }

  private finish(generation: number): void {
    if (generation !== this.generation) return;
    this.releaseAudio();
    this.chunks = [];
    this.chunkIndex = 0;
    const cb = this.onAllEnded;
    this.onAllEnded = null;
    audio.setDuck(0);
    this.setPlayback("idle");
    cb?.();
  }

  private async speakWithServer(text: string, generation: number, voiceId?: string, style?: string): Promise<void> {
    const controller = new AbortController();
    this.activeAbort = controller;
    const current = () => generation === this.generation && !controller.signal.aborted;
    try {
      const res = await fetch("/api/voice/tts", {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json" }, signal: controller.signal,
        body: JSON.stringify({ text: text.slice(0, 900), voiceId: voiceId ?? this.activeVoiceId, style }),
      });
      if (!current()) return;
      if (!res.ok) { this.speakWebSpeechFallback(text, generation); return; }
      const data = (await res.json()) as { audioBase64?: string; mimeType?: string };
      // Cancellation while JSON was being decoded must NOT start fallback audio.
      if (!current()) return;
      if (!data.audioBase64) { this.speakWebSpeechFallback(text, generation); return; }
      const url = base64ToBlobUrl(data.audioBase64, data.mimeType || "audio/wav");
      if (!current()) { URL.revokeObjectURL(url); return; }
      // Save the URL before construction so an Audio constructor failure is cleaned up.
      this.activeBlobUrl = url;
      const el = new Audio(url);
      this.activeAudio = el;
      const ownsAudio = () => current() && this.activeAudio === el;
      el.onplaying = () => { if (ownsAudio()) this.setPlayback("speaking"); };
      el.onended = () => { if (ownsAudio()) this.finish(generation); };
      el.onerror = () => {
        if (!ownsAudio()) return;
        this.releaseAudio();
        this.speakWebSpeechFallback(text, generation);
      };
      try {
        await el.play();
        if (ownsAudio()) this.setPlayback("speaking");
      } catch {
        if (!ownsAudio()) return;
        this.releaseAudio();
        this.speakWebSpeechFallback(text, generation);
      }
    } catch {
      if (!current()) return;
      this.releaseAudio();
      this.speakWebSpeechFallback(text, generation);
    } finally {
      if (this.activeAbort === controller) this.activeAbort = null;
    }
  }

  private speakWebSpeechFallback(text: string, generation: number): void {
    if (generation !== this.generation) return;
    if (!this.provider) { this.finish(generation); return; }
    this.chunks = chunkSentences(text);
    this.chunkIndex = 0;
    this.speakNext(generation);
  }

  private speakNext(generation: number): void {
    if (generation !== this.generation) return;
    const text = this.chunks[this.chunkIndex];
    if (!this.provider || !text) { this.finish(generation); return; }
    this.chunkIndex++;
    // The browser provider exposes utterance lifecycle, not waveform samples.
    this.setPlayback("speaking");
    try {
      this.provider.speak(text, { onend: () => this.speakNext(generation) });
    } catch { this.finish(generation); }
  }

  /** Stop speech only. Voice/model/task cancellation remains with its owner. */
  cancel(): void {
    ++this.generation; // Invalidate callbacks before abort/cancel can dispatch them.
    const cb = this.onAllEnded;
    this.onAllEnded = null;
    const controller = this.activeAbort;
    this.activeAbort = null;
    this.chunks = [];
    this.chunkIndex = 0;
    controller?.abort();
    this.releaseAudio();
    this.provider?.cancel();
    audio.setDuck(0);
    this.setPlayback("idle");
    cb?.();
  }
}

export const tts = new TTSManager();
