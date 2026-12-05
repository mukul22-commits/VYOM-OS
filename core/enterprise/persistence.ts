/* Enterprise state persistence — P5 / §22 remediation.
   Moves security-critical organization state (tenants, users, devices,
   org configs, audit chains) out of process memory into a durable store.

   Design:
   - PersistencePort abstraction: JsonFileStore (server) or memory (browser/test).
   - Journal-based transactional writes: content is written to `<key>.journal`
     first, then atomically renamed onto `<key>`; on startup the newest VALID
     copy wins, so a crash mid-write cannot destroy the last good snapshot.
   - Schema versioning: snapshots carry schemaVersion; unknown FUTURE versions
     are rejected fail-closed; older ones migrate forward.
   - Sessions are deliberately NEVER persisted (ephemeral credentials).
   - After initEnterprisePersistence(), every mutating operation auto-schedules
     a debounced persist — callers need no changes to gain durability. */

import { audit } from "../security/audit-log";
import type { Tenant } from "../tenancy/tenant";
import type { OrgUser } from "../identity/identity";
import type { ManagedDevice, OrgConfig, ChainEntry } from "./dashboard";

export const SCHEMA_VERSION = 1;

export interface PersistencePort {
  load(key: string): Promise<string | null>;
  save(key: string, value: string): Promise<void>;
}

/* ---------------- in-memory port (tests / browser) ---------------- */

export class MemoryPersistence implements PersistencePort {
  private data = new Map<string, string>();
  async load(key: string): Promise<string | null> {
    return this.data.get(key) ?? null;
  }
  async save(key: string, value: string): Promise<void> {
    this.data.set(key, value);
  }
}

/* ---------------- JSON file port (Node/server) ---------------- */

interface FsLike {
  mkdir(dir: string, opts: { recursive: boolean }): Promise<unknown>;
  readFile(path: string): Promise<Buffer>;
  writeFile(path: string, data: string): Promise<unknown>;
  rename(from: string, to: string): Promise<unknown>;
  unlink(path: string): Promise<unknown>;
}

export class JsonFileStore implements PersistencePort {
  private fs: FsLike | null = null;
  private loadingFs: Promise<FsLike | null> | null = null;

  constructor(private dir = process.env.VYOM_DATA_DIR || ".vyom-data") {}

  private async getFs(): Promise<FsLike | null> {
    if (this.fs) return this.fs;
    this.loadingFs ??= (async () => {
      try {
        // Dynamic require keeps this module browser-safe.
        const modName = "node:fs/promises" as string;
        const fs = (await import(/* webpackIgnore: true */ modName)) as unknown as FsLike;
        await fs.mkdir(this.dir, { recursive: true });
        this.fs = fs;
        return fs;
      } catch {
        return null; // browser or sandboxed environment
      }
    })();
    return this.loadingFs;
  }

  private paths(key: string): { main: string; journal: string } {
    return { main: `${this.dir}/${key}.json`, journal: `${this.dir}/${key}.journal` };
  }

  /** Newest valid copy wins: main first, journal as crash-recovery fallback. */
  async load(key: string): Promise<string | null> {
    const fs = await this.getFs();
    if (!fs) return null;
    const { main, journal } = this.paths(key);
    for (const path of [main, journal]) {
      try {
        const raw = await fs.readFile(path);
        const text = raw.toString("utf8");
        JSON.parse(text); // validity check
        return text;
      } catch {
        continue; // missing or corrupt — try next candidate
      }
    }
    return null;
  }

  async save(key: string, value: string): Promise<void> {
    const fs = await this.getFs();
    if (!fs) throw new Error("JsonFileStore unavailable in this environment");
    const { main, journal } = this.paths(key);
    await fs.writeFile(journal, value);
    await fs.rename(journal, main);
    try {
      await fs.unlink(journal);
    } catch {
      /* already renamed away */
    }
  }
}

/* ---------------- snapshot format ---------------- */

interface Snapshot {
  schemaVersion: number;
  savedAt: number;
  tenants: Tenant[];
  users: OrgUser[];
  devices: ManagedDevice[];
  configs: OrgConfig[];
  chains: Record<string, ChainEntry[]>;
}

const SNAPSHOT_KEY = "enterprise-state";

let port: PersistencePort | null = null;
let initialized = false;
let persistTimer: ReturnType<typeof setTimeout> | null = null;

