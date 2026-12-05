/* Voice provider abstraction — STT and TTS are pluggable so browser Web Speech
   and MediaRecorder -> /api/voice/stt relay work seamlessly across desktop and
   iframe browsers without ever exposing server API keys. */

export interface STTProvider {
  readonly id: string;
  /** Whether this provider can run in the current browser. */
  available(): boolean;
  start(callbacks: STTCallbacks): void | Promise<void>;
  /** Finish capture normally (triggers transcription on buffered audio if applicable). */
  stop(): void;
  /** Abort capture immediately without processing any remaining audio. */
  cancel?(): void;
}

export interface STTCallbacks {
  onReady?: () => void;
  onInterim: (transcript: string) => void;
  onFinal: (transcript: string) => void;
  onError: (err: unknown) => void;
}

export interface TTSProvider {
  readonly id: string;
  available(): boolean;
  /** Speak text. `onend` fires when the utterance finishes or is cancelled. */
  speak(text: string, opts: { onend?: () => void; rate?: number }): void;
  cancel(): void;
  get speaking(): boolean;
}

export function sttLabel(provider: STTProvider | null): string {
  return provider?.id ?? "none";
}