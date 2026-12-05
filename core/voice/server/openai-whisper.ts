/* OpenAI Whisper STT provider — server-side only. The API key is read from the
   environment and never shipped to the client. */

import { AIProviderError } from "@/core/ai/types";
import type { ServerSTTProvider, ServerSTTResult } from "./providers";

export class OpenAIWhisperSTT implements ServerSTTProvider {
  readonly id = "openai-whisper";

  constructor(
    private readonly baseUrl: string = process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1"
  ) {}

  async transcribe(audio: Blob, mime: string): Promise<ServerSTTResult> {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      throw new AIProviderError("not-configured", "OPENAI_API_KEY is not set");
    }
    const form = new FormData();
    form.append("file", audio, `utterance.${mime.includes("webm") ? "webm" : "m4a"}`);
    form.append("model", process.env.VOICE_SERVER_STT_MODEL ?? "whisper-1");

    const res = await fetch(`${this.baseUrl}/audio/transcriptions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
    });
    if (!res.ok) {
      throw new AIProviderError("upstream", `whisper ${res.status}`, {
        status: res.status,
        retryable: res.status === 429 || res.status >= 500,
      });
    }
    const data = (await res.json()) as { text?: string };
    return { transcript: data.text ?? "" };
  }
}