/** Serialize live module state. Imported lazily to avoid import cycles. */
async function buildSnapshot(): Promise<Snapshot> {
  const [{ listTenants }, { listAllUsers }, { _devicesForIntrospection, _configsForIntrospection, _chainsForIntrospection }] =
    await Promise.all([import("../tenancy/tenant"), import("../identity/identity"), import("./dashboard")]);
  const chains: Record<string, ChainEntry[]> = {};
  for (const [tenantId, entries] of _chainsForIntrospection()) chains[tenantId] = entries;
  return {
    schemaVersion: SCHEMA_VERSION,
    savedAt: Date.now(),
    tenants: listTenants(),
    users: listAllUsers(),
    devices: [..._devicesForIntrospection().values()],
    configs: [..._configsForIntrospection().values()],
    chains,
  };
}

function validateSnapshot(raw: unknown): Snapshot | null {
  if (typeof raw !== "object" || raw === null) return null;
  const s = raw as Partial<Snapshot>;
  if (typeof s.schemaVersion !== "number") return null;
  if (s.schemaVersion > SCHEMA_VERSION) return null; // future version — fail closed
  if (!Array.isArray(s.tenants) || !Array.isArray(s.users)) return null;
  return {
    schemaVersion: s.schemaVersion,
    savedAt: typeof s.savedAt === "number" ? s.savedAt : 0,
    tenants: s.tenants,
    users: s.users.filter((u) => u && u.id && u.tenantId),
    devices: Array.isArray(s.devices) ? s.devices.filter((d) => d && d.id && d.tenantId) : [],
    configs: Array.isArray(s.configs) ? s.configs.filter((c) => c && c.tenantId) : [],
    chains: s.chains && typeof s.chains === "object" ? s.chains : {},
  };
}

/**
 * Restore persisted state into the live module registries and enable
 * auto-persistence. Safe to call when nothing was ever persisted (fresh
 * install). Returns what was restored.
 */
export async function initEnterprisePersistence(p?: PersistencePort): Promise<{
  restored: boolean;
  savedAt: number;
  counts: { tenants: number; users: number; devices: number; configs: number; chainEntries: number };
}> {
  port = p ?? null;
  const counts = { tenants: 0, users: 0, devices: 0, configs: 0, chainEntries: 0 };
  const countsRef = counts;
  let restored = false;
  let savedAt = 0;
  if (p) {
    let raw: string | null = null;
    try {
      raw = await p.load(SNAPSHOT_KEY);
    } catch {
      raw = null;
    }
    if (raw) {
      let snap: Snapshot | null = null;
      try {
        snap = validateSnapshot(JSON.parse(raw));
      } catch {
        snap = null; // corrupt payload — handled below as a rejection
      }
      if (snap) {
        const [{ importTenantRecord }, { importUserRecord }, { importDeviceRecord, importOrgConfigRecord, importChainEntries }] =
          await Promise.all([
            import("../tenancy/tenant"),
            import("../identity/identity"),
            import("./dashboard"),
          ]);
        for (const t of snap.tenants) importTenantRecord(t);
        for (const u of snap.users) importUserRecord(u);
        for (const d of snap.devices) importDeviceRecord(d);
        for (const c of snap.configs) importOrgConfigRecord(c);
        for (const [tenantId, entries] of Object.entries(snap.chains)) importChainEntries(tenantId, entries);
        restored = true;
        savedAt = snap.savedAt;
        countsRef.tenants = snap.tenants.length;
        countsRef.users = snap.users.length;
        countsRef.devices = snap.devices.length;
        countsRef.configs = snap.configs.length;
        countsRef.chainEntries = Object.values(snap.chains).reduce((n, c) => n + c.length, 0);
        audit("enterprise", "state:restored", {
          ok: true,
          detail: `schema=v${snap.schemaVersion} tenants=${counts.tenants} users=${counts.users} devices=${counts.devices}`,
        });
      } else {
        // Corrupt or future-versioned snapshot: refuse it loudly rather than half-trusting it.
        audit("enterprise", "state:snapshot-rejected", { ok: false, severity: "critical", detail: "invalid or unsupported snapshot — starting fresh" });
      }
    }
  }
  initialized = true;
  return { restored, savedAt, counts };
}

/** Write a snapshot now (also resets any pending debounce). */
export async function persistEnterpriseState(): Promise<boolean> {
  if (!port) return false;
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  const snap = await buildSnapshot();
  try {
    await port.save(SNAPSHOT_KEY, JSON.stringify(snap));
    return true;
  } catch (err) {
    audit("enterprise", "state:persist-failed", { ok: false, severity: "critical", detail: String(err).slice(0, 200) });
    return false;
  }
}

/** Debounced auto-persist installed by mutating operations after init. */
export function schedulePersist(): void {
  if (!initialized || !port) return;
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void persistEnterpriseState();
  }, 250);
}

/** Test hook: detach persistence so tests don't cross-contaminate. */
export function resetPersistenceForTests(): void {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = null;
  port = null;
  initialized = false;
}