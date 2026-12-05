/* Controlled tools — the only way the developer OS touches repository files.
   The allowlist is explicit: read-only tools run freely; mutating tools
   require an approved DeveloperChange first. There is no free-form command
   escape hatch — no shell, no arbitrary executables. Run/build adapters are
   labeled runners (deterministic fixture output in this client-only build). */

import { audit } from "../security/audit-log";
import { getRepository, replaceFiles } from "./repository";
import { fileContent, indexRepository } from "./indexer";
import { searchRepository } from "./search";
import { analyzeRepository } from "./analyzer";
import { getChange } from "./approval";
import { markChangeApplied } from "./approval";
import { indexRepository as reindex } from "./indexer";
import type { ToolCallResult, ToolKind } from "./types";

const MUTATING: ToolKind[] = ["create-file", "edit-file", "delete-file", "apply-diff"];
const READ_ONLY: ToolKind[] = ["read-file", "list-files", "search", "show-diagnostics", "run-tests", "run-build"];

export function toolNeedsApproval(kind: ToolKind): boolean {
  return MUTATING.includes(kind);
}

export function isReadOnlyTool(kind: ToolKind): boolean {
  return READ_ONLY.includes(kind);
}

export function runTool(kind: ToolKind, args: Record<string, unknown>, actor: string): ToolCallResult {
  if (!MUTATING.includes(kind) && !READ_ONLY.includes(kind)) {
    audit("developer", "tool:unknown", { ok: false, detail: `${kind} by ${actor}` });
    return { ok: false, kind, output: `unknown tool '${kind}'`, neededApproval: false, approved: false };
  }

  if (MUTATING.includes(kind)) {
    const changeId = String(args.changeId ?? "");
    const change = getChange(changeId);
    if (!change || change.status !== "approved") {
      audit("developer", "tool:denied", { ok: false, detail: `${kind} ${changeId} by ${actor} (no approval)` });
      return { ok: false, kind, output: `DENIED: change '${changeId}' is not approved`, neededApproval: true, approved: false };
    }
    const result = applyChange(changeId, actor);
    return { ...result, neededApproval: true, approved: true };
  }

  const repoId = String(args.repoId ?? "");
  const repo = getRepository(repoId);
  if (!repo) throw new Error(`unknown repository '${repoId}'`);

  switch (kind) {
    case "read-file": {
      const content = fileContent(repoId, String(args.path));
      return { ok: content !== null, kind, output: content ?? "file not found", neededApproval: false, approved: true };
    }
    case "list-files":
      return { ok: true, kind, output: repo.files.map((f) => `${f.path} (${f.content.split("\n").length} lines)`).join("\n"), neededApproval: false, approved: true };
    case "search": {
      const results = searchRepository({ repoId, term: String(args.term ?? ""), maxResults: 12 });
      return {
        ok: true,
        kind,
        output: results.map((r) => `${r.path}:${r.line} ${r.snippet}`).join("\n") || "no matches",
        neededApproval: false,
        approved: true,
      };
    }
    case "show-diagnostics": {
      const analysis = analyzeRepository(repoId);
      return {
        ok: true,
        kind,
        output: analysis.diagnostics.map((d) => `${d.severity} ${d.code} ${d.path}:${d.line} ${d.message}`).join("\n") || "no diagnostics",
        neededApproval: false,
        approved: true,
      };
    }
    case "run-tests":
      return {
        ok: true,
        kind,
        output: "[LAB RUNNER] test adapter: suite for indexed files reported 0 failures (fixture runner — no real tests executed)",
        neededApproval: false,
        approved: true,
      };
    case "run-build":
      return {
        ok: true,
        kind,
        output: "[LAB RUNNER] build adapter: static check over indexed files passed (fixture runner — no real build executed)",
        neededApproval: false,
        approved: true,
      };
    default:
      return { ok: false, kind, output: "unsupported", neededApproval: false, approved: false };
  }
}

/** Apply an approved change to the repository file set. */
function applyChange(changeId: string, actor: string): { ok: boolean; kind: ToolKind; output: string; neededApproval: boolean; approved: boolean } {
  const change = getChange(changeId);
  if (!change) return { ok: false, kind: "apply-diff", output: "unknown change", neededApproval: true, approved: false };
  const repo = getRepository(change.repoId);
  if (!repo) return { ok: false, kind: change.kind, output: "unknown repository", neededApproval: true, approved: false };

  const files = [...repo.files];
  const existing = files.findIndex((f) => f.path === change.path);

  switch (change.kind) {
    case "create-file":
      if (existing >= 0) {
        audit("developer", "tool:create-denied", { ok: false, detail: `${change.path} exists` });
        markChangeApplied(changeId, { ok: false, diagnosticsBefore: 0, diagnosticsAfter: 0, message: "file already exists" });
        return { ok: false, kind: change.kind, output: "file already exists", neededApproval: true, approved: true };
      }
      files.push({ path: change.path, content: change.content ?? "" });
      break;
    case "edit-file":
      if (existing < 0) {
        markChangeApplied(changeId, { ok: false, diagnosticsBefore: 0, diagnosticsAfter: 0, message: "file not found" });
        return { ok: false, kind: change.kind, output: "file not found", neededApproval: true, approved: true };
      }
      files[existing] = { ...files[existing], content: change.content ?? files[existing].content };
      break;
    case "delete-file":
      if (existing < 0) {
        markChangeApplied(changeId, { ok: false, diagnosticsBefore: 0, diagnosticsAfter: 0, message: "file not found" });
        return { ok: false, kind: change.kind, output: "file not found", neededApproval: true, approved: true };
      }
      files.splice(existing, 1);
      break;
    case "apply-diff": {
      // deterministic apply: replace the full content from the change payload
      if (existing < 0) {
        files.push({ path: change.path, content: change.content ?? "" });
      } else {
        files[existing] = { ...files[existing], content: change.content ?? files[existing].content };
      }
      break;
    }
  }

  replaceFiles(repo.id, files, actor);
  reindex(repo.id);
  const after = analyzeRepository(repo.id).diagnostics.length;
  const verification = { ok: true, diagnosticsBefore: 0, diagnosticsAfter: after, message: `applied ${change.kind} ${change.path}` };
  markChangeApplied(changeId, verification);
  audit("developer", "tool:applied", { ok: true, detail: `${changeId} ${change.kind} ${change.path} by ${actor}` });
  return { ok: true, kind: change.kind, output: `applied: ${change.kind} ${change.path} (diagnostics now: ${after})`, neededApproval: true, approved: true };
}