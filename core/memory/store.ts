/* Memory store — encrypted persistence for the memory fabric. Entry content
   is encrypted with the vault cipher when the vault is unlocked (metadata and
   tags stay plaintext for indexing). Deletion and export are explicit user
   actions and are audited. */

import { IdbStore } from "../storage/idb";
import { vault } from "../security/vault";
import { audit } from "../security/audit-log";
import type { MemoryEntry, MemorySettings } from "./types";
import { DEFAULT_MEMORY_SETTINGS } from "./types";

const DB_NAME = "vyom-memory";
const DB_STORE = "data";
const SETTINGS_KEY = "settings";

const db = new IdbStore(DB_NAME, 1, [DB_STORE]);

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function unhex(hexStr: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(hexStr.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hexStr.slice(i * 2, i * 2 + 2), 16);
  return out;
}

interface StoredCipher {
  iv: string;
  ciphertext: string;
}

interface StoredEntry extends Omit<MemoryEntry, "cipher" | "content" | "summary"> {
  content?: string;
  summary?: string;
  cipher?: StoredCipher;
  aad?: string;
}

class MemoryStore {
  async getSettings(): Promise<MemorySettings> {
    const raw = await db.get<string>(DB_STORE, SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_MEMORY_SETTINGS };
    try {
      return { ...DEFAULT_MEMORY_SETTINGS, ...(JSON.parse(raw) as Partial<MemorySettings>) };
    } catch {
      return { ...DEFAULT_MEMORY_SETTINGS };
    }
  }

  async saveSettings(settings: MemorySettings): Promise<void> {
    await db.put(DB_STORE, SETTINGS_KEY, JSON.stringify(settings));
    audit("memory", "settings:save", { ok: true, detail: `enabled=${settings.enabled} retention=${settings.retentionDays}` });
  }

  private async writeEntry(entry: MemoryEntry): Promise<void> {
    const aad = entry.id;
    if (vault.isUnlocked) {
      const payload = JSON.stringify({ content: entry.content, summary: entry.summary });
      const blob = await vault.encrypt(payload, aad);
      const { content, summary, ...rest } = entry;
      void content;
      void summary;
      const stored: StoredEntry = {
        ...rest,
        encrypted: true,
        cipher: { iv: hex(blob.iv), ciphertext: hex(blob.ciphertext) },
        aad,
      };
      await db.put(DB_STORE, `mem:${entry.id}`, JSON.stringify(stored));
    } else {
      const stored: StoredEntry = { ...entry, encrypted: false, cipher: undefined, aad: undefined };
      await db.put(DB_STORE, `mem:${entry.id}`, JSON.stringify(stored));
    }
  }

  private async readEntry(id: string): Promise<MemoryEntry | null> {
    const raw = await db.get<string>(DB_STORE, `mem:${id}`);
    if (!raw) return null;
    const stored = JSON.parse(raw) as StoredEntry;
    if (stored.encrypted && stored.cipher) {
      const payload = await vault.decrypt(
        { iv: unhex(stored.cipher.iv), ciphertext: unhex(stored.cipher.ciphertext) },
        stored.aad
      );
      const { content, summary } = JSON.parse(payload) as { content: string; summary?: string };
      const { cipher, aad, ...rest } = stored;
      void cipher;
      void aad;
      return { ...rest, content, summary, encrypted: true };
    }
    const { cipher, aad, ...rest } = stored;
    void cipher;
    void aad;
    return { ...rest, content: rest.content ?? "", summary: rest.summary, encrypted: false };
  }

  async save(entry: MemoryEntry): Promise<void> {
    await this.writeEntry({ ...entry, updatedAt: Date.now() });
    audit("memory", "entry:save", {
      ok: true,
      detail: `${entry.id} kind=${entry.kind} approved=${entry.approved} encrypted=${entry.encrypted || vault.isUnlocked}`,
    });
  }

  async get(id: string): Promise<MemoryEntry | null> {
    return this.readEntry(id);
  }

  async list(): Promise<MemoryEntry[]> {
    const keys = (await db.keys(DB_STORE)).filter((k) => k.startsWith("mem:"));
    const out: MemoryEntry[] = [];
    for (const key of keys) {
      const entry = await this.readEntry(key.slice(4));
      if (entry) out.push(entry);
    }
    return out.sort((a, b) => b.createdAt - a.createdAt);
  }

  /** Raw wipe (explicit operator action — audited; bypasses decryption). */
  async clearAll(): Promise<void> {
    await db.clear(DB_STORE);
    audit("memory", "clear-all", { ok: true });
  }

  /** Explicit user deletion (audited; never part of an automated flow). */
  async delete(id: string): Promise<boolean> {
    const key = `mem:${id}`;
    const exists = await db.get<string>(DB_STORE, key);
    if (!exists) return false;
    await db.delete(DB_STORE, key);
    audit("memory", "entry:delete", { ok: true, detail: id });
    return true;
  }

  async setApproved(id: string, approved: boolean): Promise<MemoryEntry | null> {
    const entry = await this.readEntry(id);
    if (!entry) return null;
    const updated = { ...entry, approved, updatedAt: Date.now() };
    await this.writeEntry(updated);
    audit("memory", "entry:approval", { ok: true, detail: `${id} approved=${approved}` });
    return updated;
  }

  async update(id: string, patch: Partial<Pick<MemoryEntry, "content" | "summary" | "tags" | "metadata">>): Promise<MemoryEntry | null> {
    const entry = await this.readEntry(id);
    if (!entry) return null;
    const updated = { ...entry, ...patch, updatedAt: Date.now() };
    await this.writeEntry(updated);
    audit("memory", "entry:update", { ok: true, detail: id });
    return updated;
  }

  /** Export all entries (explicit user action, audited). */
  async export(): Promise<string> {
    const entries = await this.list();
    const settings = await this.getSettings();
    audit("memory", "export", { ok: true, detail: `${entries.length} entries` });
    return JSON.stringify(
      { exportedAt: new Date().toISOString(), settings, entries },
      null,
      2
    );
  }

  /** Retention policy: prune expired entries (audited; never silent). */
  async applyRetention(now = Date.now()): Promise<number> {
    const settings = await this.getSettings();
    const entries = await this.list();
    let pruned = 0;
    const cutoff = settings.retentionDays === null ? null : now - settings.retentionDays * 86_400_000;
    const ordered = [...entries].sort((a, b) => a.createdAt - b.createdAt);
    const keep: MemoryEntry[] = [];
    for (const entry of ordered) {
      const expired = cutoff !== null && entry.createdAt < cutoff;
      const overCap = keep.length >= settings.maxEntries;
      if (expired || overCap) {
        await db.delete(DB_STORE, `mem:${entry.id}`);
        pruned += 1;
      } else {
        keep.push(entry);
      }
    }
    if (pruned > 0) {
      audit("memory", "retention:prune", { ok: true, detail: `${pruned} entries` });
    }
    return pruned;
  }
}

export const memoryStore = new MemoryStore();