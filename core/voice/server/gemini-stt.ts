/* Gemini STT provider — server-side speech transcription via @google/genai.
   API key stays on the server; supports WebM/Opus, MP4, OGG, WAV uploads. */

import { GoogleGenAI } from "@google/genai";
import { resolveGeminiApiKey } from "@/core/ai/config";
import { AIProviderError } from "@/core/ai/types";
import type { ServerSTTProvider, ServerSTTResult } from "./providers";

export class GeminiSTT implements ServerSTTProvider {
  readonly id = "gemini";

  async transcribe(audio: Blob, mime: string): Promise<ServerSTTResult> {
    const apiKey = resolveGeminiApiKey();
    if (!apiKey) {
      throw new AIProviderError("not-configured", "GEMINI_API_KEY is not set");
    }

    const cleanMime = (mime || "audio/webm").split(";")[0].trim() || "audio/webm";
    const bytes = Buffer.from(await audio.arrayBuffer());
    if (bytes.length === 0) {
      return { transcript: "" };
    }

    const ai = new GoogleGenAI({
      apiKey,
      apiVersion: "v1beta",
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });

    const primaryModel = process.env.VOICE_SERVER_STT_MODEL ?? "gemini-3.5-transcribe";
    const candidates = Array.from(new Set([primaryModel, "gemini-3.5-flash-lite"]));
    const contents = [
      {
        role: "user" as const,
        parts: [
          {
            inlineData: {
              mimeType: cleanMime,
              data: bytes.toString("base64"),
            },
          },
          {
            text: "Transcribe the spoken audio accurately with natural punctuation. Output only the verbatim transcript text, or an empty string if there is no speech.",
          },
        ],
      },
    ];

    let lastErr: unknown = null;
    for (let i = 0; i < candidates.length; i++) {
      const model = candidates[i];
      const hasFallback = i < candidates.length - 1;
      try {
        const response = await ai.models.generateContent({
          model,
          contents,
        });
        return { transcript: (response.text ?? "").trim() };
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        if (hasFallback && /404|503|UNAVAILABLE|not found/i.test(msg)) {
          continue;
        }
        const isQuota = /429|rate|quota|exhaust/i.test(msg);
        throw new AIProviderError("upstream", msg, {
          status: isQuota ? 429 : 502,
          retryable: isQuota,
        });
      }
    }

    const msg = lastErr instanceof Error ? lastErr.message : String(lastErr ?? "STT failed");
    throw new AIProviderError("upstream", msg, { status: 502, retryable: false });
  }
}
