/* Code search — term search over the indexed repository, plus case-sensitive
   literal search and per-path filtering. Deterministic, scored, audited. */

import { audit } from "../security/audit-log";
import { termIndex, tokenize, languageOf, fileContent } from "./indexer";

export interface SearchResult {
  path: string;
  line: number;
  snippet: string;
  score: number;
  language: string;
}

export interface SearchQuery {
  repoId: string;
  term: string;
  pathFilter?: string;
  caseSensitive?: boolean;
  maxResults?: number;
}

export function searchRepository(query: SearchQuery): SearchResult[] {
  const term = query.caseSensitive ? query.term : query.term.toLowerCase();
  if (term.length === 0) return [];
  const max = query.maxResults ?? 25;
  const isLiteral = term.includes(" ") || /[A-Z]/.test(query.term);
  const results: SearchResult[] = [];

  const paths = query.pathFilter
    ? [...(termIndex.get(term)?.keys() ?? [])].filter((p) => p.includes(query.pathFilter!))
    : termIndex.get(term)?.keys() ?? [];

  for (const path of paths) {
    const content = fileContent(query.repoId, path);
    if (content === null) continue;
    const haystack = query.caseSensitive ? content : content.toLowerCase();
    if (!haystack.includes(term)) continue;
    const lines = content.split("\n");
    const occurrences: { line: number; snippet: string }[] = [];
    lines.forEach((line, i) => {
      const l = query.caseSensitive ? line : line.toLowerCase();
      if (l.includes(term)) {
        occurrences.push({ line: i + 1, snippet: line.trim().slice(0, 140) });
      }
    });
    const count = termIndex.get(term)?.get(path) ?? 0;
    for (const occ of occurrences.slice(0, 3)) {
      results.push({ path, line: occ.line, snippet: occ.snippet, score: count + (isLiteral ? 2 : 0), language: languageOf(path) });
    }
  }
  results.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  audit("developer", "code-search", { ok: true, detail: `${term} → ${results.length}` });
  return results.slice(0, max);
}