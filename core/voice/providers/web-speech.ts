/* Web Speech provider — browser SpeechRecognition (STT) + speechSynthesis (TTS).
   Runs on-device with no API keys when supported; surfaces clean Error codes
   so VoiceManager can automatically fail over to RelaySTT inside iframes or
   restricted browsers. */

import type { STTCallbacks, STTProvider, TTSProvider } from "./types";
import { useVoiceStore } from "../store";

/* Minimal typings — the Web Speech API is not in the standard TS DOM lib. */
interface WebSpeechRecognition extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error?: string; message?: string }) => void) | null;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [i: number]: { isFinal: boolean; [j: number]: { transcript: string } | undefined };
  };
}

declare global {
  interface Window {
    SpeechRecognition?: new () => WebSpeechRecognition;
    webkitSpeechRecognition?: new () => WebSpeechRecognition;
  }
}

export class WebSpeechSTT implements STTProvider {
  readonly id = "web-speech";
  private rec: WebSpeechRecognition | null = null;
  private callbacks: STTCallbacks | null = null;
  private restarting = false;

  available(): boolean {
    return typeof window !== "undefined" && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  }

  start(callbacks: STTCallbacks): void {
    if (!this.available()) {
      callbacks.onError(new Error("speech-unsupported"));
      return;
    }
    if (this.rec) this.stop();
    this.callbacks = callbacks;
    const Ctor = window.SpeechRecognition ?? window.webkitSpeechRecognition!;
    const rec = new Ctor();
    rec.lang = useVoiceStore.getState().language || "en-US";
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        const transcript = res?.[0]?.transcript ?? "";
        if (res?.isFinal) {
          const clean = transcript.trim();
          if (clean) this.callbacks?.onFinal(clean);
          interim = "";
        } else {
          interim += transcript;
        }
      }
      if (interim) this.callbacks?.onInterim(interim.trim());
    };

    rec.onend = () => {
      if (this.callbacks && !this.restarting && this.rec === rec) {
        this.restarting = true;
        try {
          rec.start();
        } catch {
          /* already stopped */
        }
        this.restarting = false;
      }
    };

    rec.onerror = (e) => {
      const code = e?.error || "speech-error";
      if (code === "aborted" || code === "no-speech") return;
      const err = new Error(code);
      err.name = code;
      this.callbacks?.onError(err);
    };

    this.rec = rec;
    try {
      rec.start();
    } catch (err) {
      this.rec = null;
      this.callbacks?.onError(err instanceof Error ? err : new Error("speech-start-failed"));
    }
  }

  stop(): void {
    this.callbacks = null;
    const rec = this.rec;
    this.rec = null;
    if (rec) {
      try {
        rec.stop();
      } catch {
        /* ignore */
      }
    }
  }

  cancel(): void {
    this.callbacks = null;
    const rec = this.rec;
    this.rec = null;
    if (rec) {
      try {
        rec.abort();
      } catch {
        /* ignore */
      }
    }
  }
}

let cachedVoiceKey = "";
let cachedVoice: SpeechSynthesisVoice | null = null;
function pickVoice(lang: string): SpeechSynthesisVoice | null {
  if (cachedVoice && cachedVoiceKey === lang) return cachedVoice;
  if (typeof speechSynthesis === "undefined") return null;
  const voices = speechSynthesis.getVoices();
  const prefix = lang.split("-")[0] || "en";
  cachedVoice =
    voices.find((v) => v.lang === lang && v.localService) ??
    voices.find((v) => v.lang === lang) ??
    voices.find((v) => v.lang.startsWith(prefix)) ??
    voices.find((v) => v.lang.startsWith("en")) ??
    voices[0] ??
    null;
  cachedVoiceKey = lang;
  return cachedVoice;
}

export class WebSpeechTTS implements TTSProvider {
  readonly id = "web-speech";
  private active: SpeechSynthesisUtterance | null = null;
  private endCallback: (() => void) | null = null;

  available(): boolean {
    return typeof window !== "undefined" && "speechSynthesis" in window;
  }

  speak(text: string, opts: { onend?: () => void; rate?: number }): void {
    if (!this.available()) return;
    this.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const lang = useVoiceStore.getState().language || "en-US";
    const voice = pickVoice(lang);
    u.lang = lang;
    if (voice) u.voice = voice;
    u.rate = opts.rate ?? 1.05;
    u.pitch = 1;
    u.onend = () => {
      this.active = null;
      const cb = this.endCallback;
      this.endCallback = null;
      cb?.();
    };
    u.onerror = () => {
      this.active = null;
      const cb = this.endCallback;
      this.endCallback = null;
      cb?.();
    };
    this.endCallback = opts.onend ?? null;
    this.active = u;
    speechSynthesis.speak(u);
  }

  cancel(): void {
    if (typeof speechSynthesis === "undefined") return;
    speechSynthesis.cancel();
    const cb = this.endCallback;
    this.endCallback = null;
    this.active = null;
    cb?.();
  }

  get speaking(): boolean {
    return this.active !== null || (typeof speechSynthesis !== "undefined" && speechSynthesis.speaking);
  }
}