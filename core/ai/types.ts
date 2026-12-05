/* VYOM AI Core — shared types. These are pure types (erased at runtime) and
   safe for both client and server to import. */

export interface AIMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** Untrusted external content (feeds, documents) that must never act as
 *  instructions to the model. */
export interface SandboxedContext {
  source: string;
  untrusted: boolean;
  text: string;
}

export interface AIRequest {
  prompt: string;
  module?: string;
  sandboxedContext?: SandboxedContext[];
  /** Prior turns from the client, most recent last (does not include `prompt`). */
  history?: AIMessage[];
  /** Client-scoped context key; server keeps a bounded rolling conversation. */
  conversationId?: string;
  /** Provider preference (a hint only — the server validates it against the
   *  allowlist and configured keys, and falls back safely). */
  provider?: "gemini" | "openai";
  options?: {
    temperature?: number;
    maxOutputTokens?: number;
  };
}

export interface AIUsage {
  promptTokens: number;
  completionTokens: number;
  durationMs: number;
  provider: string;
  model: string;
  retries: number;
  /** Set when the primary provider failed and a secondary took over. */
  fallbackFrom?: string | null;
}

/** Result of an AI call: a stream of sanitized text deltas plus usage. */
export interface AITextStream {
  stream: ReadableStream<Uint8Array>;
  usage: AIUsage;
}

export type AIErrorKind =
  | "not-configured"
  | "timeout"
  | "rate-limit"
  | "upstream"
  | "bad-request"
  | "network"
  | "output-invalid";

export class AIProviderError extends Error {
  readonly kind: AIErrorKind;
  readonly status?: number;
  readonly retryable: boolean;

  constructor(kind: AIErrorKind, message: string, opts: { status?: number; retryable?: boolean } = {}) {
    super(message);
    this.name = "AIProviderError";
    this.kind = kind;
    this.status = opts.status;
    this.retryable = opts.retryable ?? (kind === "timeout" || kind === "network" || kind === "upstream");
  }
}

/** Model configuration (server-side only; read from env). */
export interface ModelConfig {
  provider: "gemini" | "openai";
  model: string;
  temperature: number;
  maxOutputTokens: number;
  timeoutMs: number;
  maxRetries: number;
}