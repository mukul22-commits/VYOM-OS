/* Server-only .env.local hydration.
   Next.js does not override pre-existing container template vars such as
   GEMINI_API_KEY="MY_GEMINI_API_KEY" or deprecated GEMINI_MODEL defaults.
   This helper (imported strictly by Node API route handlers) ensures .env.local
   takes effect cleanly without leaking Node built-ins into client bundles. */

import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const PLACEHOLDER_KEYS = new Set(["MY_GEMINI_API_KEY", "your-gemini-api-key", "REPLACE_ME"]);
const DEPRECATED_MODEL_RE = /^gemini-(1\.|2\.0|pro$)/i;

let lastMtimeMs = -1;

function isPlaceholder(val: string | undefined): boolean {
  if (!val) return true;
  const t = val.trim();
  return !t || PLACEHOLDER_KEYS.has(t) || /^your[_-]/i.test(t);
}

export function hydrateServerEnv(): void {
  if (process.env.VITEST === "true") return;

  try {
    const envPath = join(process.cwd(), ".env.local");
    if (!existsSync(envPath)) return;
    const mtimeMs = statSync(envPath).mtimeMs;
    if (mtimeMs === lastMtimeMs) return;
    lastMtimeMs = mtimeMs;

    const raw = readFileSync(envPath, "utf8");
    const parsed: Record<string, string> = {};
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq <= 0) continue;
      const k = trimmed.slice(0, eq).trim();
      let v = trimmed.slice(eq + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      parsed[k] = v;
    }

    if (parsed.GEMINI_API_KEY && !isPlaceholder(parsed.GEMINI_API_KEY)) {
      if (isPlaceholder(process.env.GEMINI_API_KEY) || mtimeMs > 0) {
        process.env.GEMINI_API_KEY = parsed.GEMINI_API_KEY;
      }
    }
    if (
      parsed.GEMINI_MODEL &&
      (!process.env.GEMINI_MODEL || DEPRECATED_MODEL_RE.test(process.env.GEMINI_MODEL.trim()))
    ) {
      process.env.GEMINI_MODEL = parsed.GEMINI_MODEL;
    }
    for (const key of ["VYOM_AI_VOICE_ID", "AI_PROVIDER", "ELEVENLABS_API_KEY", "OPENAI_API_KEY"]) {
      if (parsed[key] && !isPlaceholder(parsed[key])) {
        process.env[key] = parsed[key];
      }
    }
  } catch {
    // Non-fatal: continue with process.env
  }
}
