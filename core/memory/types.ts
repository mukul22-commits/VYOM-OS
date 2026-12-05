/* Memory fabric — domain model. Memory is a permission-controlled knowledge
   layer. Nothing becomes permanent memory silently: conversation-derived
   entries are stored as *pending* until the user approves them. Every entry
   carries provenance (source/reference), confidence, and retention-relevant
   metadata. */

export type MemoryKind = "conversation" | "document" | "note" | "project" | "fact";

export type MemorySourceKind = "conversation" | "document" | "note" | "project" | "research" | "user";

export interface MemorySource {
  kind: MemorySourceKind;
  /** Stable reference (e.g. conversation id, document path, note id). */
  ref: string;
  title?: string;
  url?: string;
}

export interface MemoryEntry {
  id: string;
  kind: MemoryKind;
  content: string;
  summary?: string;
  source: MemorySource;
  tags: string[];
  createdAt: number;
  updatedAt: number;
  /** false = pending user approval (conversation-derived memory). */
  approved: boolean;
  /** 0..1 retrieval confidence assigned at write time. */
  confidence: number;
  metadata: Record<string, string | number | boolean>;
  /** True when content is stored encrypted (vault unlocked at write time). */
  encrypted: boolean;
}

export interface MemorySettings {
  /** Master switch — when off, retrieval returns nothing. */
  enabled: boolean;
  /** Retention: entries older than this are pruned; null = keep forever. */
  retentionDays: number | null;
  /** Hard cap on stored entries (oldest pruned beyond it). */
  maxEntries: number;
  /** Automatically approve document/note/project ingestion (not conversation). */
  autoApproveSources: boolean;
}

export interface RetrievedMemory {
  entry: MemoryEntry;
  score: number;
  confidence: number;
  matchedTerms: string[];
}

export interface RetrievalResult {
  permitted: boolean;
  reason?: string;
  query: string;
  results: RetrievedMemory[];
}

export const DEFAULT_MEMORY_SETTINGS: MemorySettings = {
  enabled: true,
  retentionDays: null,
  maxEntries: 2000,
  autoApproveSources: false,
};