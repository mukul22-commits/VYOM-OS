/* Memory & Knowledge Fabric — facade. Conversations, documents, notes,
   projects and research flow through the memory pipeline into the encrypted
   store, then through the retrieval pipeline into AI context. Users can view,
   approve, edit, delete, disable, and export memory; the master switch and
   retention policies are honored everywhere. */

import { audit } from "@/core/security/audit-log";
import { memoryStore } from "./store";
import * as pipeline from "./pipeline";
import { retrieve as _retrieve, contextPack } from "@/core/retrieval";
import { registerKnowledgeSource, listKnowledgeSources, setSourceEnabled } from "@/core/knowledge";
import type { MemoryEntry, MemorySettings, RetrievalResult } from "./types";
import { DEFAULT_MEMORY_SETTINGS } from "./types";

export const memoryOS = {
  store: memoryStore,

  // ---- ingestion -----------------------------------------------------------
  ingest: pipeline.ingest,
  ingestDocument: pipeline.ingestDocument,

  // ---- inspection / management ---------------------------------------------
  list: (): Promise<MemoryEntry[]> => memoryStore.list(),
  get: (id: string): Promise<MemoryEntry | null> => memoryStore.get(id),
  approve: (id: string, approved = true): Promise<MemoryEntry | null> => memoryStore.setApproved(id, approved),
  edit: (
    id: string,
    patch: Partial<Pick<MemoryEntry, "content" | "summary" | "tags" | "metadata">>
  ): Promise<MemoryEntry | null> => memoryStore.update(id, patch),
  delete: (id: string): Promise<boolean> => memoryStore.delete(id),
  export: (): Promise<string> => memoryStore.export(),
  applyRetention: (now?: number): Promise<number> => memoryStore.applyRetention(now),

  // ---- settings ------------------------------------------------------------
  settings: {
    get: (): Promise<MemorySettings> => memoryStore.getSettings(),
    save: (settings: MemorySettings): Promise<void> => memoryStore.saveSettings(settings),
    defaults: DEFAULT_MEMORY_SETTINGS,
    async setEnabled(enabled: boolean): Promise<void> {
      const settings = await memoryStore.getSettings();
      await memoryStore.saveSettings({ ...settings, enabled });
      audit("memory", "master-switch", { ok: true, detail: String(enabled) });
    },
  },

  // ---- retrieval -----------------------------------------------------------
  retrieve: (query: string, opts: { permitted: boolean; kind?: MemoryEntry["kind"]; tag?: string }): Promise<RetrievalResult> =>
    _retrieve(query, opts),
  contextPack,

  // ---- knowledge sources ---------------------------------------------------
  sources: {
    register: registerKnowledgeSource,
    list: listKnowledgeSources,
    setEnabled: setSourceEnabled,
  },
};

export type { MemoryEntry, MemorySettings, RetrievalResult } from "./types";