/* Provider abstraction — any model backend that can stream text deltas.
   Implementations parse their upstream SSE and emit raw text chunks; the AI
   core is responsible for sanitization, action extraction, and audit. */

import type { AIMessage, ModelConfig } from "../types";

export interface ProviderCall {
  system: string;
  messages: AIMessage[];
  signal: AbortSignal;
  options: { temperature: number; maxOutputTokens: number };
}

export interface AIProvider {
  readonly id: string;
  /** Stream of extracted text deltas (already SSE-decoded, unsanitized). */
  complete(call: ProviderCall): Promise<ReadableStream<Uint8Array>>;
}

/** SSE parser shared by streaming providers: yields data payloads. */
export async function* ssePayloads(
  body: ReadableStream<Uint8Array<ArrayBuffer>>,
  signal: AbortSignal
): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      if (signal.aborted) throw new Error("aborted");
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith("data:")) {
          const payload = trimmed.slice(5).trim();
          if (payload && payload !== "[DONE]") yield payload;
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}