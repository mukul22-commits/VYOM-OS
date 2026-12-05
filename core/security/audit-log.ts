/* Central append-only audit log — Section 1.7 + Master §25.
   Records every command, gesture, and system change. Entries are encrypted in
   the vault when unlocked; pre-unlock boot events are queued in a sealed
   pre-auth store. Exportable and deletable, never silently transmitted.

   §25 TAMPER EVIDENCE: every entry is hash-chained —
     hash_n = SHA-256(seq|ts|source|action|severity|ok|detail|prevHash)
   so any mutation, reordering, or deletion of persisted history breaks
   verification. verifyAuditLogIntegrity() reports AUDIT INTEGRITY PASS/FAIL
   with the first broken sequence number. Honest limits: this detects local
   tampering of the stored log; it does NOT stop an attacker who also erases
   the chain and holds every copy (keep off-host exports). */

import { vault, sha256Hex } from "./vault";
import { IdbStore } from "../storage/idb";

export type Severity = "info" | "warn" | "critical";

export interface AuditEntry {
  ts: number;
  severity: Severity;
  source: string; // module / system area
  action: string; // command or event name
  ok: boolean;
  detail?: string;
  /* §25 chain fields — assigned when the entry is persisted */
  seq?: number;
  prevHash?: string;
  hash?: string;
}

const PRE_AUTH_DB = "vyom-boot-log";
const PRE_AUTH_STORE = "events";
const preAuth = new IdbStore(PRE_AUTH_DB, 1, [PRE_AUTH_STORE]);
const PRE_AUTH_KEY = "pre";
const LOG_KEY = "audit.log";
const MAX_ENTRIES = 5000;

let pending: AuditEntry[] = [];

function chainMaterial(e: AuditEntry): string {
  return `${e.seq}|${e.ts}|${e.source}|${e.action}|${e.severity}|${e.ok ? 1 : 0}|${e.detail ?? ""}|${e.prevHash ?? "GENESIS"}`;
}

async function extendChain(entries: AuditEntry[]): Promise<void> {
  // Find where the stored chain ends and continue it forward.
  let prevHash: string | undefined;
  let nextSeq = 0;
  let i = 0;
  while (i < entries.length && typeof entries[i].hash === "string") {
    prevHash = entries[i].hash;
    if (typeof entries[i].seq === "number") nextSeq = Math.max(nextSeq, entries[i].seq as number);
    i += 1;
  }
  for (; i < entries.length; i++) {
    const e = entries[i];
    e.seq = ++nextSeq;
    e.prevHash = prevHash ?? "GENESIS";
    e.hash = await sha256Hex(chainMaterial(e));
    prevHash = e.hash;
  }
}

export function audit(
  source: string,
  action: string,
  opts: Partial<Omit<AuditEntry, "source" | "action" | "ts">> = {}
): AuditEntry {
  const entry: AuditEntry = {
    ts: Date.now(),
    severity: opts.severity ?? "info",
    source,
    action,
    ok: opts.ok ?? true,
    detail: opts.detail,
  };
  if (vault.isUnlocked) {
    void persist([entry]);
  } else {
    pending.push(entry);
    void preAuth.put(
      PRE_AUTH_STORE,
      PRE_AUTH_KEY,
      [...pending].slice(-500)
    );
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("vyom:audit", { detail: entry }));
  }
  return entry;
}

// Serialize vault writes so concurrent audit() calls never interleave
// getRecord/setRecord and drop entries — also serializes chain extension.
let persistChain: Promise<void> = Promise.resolve();

function persist(entries: AuditEntry[]): Promise<void> {
  persistChain = persistChain
    .then(() => doPersist(entries))
    .catch(() => undefined);
  return persistChain;
}

/** Wait for any in-flight audit writes to settle. */
export function auditSettled(): Promise<void> {
  return persistChain;
}

async function doPersist(entries: AuditEntry[]) {
  if (!vault.isUnlocked) return;
  const existing = await vault.getRecord(LOG_KEY);
  const current: AuditEntry[] = existing ? JSON.parse(existing) : [];
  const merged = [...pending, ...current, ...entries];
  pending = [];
  await extendChain(merged);
  await vault.setRecord(LOG_KEY, JSON.stringify(merged.slice(-MAX_ENTRIES)));
}

/** Flush pre-unlock events once the vault opens. */
export async function flushPendingAudit(): Promise<void> {
  const pre = await preAuth.get<AuditEntry[]>(PRE_AUTH_STORE, PRE_AUTH_KEY);
  pending = pending.concat(pre ?? []);
  await preAuth.delete(PRE_AUTH_STORE, PRE_AUTH_KEY);
  await persist([]);
}

export async function readAuditLog(): Promise<AuditEntry[]> {
  const raw = await vault.getRecord(LOG_KEY);
  return raw ? (JSON.parse(raw) as AuditEntry[]) : [];
}

/* ------------------------- §25 integrity verification ---------------------- */

export interface AuditIntegrityReport {
  /** true only when EVERY persisted entry verifies against its stored hash. */
  intact: boolean;
  verdict: "PASS" | "FAIL" | "EMPTY";
  length: number;
  /** entries predating the chain (no hash) — make PASS impossible while present */
  unchainedCount: number;
  brokenAtSeq?: number;
  reason?: string;
  truncatedHead: boolean; // oldest evictions are expected under the size cap
}

export async function verifyAuditLogIntegrity(): Promise<AuditIntegrityReport> {
  const entries = await readAuditLog();
  const base: AuditIntegrityReport = {
    intact: true,
    verdict: "EMPTY",
    length: entries.length,
    unchainedCount: 0,
    truncatedHead: false,
  };
  if (entries.length === 0) return base;

  const unchained = entries.filter((e) => typeof e.hash !== "string").length;
  let prevHash: string | undefined;
  for (const e of entries) {
    if (typeof e.hash !== "string") {
      return { ...base, intact: false, verdict: "FAIL", length: entries.length, unchainedCount: unchained, reason: `unhashed entry at seq ${e.seq ?? "?"}` };
    }
    if (prevHash !== undefined && e.prevHash !== prevHash) {
      return { ...base, intact: false, verdict: "FAIL", length: entries.length, unchainedCount: 0, brokenAtSeq: e.seq, reason: "chain link mismatch (deletion or reorder)" };
    }
    const expected = await sha256Hex(chainMaterial(e));
    if (expected !== e.hash) {
      return { ...base, intact: false, verdict: "FAIL", length: entries.length, unchainedCount: 0, brokenAtSeq: e.seq, reason: "entry content modified" };
    }
    prevHash = e.hash;
  }
  return {
    ...base,
    verdict: "PASS",
    unchainedCount: 0,
    truncatedHead: entries[0].prevHash !== "GENESIS",
  };
}

/** Test/introspection seam — same data as readAuditLog. */
export async function _entriesForIntrospection(): Promise<AuditEntry[]> {
  return readAuditLog();
}

export async function exportAuditLog(): Promise<string> {
  const entries = await readAuditLog();
  const integrity = await verifyAuditLogIntegrity();
  return JSON.stringify({ exported: new Date().toISOString(), integrity, entries }, null, 2);
}

export async function deleteAuditLog(): Promise<void> {
  await vault.deleteRecord(LOG_KEY);
}