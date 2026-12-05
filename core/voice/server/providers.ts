/* Server-side STT provider abstraction — used by /api/voice/stt. Keys live in
   env vars here and never reach the client. Providers can be swapped via
   VOICE_SERVER_STT_PROVIDER. */

import type { AIProviderError } from "@/core/ai/types";

export interface ServerSTTResult {
  transcript: string;
  language?: string;
}

export interface ServerSTTProvider {
  readonly id: string;
  transcribe(audio: Blob, mime: string): Promise<ServerSTTResult>;
}

export { AIProviderError };
export { createServerSTTProvider } from "./registry";
export { GeminiSTT } from "./gemini-stt";
export { OpenAIWhisperSTT } from "./openai-whisper";