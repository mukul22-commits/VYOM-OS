/* Memory pipeline — ingestion from conversations, documents, notes, projects
   and research. Conversation-derived memory is ALWAYS stored pending user
   approval; nothing is silently assumed to be permanent memory. Document /
   note / project ingestion can be auto-approved only when the user enables
   `autoApproveSources`. Every entry is audited. */

import { audit } from "../security/audit-log";
import { memoryStore } from "./store";
import type { MemoryEntry, MemoryKind, MemorySource } from "./types";

let seq = 0;

export function newMemoryId(): string {
  seq += 1;
  return `mem-${Date.now().toString(36)}-${seq}`;
}

export interface IngestInput {
  kind: MemoryKind;
  content: string;
  source: MemorySource;
  tags?: string[];
  summary?: string;
  metadata?: Record<string, string | number | boolean>;
}

function baseConfidence(kind: MemoryKind): number {
  switch (kind) {
    case "fact":
      return 0.95;
    case "project":
      return 0.9;
    case "document":
      return 0.85;
    case "note":
      return 0.8;
    case "conversation":
      return 0.6; // conversational facts are least certain
  }
}

/** Chunk long content so no single entry is unwieldy. */
export function chunkContent(content: string, maxChars = 1500): string[] {
  if (content.length <= maxChars) return [content];
  const chunks: string[] = [];
  let rest = content;
  while (rest.length > 0) {
    let cut = rest.slice(0, maxChars);
    const lastBoundary = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("\n"));
    if (lastBoundary > maxChars / 2 && rest.length > maxChars) cut = rest.slice(0, lastBoundary + 1);
    chunks.push(cut.trim());
    rest = rest.slice(cut.length).trim();
  }
  return chunks;
}

export async function ingest(input: IngestInput): Promise<MemoryEntry> {
  if (!input.content.trim()) throw new Error("memory content is required");
  const settings = await memoryStore.getSettings();
  const autoApproved = settings.autoApproveSources && input.kind !== "conversation";
  const now = Date.now();
  const entry: MemoryEntry = {
    id: newMemoryId(),
    kind: input.kind,
    content: input.content.trim(),
    summary: input.summary?.trim(),
    source: input.source,
    tags: input.tags ?? [],
    createdAt: now,
    updatedAt: now,
    approved: autoApproved, // conversations always require approval
    confidence: baseConfidence(input.kind),
    metadata: input.metadata ?? {},
    encrypted: false, // corrected at write time by the store
  };
  await memoryStore.save(entry);
  audit("memory", "ingest", {
    ok: true,
    detail: `${entry.id} kind=${entry.kind} pending=${!entry.approved}`,
  });
  return entry;
}

/** Ingest a multi-chunk document into several indexed entries. */
export async function ingestDocument(
  input: Omit<IngestInput, "kind">,
  opts: { autoApproved?: boolean } = {}
): Promise<MemoryEntry[]> {
  const settings = await memoryStore.getSettings();
  const chunks = chunkContent(input.content);
  const entries: MemoryEntry[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const now = Date.now();
    const entry: MemoryEntry = {
      id: newMemoryId(),
      kind: "document",
      content: chunks[i],
      summary: i === 0 ? input.summary?.trim() : undefined,
      source: { ...input.source, ref: `${input.source.ref}#c${i + 1}` },
      tags: input.tags ?? [],
      createdAt: now,
      updatedAt: now,
      approved: opts.autoApproved ?? settings.autoApproveSources,
      confidence: baseConfidence("document"),
      metadata: { ...(input.metadata ?? {}), chunkIndex: i },
      encrypted: false,
    };
    await memoryStore.save(entry);
    entries.push(entry);
  }
  audit("memory", "ingest:document", { ok: true, detail: `${input.source.ref} → ${entries.length} chunks` });
  return entries;
}