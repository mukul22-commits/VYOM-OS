/* Retrieval pipeline — query → recall → rank → context pack. Honors the
   master memory switch, approval state, and source provenance. Retrieval is
   permission-gated: callers must pass `permitted: true` (the OS grants the
   "memory" scope only through the permission engine). Every query is
   audited; the returned pack preserves source/reference + confidence. */

import { audit } from "../security/audit-log";
import { memoryStore } from "../memory/store";
import { provenanceOf } from "../knowledge";
import { rankEntries, scoreToConfidence, filterByMetadata } from "./ranking";
import type { MemoryEntry } from "../memory/types";
import type { RetrievalResult } from "../memory/types";

export interface RetrieveOptions {
  /** Permission gate — only true when the caller holds the "memory" scope. */
  permitted: boolean;
  kind?: MemoryEntry["kind"];
  tag?: string;
  maxResults?: number;
  minConfidence?: number;
}

export async function retrieve(query: string, opts: RetrieveOptions): Promise<RetrievalResult> {
  const settings = await memoryStore.getSettings();

  if (!opts.permitted) {
    audit("memory", "retrieve:denied", { ok: false, detail: "permission gate" });
    return { permitted: false, reason: "memory scope not granted", query, results: [] };
  }
  if (!settings.enabled) {
    audit("memory", "retrieve:denied", { ok: false, detail: "memory disabled" });
    return { permitted: false, reason: "memory is disabled", query, results: [] };
  }

  const all = await memoryStore.list();
  const candidates = filterByMetadata(all, {
    kind: opts.kind,
    tag: opts.tag,
    approvedOnly: true, // pending memory is never retrieved
  });

  const ranked = rankEntries(query, candidates);
  const maxResults = opts.maxResults ?? 5;
  const minConfidence = opts.minConfidence ?? 0.1;

  const results = ranked
    .slice(0, maxResults)
    .map((hit) => {
      const confidence = scoreToConfidence(hit.score);
      return {
        entry: hit.entry,
        score: hit.score,
        confidence,
        matchedTerms: hit.matchedTerms,
      };
    })
    .filter((r) => r.confidence >= minConfidence);

  audit("memory", "retrieve", { ok: true, detail: `${query.slice(0, 60)} → ${results.length}` });
  return { permitted: true, query, results };
}

/** Build the AI context pack from a retrieval result (source + confidence). */
export function contextPack(result: RetrievalResult, maxChars = 4000): {
  blocks: { label: string; text: string; source: string; confidence: number }[];
  truncated: boolean;
} {
  const blocks: { label: string; text: string; source: string; confidence: number }[] = [];
  let used = 0;
  for (const r of result.results) {
    const provenance = provenanceOf(r.entry.id);
    const text = r.entry.summary ?? r.entry.content;
    const label = r.entry.kind;
    const source = provenance ?? `${r.entry.source.kind}:${r.entry.source.ref}`;
    const block = `[${label} · ${source} · confidence ${Math.round(r.confidence * 100)}%]\n${text}`;
    if (used + block.length > maxChars) break;
    blocks.push({ label, text, source, confidence: r.confidence });
    used += block.length;
  }
  return { blocks, truncated: used < result.results.reduce((n, r) => n + r.entry.content.length, 0) };
}