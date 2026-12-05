/* Retrieval ranking — local semantic-style ranking over the memory corpus.
   Tokenize → TF-IDF scoring with metadata boosts (tags, recency, kind
   priority) → normalized confidence. No external embeddings are required;
   this runs entirely on-device. */

import type { MemoryEntry } from "../memory/types";

const STOP = new Set([
  "the", "a", "an", "and", "or", "but", "of", "to", "in", "for", "on", "with",
  "is", "are", "was", "were", "be", "been", "it", "this", "that", "as", "at",
  "by", "from", "have", "has", "had", "do", "does", "did", "i", "you", "we",
  "they", "he", "she", "about", "into", "over", "after", "before", "can",
]);

export function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).filter((w) => !STOP.has(w));
}

export interface RankedHit {
  entry: MemoryEntry;
  score: number;
  matchedTerms: string[];
}

/** idf = log((N+1)/(df+1)) + 1 — classic smoothing, corpus-local. */
function idfMap(entries: MemoryEntry[], docTerms: string[][]): Map<string, number> {
  const df = new Map<string, number>();
  for (const terms of docTerms) {
    for (const term of new Set(terms)) df.set(term, (df.get(term) ?? 0) + 1);
  }
  const n = entries.length;
  const idf = new Map<string, number>();
  for (const [term, count] of df) idf.set(term, Math.log((n + 1) / (count + 1)) + 1);
  return idf;
}

const KIND_PRIORITY: Record<string, number> = {
  fact: 1.15,
  project: 1.1,
  note: 1.0,
  document: 1.0,
  conversation: 0.9,
};

export function rankEntries(query: string, entries: MemoryEntry[], now = Date.now()): RankedHit[] {
  const queryTerms = tokenize(query);
  if (queryTerms.length === 0) return [];
  const docTerms = entries.map((e) => tokenize(`${e.content} ${e.tags.join(" ")} ${e.summary ?? ""}`));
  const idf = idfMap(entries, docTerms);

  const scored: RankedHit[] = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const terms = docTerms[i];
    const termCounts = new Map<string, number>();
    for (const t of terms) termCounts.set(t, (termCounts.get(t) ?? 0) + 1);
    const maxTf = Math.max(1, ...termCounts.values());

    let score = 0;
    const matched: string[] = [];
    for (const qt of queryTerms) {
      const tf = (termCounts.get(qt) ?? 0) / maxTf;
      const w = idf.get(qt) ?? 0;
      if (tf > 0) {
        score += tf * w;
        matched.push(qt);
      }
    }
    if (score === 0) continue;

    // metadata boosts
    score *= KIND_PRIORITY[entry.kind] ?? 1;
    const ageDays = (now - entry.createdAt) / 86_400_000;
    score *= 1 + Math.max(0, 1 - ageDays / 90) * 0.25; // recency: up to +25%
    if (entry.metadata.important) score *= 1.15;

    scored.push({ entry, score, matchedTerms: matched });
  }

  return scored.sort((a, b) => b.score - a.score);
}

/** Map a raw score onto a 0..1 confidence value. */
export function scoreToConfidence(score: number): number {
  const c = score / (score + 2.5); // logistic-ish normalization
  return Math.max(0, Math.min(1, c));
}

/** Metadata-only match (exact tag / source / kind filters). */
export function filterByMetadata(
  entries: MemoryEntry[],
  filter: { kind?: MemoryEntry["kind"]; tag?: string; sourceRef?: string; approvedOnly?: boolean }
): MemoryEntry[] {
  return entries.filter((e) => {
    if (filter.kind && e.kind !== filter.kind) return false;
    if (filter.tag && !e.tags.includes(filter.tag)) return false;
    if (filter.sourceRef && !e.source.ref.includes(filter.sourceRef)) return false;
    if (filter.approvedOnly && !e.approved) return false;
    return true;
  });
}