/* OpenAI-compatible provider (OpenAI, or any compatible gateway). Server-side;
   the API key never leaves the server. */

import { AIProviderError, type AIMessage } from "../types";
import type { AIProvider, ProviderCall } from "./types";
import { ssePayloads } from "./types";

const DEFAULT_BASE = "https://api.openai.com/v1";

export class OpenAIProvider implements AIProvider {
  readonly id = "openai";

  constructor(
    private readonly model: string,
    private readonly baseUrl: string = process.env.OPENAI_BASE_URL ?? DEFAULT_BASE
  ) {}

  private async fetchStream(
    messages: AIMessage[],
    system: string,
    signal: AbortSignal,
    opts: ProviderCall["options"]
  ): Promise<Response> {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      throw new AIProviderError("not-configured", "OPENAI_API_KEY is not set");
    }
    return fetch(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      signal,
      body: JSON.stringify({
        model: this.model,
        stream: true,
        temperature: opts.temperature,
        max_tokens: opts.maxOutputTokens,
        messages: [{ role: "system", content: system }, ...messages],
      }),
    });
  }

  async complete(call: ProviderCall): Promise<ReadableStream<Uint8Array>> {
    const res = await this.fetchStream(call.messages, call.system, call.signal, call.options);
    if (!res.ok) {
      throw new AIProviderError("upstream", `openai ${res.status}`, {
        status: res.status,
        retryable: res.status === 429 || res.status >= 500,
      });
    }
    if (!res.body) {
      throw new AIProviderError("upstream", "openai returned no body");
    }
    const body = res.body;

    const encoder = new TextEncoder();
    return new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          for await (const payload of ssePayloads(body, call.signal)) {
            let json: unknown;
            try {
              json = JSON.parse(payload);
            } catch {
              continue;
            }
            const delta = (json as { choices?: { delta?: { content?: string | null } }[] })
              ?.choices?.[0]?.delta?.content;
            if (delta) controller.enqueue(encoder.encode(delta));
          }
          controller.close();
        } catch (err) {
          controller.error(err);
        }
      },
    });
  }
}