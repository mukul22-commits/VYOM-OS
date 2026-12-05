/* SOC state persistence — upgrades "Enterprise state persistence: PARTIAL".
   Mirrors the enterprise P5 pattern (PersistencePort + schema versioning +
   atomic saves) for the in-memory SOC alert store:

   - initSocPersistence(port) loads the newest VALID snapshot fail-closed
     (corrupt JSON or unknown future schema → rejected, memory stays default)
   - every alert mutation auto-schedules a debounced persist via the hook
     registered into core/soc/index.ts
   - sessions/credentials are never here — alerts only */

import { audit } from "../security/audit-log";
import {
  restoreSoc,
  setSocPersistHook,
  snapshotSoc,
  type SocSnapshot,
} from "./index";
import type { PersistencePort } from "../enterprise/persistence";

export const SOC_SCHEMA_VERSION = 1;
const KEY = "soc-alerts";
const DEBOUNCE_MS = 500;

interface StoredSocSnapshot extends SocSnapshot {
  schemaVersion: number;
  savedAt: number;
}

let initialized = false;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let pendingSave: Promise<void> | null = null;

function writeNow(port: PersistencePort): Promise<void> {
  if (!pendingSave) {
    const snap: StoredSocSnapshot = {
      ...snapshotSoc(),
      schemaVersion: SOC_SCHEMA_VERSION,
      savedAt: Date.now(),
    };
    const job = port.save(KEY, JSON.stringify(snap));
    pendingSave = (async () => {
      try {
        await job;
      } catch (err) {
        audit("soc", "persistence:save-failed", { ok: false, detail: String(err).slice(0, 120) });
      } finally {
        pendingSave = null;
      }
    })();
  }
  return pendingSave;
}

export async function initSocPersistence(port: PersistencePort): Promise<{ restored: number }> {
  let restored = 0;

  try {
    const raw = await port.load(KEY);
    if (raw !== null) {
      const parsed = JSON.parse(raw) as StoredSocSnapshot;
      if (parsed.schemaVersion !== SOC_SCHEMA_VERSION) {
        audit("soc", "persistence:schema-refused", {
          ok: false,
          detail: `snapshot v${(parsed as { schemaVersion?: number }).schemaVersion} ≠ supported v${SOC_SCHEMA_VERSION}`,
        });
      } else if (!Array.isArray(parsed.alerts)) {
        audit("soc", "persistence:corrupt-refused", { ok: false, detail: "alerts not an array" });
      } else if (typeof parsed.seq !== "number" || !Number.isFinite(parsed.seq)) {
        audit("soc", "persistence:corrupt-refused", { ok: false, detail: "invalid seq" });
      } else {
        restoreSoc({ seq: parsed.seq, alerts: parsed.alerts });
        restored = parsed.alerts.length;
      }
    }
  } catch (err) {
    audit("soc", "persistence:load-failed", { ok: false, detail: String(err).slice(0, 120) });
  }

  setSocPersistHook(() => {
    if (debounceTimer !== null) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      void writeNow(port);
    }, DEBOUNCE_MS);
  });

  initialized = true;
  audit("soc", "persistence:init", { ok: true, detail: `restored=${restored}` });
  return { restored };
}

export function socPersistenceActive(): boolean {
  return initialized;
}

/** Test/restart hook — flush any pending debounced write immediately. */
export function flushSocPersistence(port: PersistencePort): Promise<void> {
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  return writeNow(port);
}
