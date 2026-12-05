/* File indexer — builds a term index over repository files for fast code
   search, plus language detection and line counts. Indexing is deterministic
   and local; the index is rebuilt when files change. */

import { audit } from "../security/audit-log";
import { getRepository } from "./repository";
import type { RepositoryFile } from "./types";

export interface IndexedFile {
  path: string;
  lines: number;
  language: string;
}

export const termIndex = new Map<string, Map<string, number>>(); // term -> (path -> count)
let currentRepoId = "";

const LANG_BY_EXT: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  js: "javascript",
  jsx: "javascript",
  py: "python",
  rs: "rust",
  go: "go",
  java: "java",
  c: "c",
  cpp: "cpp",
  h: "c-header",
  css: "css",
  html: "html",
  md: "markdown",
  json: "json",
  yml: "yaml",
  yaml: "yaml",
  toml: "toml",
  sh: "shell",
  sql: "sql",
};

export function languageOf(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return LANG_BY_EXT[ext] ?? "text";
}

export function tokenize(content: string): string[] {
  return content
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length > 1);
}

export function indexRepository(repoId: string): { files: number; terms: number } {
  const repo = getRepository(repoId);
  if (!repo) throw new Error(`unknown repository '${repoId}'`);
  termIndex.clear();
  currentRepoId = repoId;
  for (const file of repo.files) {
    const counts = new Map<string, number>();
    for (const term of tokenize(file.content)) counts.set(term, (counts.get(term) ?? 0) + 1);
    for (const [term, count] of counts) {
      const paths = termIndex.get(term) ?? new Map<string, number>();
      paths.set(file.path, count);
      termIndex.set(term, paths);
    }
  }
  repo.indexedAt = Date.now();
  audit("developer", "repo:indexed", { ok: true, detail: `${repoId} ${repo.files.length} files` });
  return { files: repo.files.length, terms: termIndex.size };
}

export function indexedFiles(repoId: string): IndexedFile[] {
  const repo = getRepository(repoId);
  if (!repo) return [];
  return repo.files.map((f) => ({ path: f.path, lines: f.content.split("\n").length, language: languageOf(f.path) }));
}

export function fileContent(repoId: string, path: string): string | null {
  return getRepository(repoId)?.files.find((f) => f.path === path)?.content ?? null;
}

export function findFile(repoId: string, path: string): RepositoryFile | null {
  return getRepository(repoId)?.files.find((f) => f.path === path) ?? null;
}