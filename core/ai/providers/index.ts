/* Provider registry — resolves the configured provider from env. */

import type { ModelConfig } from "../types";
import type { AIProvider } from "./types";
import { GeminiProvider } from "./gemini";
import { OpenAIProvider } from "./openai";

export function createProvider(config: ModelConfig): AIProvider {
  if (config.provider === "openai") {
    return new OpenAIProvider(config.model);
  }
  return new GeminiProvider(config.model);
}