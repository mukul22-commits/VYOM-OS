/* Provider failover — tries configured providers in order (primary from
   AI_PROVIDER, secondary = the other one, only when its key is set). Each
   provider gets its own retry budget and its own timeout; when a provider is
   exhausted (retryable failure) or fails outright, the next provider takes
   over. Failover is recorded in usage/audit so operator health is visible. */

import { AIProviderError, type AIMessage, type ModelConfig } from "../types";
import type { AIProvider, ProviderCall } from "./types";

export interface ProviderAttempt {
  config: ModelConfig;
  provider: AIProvider;
}

export interface FallbackResult {
  stream: ReadableStream<Uint8Array>;
  provider: string;
  model: string;
  /** Extra attempts beyond the first (within-provider retries + failovers). */
  retries: number;
  /** Provider id we started with, when a failover happened. */
  fallbackFrom: string | null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Build the ordered attempt list: requested provider first, then the rest. */
export function orderAttempts(
  configs: ModelConfig[],
  requested: string | undefined,
  factory: (config: ModelConfig) => AIProvider
): ProviderAttempt[] {
  const ordered = requested
    ? [...configs].sort((a, b) => (a.provider === requested ? -1 : b.provider === requested ? 1 : 0))
    : [...configs];
  return ordered.map((config) => ({ config, provider: factory(config) }));
}

/**
 * Try each provider in order. Per attempt: timeout via AbortController, then
 * `config.maxRetries` retries of retryable errors with linear backoff. If a
 * provider is exhausted, fail over to the next one.
 */
export async function completeWithFallback(
  attempts: ProviderAttempt[],
  call: { system: string; messages: AIMessage[]; options: ProviderCall["options"] },
  outerSignal: AbortSignal
): Promise<FallbackResult> {
  if (attempts.length === 0) {
    throw new AIProviderError("not-configured", "no AI provider is configured");
  }

  let retries = 0;
  let fallbackFrom: string | null = null;

  for (let i = 0; i < attempts.length; i++) {
    const { config, provider } = attempts[i];
    const controller = new AbortController();
    const onOuterAbort = () => controller.abort();
    outerSignal.addEventListener("abort", onOuterAbort);
    const timer = setTimeout(() => controller.abort(), config.timeoutMs);

    try {
      for (let attempt = 0; attempt <= config.maxRetries; attempt++) {
        try {
          const stream = await provider.complete({
            system: call.system,
            messages: call.messages,
            signal: controller.signal,
            options: call.options,
          });
          return { stream, provider: provider.id, model: config.model, retries, fallbackFrom };
        } catch (err) {
          const retryable = err instanceof AIProviderError && err.retryable;
          if (retryable && attempt < config.maxRetries && !outerSignal.aborted) {
            retries++;
            await sleep(350 * (attempt + 1));
            continue;
          }
          throw err;
        }
      }
    } catch (err) {
      if (i < attempts.length - 1 && !outerSignal.aborted) {
        // fail over to the next provider; count it as one retry for metrics
        fallbackFrom = provider.id;
        retries++;
        continue;
      }
      throw err;
    } finally {
      clearTimeout(timer);
      outerSignal.removeEventListener("abort", onOuterAbort);
    }
  }

  throw new AIProviderError("upstream", "no provider produced a stream");
}