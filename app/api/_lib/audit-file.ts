/* Server-side append-only audit file — mirrors the client audit log for
   auth / AI-proxy events. Local only, never transmitted. */

import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const DATA_DIR = join(process.cwd(), ".data");
const LOG_FILE = join(DATA_DIR, "audit.ndjson");

function cleanLogField(raw: string | undefined, maxLen: number): string | undefined {
  if (raw === undefined) return undefined;
  return String(raw)
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

export function auditLogFile(
  source: string,
  action: string,
  opts: { ok?: boolean; detail?: string } = {}
): void {
  try {
    mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
    appendFileSync(
      LOG_FILE,
      JSON.stringify({
        ts: new Date().toISOString(),
        severity: opts.ok === false ? "critical" : "info",
        source: cleanLogField(source, 48) ?? "system",
        action: cleanLogField(action, 80) ?? "event",
        ok: opts.ok ?? true,
        detail: cleanLogField(opts.detail, 300),
      }) + "\n",
      { mode: 0o600 }
    );
  } catch {
    // audit logging must never crash a request
  }
}
