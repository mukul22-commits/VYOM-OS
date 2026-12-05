/* Model configuration — read from server env vars. API keys never leave this
   module; nothing secret is exported to the client. The public config route
   exposes only *which* providers exist, whether they are configured, and the
   non-secret limits. */

import type { ModelConfig } from "./types";

export type ProviderId = "gemini" | "openai";

const PLACEHOLDER_KEYS = new Set(["MY_GEMINI_API_KEY", "your-gemini-api-key", "REPLACE_ME"]);
const DEPRECATED_MODEL_RE = /^gemini-(1\.|2\.0|pro$)/i;

function isPlaceholderKey(val: string | undefined): boolean {
  if (!val) return true;
  const t = val.trim();
  return !t || PLACEHOLDER_KEYS.has(t) || /^(your|my)[_-]/i.test(t);
}

/** Resolve GEMINI_API_KEY server-side, ignoring known unconfigured placeholders. */
export function resolveGeminiApiKey(): string | undefined {
  const envVal = process.env.GEMINI_API_KEY;
  return !isPlaceholderKey(envVal) ? envVal!.trim() : undefined;
}

/** Resolve GEMINI_MODEL server-side, skipping deprecated template defaults. */
export function resolveGeminiModel(): string {
  const envVal = process.env.GEMINI_MODEL?.trim();
  if (envVal && !DEPRECATED_MODEL_RE.test(envVal)) return envVal;
  return "gemini-4-hydrogen";
}

function int(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function isProviderId(value: unknown): value is ProviderId {
  return value === "gemini" || value === "openai";
}

export function providerConfigured(id: ProviderId): boolean {
  return id === "openai" ? !isPlaceholderKey(process.env.OPENAI_API_KEY) : Boolean(resolveGeminiApiKey());
}

function modelFor(id: ProviderId): string {
  return id === "openai" ? (process.env.OPENAI_MODEL ?? "gpt-4o-mini") : resolveGeminiModel();
}

function configFor(id: ProviderId): ModelConfig {
  return {
    provider: id,
    model: modelFor(id),
    temperature: 0.7,
    maxOutputTokens: int(process.env.AI_MAX_TOKENS, 1024),
    timeoutMs: int(process.env.AI_TIMEOUT_MS, 60_000),
    maxRetries: int(process.env.AI_MAX_RETRIES, 1),
  };
}

/** Ordered provider chain: primary (AI_PROVIDER) first, then the other
 *  provider — but only those with an API key configured are included. */
export function resolveProviderConfigs(): ModelConfig[] {
  const rawPrimary = process.env.AI_PROVIDER ?? "gemini";
  const primary: ProviderId = rawPrimary.toLowerCase() === "openai" ? "openai" : "gemini";
  const secondary: ProviderId = primary === "openai" ? "gemini" : "openai";
  return [primary, secondary].filter(providerConfigured).map(configFor);
}

/** Backward-compatible single config (primary provider, or a safe default). */
export function resolveModelConfig(): ModelConfig {
  const configs = resolveProviderConfigs();
  if (configs.length > 0) return configs[0];
  return {
    provider: "gemini",
    model: resolveGeminiModel(),
    temperature: 0.7,
    maxOutputTokens: 1024,
    timeoutMs: 60_000,
    maxRetries: 1,
  };
}

/** Whether any provider API key is configured (server-side only). */
export function aiProviderConfigured(): boolean {
  return Boolean(resolveGeminiApiKey() || !isPlaceholderKey(process.env.OPENAI_API_KEY));
}

export function resolveVoiceId(): string {
  const raw = (process.env.VYOM_AI_VOICE_ID ?? "ibbx9zDYGvLgtYzRbqqG").trim();
  return /^[a-zA-Z0-9_-]{3,64}$/.test(raw) ? raw : "ibbx9zDYGvLgtYzRbqqG";
}

/** Non-secret configuration safe for an authenticated client. */
export function getPublicAiConfig() {
  return {
    provider: resolveModelConfig().provider,
    providers: {
      gemini: { configured: providerConfigured("gemini"), model: modelFor("gemini") },
      openai: { configured: providerConfigured("openai"), model: modelFor("openai") },
    },
    limits: {
      maxTokens: int(process.env.AI_MAX_TOKENS, 1024),
      timeoutMs: int(process.env.AI_TIMEOUT_MS, 60_000),
      maxRetries: int(process.env.AI_MAX_RETRIES, 1),
    },
    voice: {
      id: resolveVoiceId(),
      ttsConfigured: Boolean(!isPlaceholderKey(process.env.ELEVENLABS_API_KEY) || resolveGeminiApiKey()),
      ttsEngine: !isPlaceholderKey(process.env.ELEVENLABS_API_KEY) ? "elevenlabs" : "gemini-3.8-flash-lite-tts",
      elevenLabsConfigured: !isPlaceholderKey(process.env.ELEVENLABS_API_KEY),
    },
  };
}