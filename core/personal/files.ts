/* File search — name-based search over the sandboxed file store. The
   server-side route (/api/agents/files) enforces path confinement; this layer
   only ever lists and filters names. */

import { audit } from "../security/audit-log";

export interface SandboxFile {
  name: string;
  isDir: boolean;
}

export interface FileSearchResult {
  path: string;
  name: string;
  isDir: boolean;
}

async function listRoot(): Promise<SandboxFile[]> {
  const res = await fetch("/api/agents/files");
  if (!res.ok) throw new Error(`file service unavailable (${res.status})`);
  const data = (await res.json()) as { files?: SandboxFile[] };
  return data.files ?? [];
}

/** Case-insensitive name/prefix search over the sandbox root listing. */
export async function searchFiles(term: string): Promise<FileSearchResult[]> {
  const q = term.toLowerCase().trim();
  if (!q) return [];
  const files = await listRoot();
  const matches = files
    .filter((f) => f.name.toLowerCase().includes(q))
    .map((f) => ({ path: f.name, name: f.name, isDir: f.isDir }));
  audit("personal", "file-search", { ok: true, detail: `${q} → ${matches.length}` });
  return matches;
}

/** Full sandbox listing for the Files tab (no content is read here). */
export async function listSandboxFiles(): Promise<SandboxFile[]> {
  const files = await listRoot();
  audit("personal", "file-list", { ok: true, detail: `${files.length} entries` });
  return files;
}