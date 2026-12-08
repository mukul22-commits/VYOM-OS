/* VYOM AI Core — orchestrates a provider call end-to-end:
     validate → fence untrusted content → provider chain (fallback + retry +
     timeout) → sanitizing stream (redaction, control chars, length cap)
     → audit + usage metrics → update conversation context.
   The core returns *text only*. It never executes actions; ACTION lines in
   output are extracted and validated by the tool layer elsewhere. */

import {
  AIProviderError,
  type AIMessage,
  type AIRequest,
  type AITextStream,
} from "./types";
import {
  resolveProviderConfigs,
  resolveModelConfig,
  aiProviderConfigured,
  isProviderId,
} from "./config";
import { SYSTEM_PROMPT, looksLikeInjection } from "./prompts";
import { buildUserTurn } from "./security";
import { assertOutputSafe } from "./security/validate";
import { sanitizingStream, type SanitizePipeResult } from "./streaming/sanitizing";
import { createProvider } from "./providers";
import type { AIProvider } from "./providers/types";
import { completeWithFallback, orderAttempts } from "./providers/fallback";
import { appendTurn } from "./context";
import { recordRequest, recordFailure, recordRedaction } from "./metrics";
import { extractActions } from "./tools";
import type { ModelConfig } from "./types";

const MAX_PROMPT = 8_000;
const MAX_CONTEXT_BLOCKS = 8;
const MAX_CONTEXT_LEN = 12_000;

export type AuditFn = (source: string, action: string, opts: { ok?: boolean; detail?: string }) => void;

export interface RunAIOptions {
  /** External signal (e.g. client cancellation). */
  signal?: AbortSignal;
  /** Audit/telemetry key (session sub or IP). */
  auditKey: string;
  /** Audit sink — the route wires this to the server audit log. */
  audit?: AuditFn;
  /** Provider factory — injectable for tests. */
  providerFactory?: (config: ModelConfig) => AIProvider;
}

export async function runAI(
  request: AIRequest,
  opts: RunAIOptions
): Promise<AITextStream> {
  const started = Date.now();
  const audit = opts.audit ?? (() => undefined);
  const auditKey = opts.auditKey;
  const factory = opts.providerFactory ?? createProvider;

  if (!aiProviderConfigured()) {
    throw new AIProviderError(
      "not-configured",
      "no AI provider API key is configured on the server"
    );
  }

  // ---- input validation ---------------------------------------------------
  if (typeof request.prompt !== "string" || request.prompt.length === 0) {
    throw new AIProviderError("bad-request", "empty prompt");
  }
  if (request.prompt.length > MAX_PROMPT) {
    throw new AIProviderError("bad-request", "prompt too large");
  }
  const rawBlocks = Array.isArray(request.sandboxedContext) ? request.sandboxedContext : [];
  const blocks = rawBlocks.slice(0, MAX_CONTEXT_BLOCKS).map((b) => ({
    source: typeof b?.source === "string" ? b.source.slice(0, 120) : "context",
    untrusted: true as const,
    text: typeof b?.text === "string" ? b.text : "",
  }));
  const contextText = blocks.map((b) => b.text).join("\n");
  if (contextText.length > MAX_CONTEXT_LEN) {
    throw new AIProviderError("bad-request", "context too large");
  }
  if (looksLikeInjection(request.prompt)) {
    throw new AIProviderError(
      "output-invalid",
      "prompt rejected: injection patterns detected"
    );
  }

  // ---- build the message window -------------------------------------------
  const system = SYSTEM_PROMPT;
  const userTurn = buildUserTurn(request.prompt, request.module, blocks);
  const rawHistory = Array.isArray(request.history) ? request.history : [];
  const history: AIMessage[] = rawHistory
    .filter(
      (h): h is AIMessage =>
        Boolean(h) &&
        (h.role === "user" || h.role === "assistant") &&
        typeof h.content === "string" &&
        h.content.length <= MAX_PROMPT
    )
    .slice(-24)
    .map((h) => ({ role: h.role, content: h.content }));
  const messages: AIMessage[] = [...history, { role: "user", content: userTurn }];

  // ---- provider chain (client preference is a validated hint) --------------
  const requested = isProviderId(request.provider) ? request.provider : undefined;
  const attempts = orderAttempts(resolveProviderConfigs(), requested, factory);
  const outer = opts.signal ?? new AbortController().signal;
  const generation = attempts[0]?.config ?? resolveModelConfig();

  let upstream: ReadableStream<Uint8Array> | null = null;
  let providerName = "none";
  let modelName = "";
  let retries = 0;
  let fallbackFrom: string | null = null;

  try {
    const result = await completeWithFallback(
      attempts,
      {
        system,
        messages,
        options: {
          temperature: generation.temperature,
          maxOutputTokens: generation.maxOutputTokens,
        },
      },
      outer
    );
    upstream = result.stream;
    providerName = result.provider;
    modelName = result.model;
    retries = result.retries;
    fallbackFrom = result.fallbackFrom;
  } catch (err) {
    if (err instanceof AIProviderError) throw err;
    throw new AIProviderError("upstream", String(err));
  }

  // ---- sanitize + forward + measure ----------------------------------------
  const onSettled = (result: SanitizePipeResult, aborted: boolean): void => {
    const durationMs = Date.now() - started;
    const promptTokens = estimateTokens(messages.map((m) => m.content).join("\n"));
    const completionTokens = estimateTokens(result.fullText);

    if (result.redactions.length > 0) {
      recordRedaction(auditKey, result.redactions.length);
      audit("ai", "output-redaction", { ok: false, detail: result.redactions.map((r) => r.name).join(",") });
    }
    if (result.truncated) {
      audit("ai", "output-truncated", { ok: false, detail: "output cap exceeded" });
    }
    if (aborted) {
      recordFailure(auditKey);
      audit("ai", "stream-aborted", { ok: false });
    } else {
      recordRequest(auditKey, { promptTokens, completionTokens, durationMs });
      audit("ai", "stream-complete", {
        ok: true,
        detail: `${providerName}:${modelName} tokens=${promptTokens}+${completionTokens} retries=${retries} fallback=${fallbackFrom ?? "none"}`,
      });
      if (request.conversationId && result.fullText) {
        const finalText = assertOutputSafe(result.fullText.slice(0, 2000));
        appendTurn(request.conversationId, request.prompt, finalText);
      }
    }

    // audit proposed actions (validated by the tool layer; none executed here)
    for (const action of extractActions(result.fullText)) {
      if (action.verdict.allowed) {
        audit("ai", "ai-proposed-action", { ok: true, detail: action.parsed?.type ?? "unknown" });
      } else {
        audit("ai", "ai-action-rejected", { ok: false, detail: action.verdict.reason ?? "rejected" });
      }
    }
  };

  const stream = sanitizingStream(upstream!, {
    signal: outer,
    onSettled,
  });

  return {
    stream,
    usage: {
      promptTokens: 0,
      completionTokens: 0,
      durationMs: 0,
      provider: providerName,
      model: modelName,
      retries,
      fallbackFrom,
    },
  };
}

/** Rough token estimate (~4 chars/token) for usage metrics. */
export function estimateTokens(text: string): number {
  return Math.max(1, Math.round(text.length / 4));
}