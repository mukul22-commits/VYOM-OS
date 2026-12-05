/* Server-side append-only audit file — mirrors the client audit log for
   auth / AI-proxy events. Local only, never transmitted. */

import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const DATA_DIR = join(process.cwd(), ".data");
const LOG_FILE = join(DATA_DIR, "audit.ndjson");

export function auditLogFile(
  source: string,
  action: string,
  opts: { ok?: boolean; detail?: string } = {}
): void {
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    appendFileSync(
      LOG_FILE,
      JSON.stringify({
        ts: new Date().toISOString(),
        severity: opts.ok === false ? "critical" : "info",
        source,
        action,
        ok: opts.ok ?? true,
        detail: opts.detail,
      }) + "\n"
    );
  } catch {
    // audit logging must never crash a request
  }
}
