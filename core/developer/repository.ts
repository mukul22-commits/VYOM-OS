/* Repository workspace — repositories are explicit, operator-added workspaces
   of files. There is no implicit filesystem access: the developer OS only
   sees what was added. Everything is audited. */

import { audit } from "../security/audit-log";
import type { Repository, RepositoryFile } from "./types";

const repositories = new Map<string, Repository>();

let seq = 0;

export function addRepository(input: { name: string; kind: Repository["kind"]; description?: string; files?: RepositoryFile[] }, addedBy: string): Repository {
  const repo: Repository = {
    id: `repo-${Date.now().toString(36)}-${++seq}`,
    name: input.name,
    kind: input.kind,
    description: input.description,
    files: input.files ?? [],
    indexedAt: null,
    addedBy,
  };
  repositories.set(repo.id, repo);
  audit("developer", "repo:add", { ok: true, detail: `${repo.id} ${repo.files.length} files` });
  return repo;
}

export function listRepositories(): Repository[] {
  return [...repositories.values()];
}

export function getRepository(id: string): Repository | undefined {
  return repositories.get(id);
}

export function repositoryStats(id: string): { files: number; lines: number; addedBy: string; indexed: boolean } {
  const repo = repositories.get(id);
  if (!repo) return { files: 0, lines: 0, addedBy: "", indexed: false };
  const lines = repo.files.reduce((sum, f) => sum + f.content.split("\n").length, 0);
  return { files: repo.files.length, lines, addedBy: repo.addedBy, indexed: repo.indexedAt !== null };
}

/** Replace the file set of a repository (re-adds files; re-index on demand). */
export function replaceFiles(id: string, files: RepositoryFile[], by: string): boolean {
  const repo = repositories.get(id);
  if (!repo) return false;
  repositories.set(id, { ...repo, files, indexedAt: null });
  audit("developer", "repo:files-replaced", { ok: true, detail: `${id} ${files.length} files by ${by}` });
  return true;
}

export function removeRepository(id: string): boolean {
  const existed = repositories.delete(id);
  if (existed) audit("developer", "repo:remove", { ok: true, detail: id });
  return existed;
}