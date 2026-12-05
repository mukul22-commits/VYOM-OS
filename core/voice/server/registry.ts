/* Server STT registry — resolves VOICE_SERVER_STT_PROVIDER or available server keys. */

import type { ServerSTTProvider } from "./providers";
import { OpenAIWhisperSTT } from "./openai-whisper";
import { GeminiSTT } from "./gemini-stt";
import { resolveGeminiApiKey } from "@/core/ai/config";

export function createServerSTTProvider(): ServerSTTProvider | null {
  const provider = (process.env.VOICE_SERVER_STT_PROVIDER ?? "").toLowerCase().trim();
  if (provider === "openai-whisper") return new OpenAIWhisperSTT();
  if (provider === "gemini") return new GeminiSTT();
  if (resolveGeminiApiKey()) return new GeminiSTT();
  if (process.env.OPENAI_API_KEY) return new OpenAIWhisperSTT();
  return null;
}