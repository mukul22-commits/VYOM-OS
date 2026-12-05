/* Knowledge fabric — source registry and provenance tracking. Every
   knowledge item remembers where it came from (conversation, document, note,
   project, research). Sources are registered here before the memory pipeline
   may ingest from them. */

import { audit } from "../security/audit-log";
import type { MemorySourceKind } from "../memory/types";

export interface KnowledgeSource {
  id: string;
  kind: MemorySourceKind;
  name: string;
  /** Stable external reference (path, conversation id, url). */
  ref: string;
  registeredAt: number;
  enabled: boolean;
}

const sources = new Map<string, KnowledgeSource>();

let seq = 0;

/** Register a knowledge source (explicit, audited). */
export function registerKnowledgeSource(input: {
  kind: MemorySourceKind;
  name: string;
  ref: string;
}): KnowledgeSource {
  const id = input.ref || `src-${Date.now().toString(36)}-${++seq}`;
  const source: KnowledgeSource = {
    id,
    kind: input.kind,
    name: input.name,
    ref: input.ref,
    registeredAt: Date.now(),
    enabled: true,
  };
  sources.set(id, source);
  audit("knowledge", "source:register", { ok: true, detail: `${input.kind}:${id}` });
  return source;
}

export function listKnowledgeSources(): KnowledgeSource[] {
  return [...sources.values()];
}

export function getKnowledgeSource(id: string): KnowledgeSource | undefined {
  return sources.get(id);
}

export function setSourceEnabled(id: string, enabled: boolean): void {
  const source = sources.get(id);
  if (!source) throw new Error(`unknown knowledge source '${id}'`);
  sources.set(id, { ...source, enabled });
  audit("knowledge", "source:enable", { ok: true, detail: `${id} ${enabled}` });
}

/** Provenance ledger: maps memory ids to the sources they came from. */
const provenance = new Map<string, string>();

export function recordProvenance(memoryId: string, sourceId: string): void {
  provenance.set(memoryId, sourceId);
}

export function provenanceOf(memoryId: string): string | undefined {
  return provenance.get(memoryId);
}

export function listProvenance(): { memoryId: string; sourceId: string }[] {
  return [...provenance.entries()].map(([memoryId, sourceId]) => ({ memoryId, sourceId }));
}