/* Google Gemini provider — server-side streaming via the official @google/genai SDK.
   The API key is read from the environment inside this module and never leaves the server. */

import { GoogleGenAI } from "@google/genai";
import { resolveGeminiApiKey } from "../config";
import { AIProviderError } from "../types";
import type { AIProvider, ProviderCall } from "./types";

export class GeminiProvider implements AIProvider {
  readonly id = "gemini";

  constructor(private readonly model: string) {}

  async complete(call: ProviderCall): Promise<ReadableStream<Uint8Array>> {
    const apiKey = resolveGeminiApiKey();
    if (!apiKey) {
      throw new AIProviderError("not-configured", "GEMINI_API_KEY is not set");
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });

    const contents = call.messages.map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    }));

    const requestedModel = this.model || "gemini-4-hydrogen";
    const candidates = Array.from(
      new Set([requestedModel, "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"])
    );

    let responseStream: AsyncIterable<{ text?: string }> | null = null;
    let lastErr: unknown = null;
    let cleanupAbort: (() => void) | null = null;

    for (let i = 0; i < candidates.length; i++) {
      const candidate = candidates[i];
      const hasFallback = i < candidates.length - 1;
      const isGemini4 = candidate.startsWith("gemini-4");

      const attemptCtrl = new AbortController();
      const onParentAbort = () => attemptCtrl.abort(call.signal.reason);
      if (call.signal.aborted) {
        attemptCtrl.abort(call.signal.reason);
      } else {
        call.signal.addEventListener("abort", onParentAbort, { once: true });
      }
      const attemptBudgetMs = 10_000;
      const attemptTimer = hasFallback
        ? setTimeout(() => attemptCtrl.abort(new Error("candidate_timeout")), attemptBudgetMs)
        : null;

      const config: Record<string, unknown> = {
        systemInstruction: call.system,
        abortSignal: attemptCtrl.signal,
      };
      if (!isGemini4) {
        config.temperature = call.options.temperature;
        config.maxOutputTokens = call.options.maxOutputTokens;
      }

      try {
        responseStream = await ai.models.generateContentStream({
          model: candidate,
          contents,
          config,
        });
        if (attemptTimer) clearTimeout(attemptTimer);
        cleanupAbort = () => {
          call.signal.removeEventListener("abort", onParentAbort);
        };
        break;
      } catch (err) {
        if (attemptTimer) clearTimeout(attemptTimer);
        call.signal.removeEventListener("abort", onParentAbort);
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        const status = (err as { status?: number })?.status;
        const timedOutCandidate = attemptCtrl.signal.aborted && !call.signal.aborted;
        const isTransientOrMissing =
          status === 503 || status === 404 || /503|UNAVAILABLE|404|timeout|abort/i.test(msg);
        if ((timedOutCandidate || isTransientOrMissing) && hasFallback && !call.signal.aborted) {
          continue;
        }
        if (status === 429 || msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED")) {
          throw new AIProviderError("rate-limit", msg, { status: 429, retryable: true });
        }
        if (status === 400 || msg.includes("400") || msg.includes("INVALID_ARGUMENT")) {
          throw new AIProviderError("bad-request", msg, { status: 400, retryable: false });
        }
        throw new AIProviderError("upstream", msg, {
          status,
          retryable: !status || status >= 500,
        });
      }
    }

    if (!responseStream) {
      cleanupAbort?.();
      const msg = lastErr instanceof Error ? lastErr.message : String(lastErr ?? "upstream error");
      throw new AIProviderError("upstream", msg, { status: 503, retryable: true });
    }

    const encoder = new TextEncoder();
    return new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          for await (const chunk of responseStream) {
            if (call.signal.aborted) break;
            const text = chunk.text;
            if (text) controller.enqueue(encoder.encode(text));
          }
          controller.close();
        } catch (err) {
          if (call.signal.aborted) {
            controller.close();
          } else {
            controller.error(err);
          }
        } finally {
          cleanupAbort?.();
        }
      },
    });
  }
}