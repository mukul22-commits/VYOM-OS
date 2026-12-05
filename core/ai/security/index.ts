/* VYOM AI security layer — prompt-injection defense (fencing + heuristics),
   input classification, and output validation/redaction. Re-exports the
   existing prompts.ts and sanitize.ts modules under one boundary so the AI
   core and route handlers import a single security surface. */

export {
  SYSTEM_PROMPT,
  fenceUntrusted,
  looksLikeInjection,
} from "../prompts";
export {
  sanitizeOutput,
  containsCredentialLike,
  type Redaction,
} from "../sanitize";
export {
  stripControlChars,
  capOutput,
  assertOutputSafe,
  MAX_OUTPUT_CHARS,
} from "./validate";

import { fenceUntrusted, looksLikeInjection } from "../prompts";
import type { SandboxedContext } from "../types";

/** Classify a raw input string as user instruction vs. untrusted content. */
export function classifyInput(text: string): { injection: boolean; unsafe: boolean } {
  const injection = looksLikeInjection(text);
  const unsafe = injection || text.length === 0;
  return { injection, unsafe };
}

/** Build the user-turn text with untrusted content fenced. */
export function buildUserTurn(
  prompt: string,
  module: string | undefined,
  blocks: SandboxedContext[]
): string {
  return [
    module ? `Active module: ${module}` : "",
    fenceUntrusted(blocks),
    "User instruction:",
    prompt,
  ]
    .filter(Boolean)
    .join("\n");
}