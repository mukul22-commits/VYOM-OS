/* Output structure validation — defense-in-depth on model output.
   Per chunk: strip control characters (they never belong in assistant text).
   Final text: assert no control characters remain before it is stored in
   conversation context. Total output is capped so a runaway model can never
   exhaust server memory. Pure, testable, used by the streaming pipe. */

import { AIProviderError } from "../types";

export const MAX_OUTPUT_CHARS = 64_000;

/** Everything except newline/tab/carriage return. */
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/** Strip control characters from a text delta. */
export function stripControlChars(text: string): string {
  return text.replace(CONTROL_CHARS, "");
}

/** Cap total output; reports whether truncation happened. */
export function capOutput(text: string, max = MAX_OUTPUT_CHARS): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false };
  return { text: text.slice(0, max), truncated: true };
}

/** Hard validation of final text (throws on control chars). Used before
 *  appending to conversation context — never silently forwards junk. */
export function assertOutputSafe(text: string): string {
  if (CONTROL_CHARS.test(text)) {
    throw new AIProviderError("output-invalid", "output contains control characters");
  }
  return text;
}