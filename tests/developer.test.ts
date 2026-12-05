/* Phase 13 — Developer OS. Covers repository indexing, code search,
   analysis/diagnostics, recommendations, the approval gate (mutations need
   approval), controlled tools (no arbitrary commands), tool failures, and
   the pipeline end-to-end. All operations are in-memory and audited. */

import { describe, expect, it, beforeAll } from "vitest";
import { vault } from "../core/security/vault";
import { addRepository, listRepositories, getRepository, repositoryStats, replaceFiles, removeRepository } from "../core/developer/repository";
import { indexRepository, indexedFiles, languageOf, fileContent } from "../core/developer/indexer";
import { searchRepository } from "../core/developer/search";
import { analyzeRepository } from "../core/developer/analyzer";
import { buildDeveloperContext, contextToPrompt } from "../core/developer/context-builder";
import { generateRecommendations } from "../core/developer/recommendations";
import { requestChange, approveChange, rejectChange, listChanges } from "../core/developer/approval";
import { runTool, toolNeedsApproval, isReadOnlyTool } from "../core/developer/tools";
import { runDeveloperPipeline, executeApprovedChange } from "../core/developer/pipeline";

const SAMPLE_FILES = [
  { path: "src/app.ts", content: 'import { helper } from "./util";\nexport function app() {\n  return helper();\n}\n' },
  { path: "src/util.ts", content: 'export function helper() {\n  // TODO: cache this\n  return 42;\n}\n' },
  { path: "README.md", content: "# sample\n" },
];

beforeAll(async () => {
  await vault.wipe();
  await vault.create("developer test secret 77");
});

describe("repository workspace", () => {
  it("adds, lists, and removes repositories with operator attribution", () => {
    const repo = addRepository({ name: "core", kind: "workspace", files: SAMPLE_FILES }, "operator-1");
    expect(repo.id).toMatch(/^repo-/);
    expect(repo.addedBy).toBe("operator-1");
    expect(listRepositories().length).toBeGreaterThan(0);
    const stats = repositoryStats(repo.id);
    expect(stats.files).toBe(3);
    expect(stats.lines).toBeGreaterThan(5);
    expect(removeRepository(repo.id)).toBe(true);
    expect(getRepository(repo.id)).toBeUndefined();
  });
});

describe("indexing and search", () => {
  it("indexes files and detects languages", () => {
    const repo = addRepository({ name: "idx", kind: "project", files: SAMPLE_FILES }, "operator-1");
    const result = indexRepository(repo.id);
    expect(result.files).toBe(3);
    expect(result.terms).toBeGreaterThan(10);
    expect(languageOf("src/app.ts")).toBe("typescript");
    expect(languageOf("README.md")).toBe("markdown");
    const files = indexedFiles(repo.id);
    expect(files).toHaveLength(3);
    expect(fileContent(repo.id, "src/util.ts")).toContain("helper");
  });

  it("searches by term with line numbers and scores", () => {
    const repo = addRepository({ name: "searchable", kind: "project", files: SAMPLE_FILES }, "operator-1");
    indexRepository(repo.id);
    const results = searchRepository({ repoId: repo.id, term: "helper" });
    expect(results.length).toBeGreaterThan(0);
    const appHits = results.filter((r) => r.path === "src/app.ts");
    expect(appHits.length).toBeGreaterThan(0);
    expect(appHits[0].line).toBe(1);
    expect(appHits[0].snippet).toContain("import");
  });

  it("returns no matches for absent terms", () => {
    const repo = addRepository({ name: "empty", kind: "project", files: SAMPLE_FILES }, "operator-1");
    indexRepository(repo.id);
    expect(searchRepository({ repoId: repo.id, term: "zzzznothing" })).toHaveLength(0);
  });
});

describe("analysis and recommendations", () => {
  it("analyzes modules, exports, imports, TODOs, and diagnostics", () => {
    const repo = addRepository({ name: "ana", kind: "project", files: SAMPLE_FILES }, "operator-1");
    const analysis = analyzeRepository(repo.id);
    expect(analysis.fileCount).toBe(3);
    expect(analysis.modules).toContain("app");
    expect(analysis.exports).toContain("app");
    expect(analysis.imports.some((i) => i.to === "util")).toBe(true);
    expect(analysis.todoCount).toBe(1);
    expect(analysis.diagnostics.some((d) => d.code === "todo")).toBe(true);
    expect(analysis.languages.typescript).toBe(2);
  });

  it("flags unresolved imports as missing-import diagnostics", () => {
    const files = [
      { path: "src/a.ts", content: 'import { x } from "./ghost";\nexport const a = x;\n' },
      { path: "src/b.ts", content: "export const b = 2;\n" },
    ];
    const repo = addRepository({ name: "broken", kind: "project", files }, "operator-1");
    const analysis = analyzeRepository(repo.id);
    expect(analysis.diagnostics.some((d) => d.code === "missing-import" && d.severity === "warning")).toBe(true);
  });

  it("generates rule-based recommendations including tests and security", () => {
    const files = [
      { path: "src/mod.ts", content: "export function m() { return 1; }\n" },
      { path: "src/keys.ts", content: "const api_key = 'abc';\n" },
    ];
    const repo = addRepository({ name: "rec", kind: "project", files }, "operator-1");
    const recs = generateRecommendations(repo.id);
    expect(recs.some((r) => r.kind === "test")).toBe(true);
    expect(recs.some((r) => r.kind === "security" && r.title.includes("secrets"))).toBe(true);
    expect(recs.some((r) => r.kind === "docs")).toBe(true);
  });

  it("builds a deterministic context prompt", () => {
    const repo = addRepository({ name: "ctx", kind: "project", files: SAMPLE_FILES }, "operator-1");
    const context = buildDeveloperContext(repo.id, "src/util.ts");
    expect(context.focusPath).toBe("src/util.ts");
    expect(context.summary).toContain("1 TODO");
    const prompt = contextToPrompt(context);
    expect(prompt).toContain("DEVELOPER CONTEXT");
    expect(prompt).toContain("src/util.ts");
  });
});

describe("approval gate and controlled tools", () => {
  it("classifies tools into read-only and mutating", () => {
    expect(isReadOnlyTool("search")).toBe(true);
    expect(isReadOnlyTool("run-tests")).toBe(true);
    expect(toolNeedsApproval("edit-file")).toBe(true);
    expect(toolNeedsApproval("create-file")).toBe(true);
    expect(toolNeedsApproval("apply-diff")).toBe(true);
    expect(toolNeedsApproval("read-file")).toBe(false);
  });

  it("runs read-only tools without approval", () => {
    const repo = addRepository({ name: "ro", kind: "project", files: SAMPLE_FILES }, "operator-1");
    indexRepository(repo.id);
    const list = runTool("list-files", { repoId: repo.id }, "operator-1");
    expect(list.ok).toBe(true);
    expect(list.output).toContain("src/app.ts");
    const search = runTool("search", { repoId: repo.id, term: "helper" }, "operator-1");
    expect(search.output).toContain("src/util.ts:1");
    const tests = runTool("run-tests", { repoId: repo.id }, "operator-1");
    expect(tests.output).toContain("[LAB RUNNER]");
  });

  it("denies mutating tools without an approved change", () => {
    const result = runTool("edit-file", { changeId: "change-missing" }, "operator-1");
    expect(result.ok).toBe(false);
    expect(result.approved).toBe(false);
    expect(result.output).toContain("DENIED");
  });

  it("refuses unknown tools entirely", () => {
    const result = runTool("rm -rf /" as never, {}, "operator-1");
    expect(result.ok).toBe(false);
    expect(result.output).toContain("unknown tool");
  });
});

describe("pipeline end-to-end", () => {
  it("proposes a README change for a repo without one and applies after approval", async () => {
    const files = [{ path: "src/x.ts", content: "export const x = 1;\n" }];
    const repo = addRepository({ name: "pipeline-repo", kind: "project", files }, "operator-1");
    indexRepository(repo.id);

    const run = runDeveloperPipeline(repo.id, "add a readme", "operator-1");
    expect(run.proposed.length).toBeGreaterThan(0);
    expect(run.proposed[0].kind).toBe("create-file");
    expect(run.proposed[0].path).toBe("README.md");
    expect(run.proposed[0].status).toBe("pending");

    // without approval, applying is blocked
    const denied = runTool("create-file", { changeId: run.proposed[0].id }, "operator-1");
    expect(denied.ok).toBe(false);

    const executed = await executeApprovedChange(run.proposed[0].id, "operator-1");
    expect(executed.approved).toBe(true);
    expect(executed.applied).toBe(true);
    expect(getRepository(repo.id)?.files.some((f) => f.path === "README.md")).toBe(true);
    const change = listChanges().find((c) => c.id === run.proposed[0].id);
    expect(change?.status).toBe("applied");
    expect(change?.verification?.ok).toBe(true);
  });

  it("records rejections and does not apply them", () => {
    const repo = addRepository({ name: "reject-repo", kind: "project", files: SAMPLE_FILES }, "operator-1");
    indexRepository(repo.id);
    const change = requestChange({ repoId: repo.id, kind: "delete-file", path: "src/app.ts", description: "remove app" }, "operator-1");
    expect(rejectChange(change.id, "operator-1")?.status).toBe("rejected");
    expect(getRepository(repo.id)?.files.some((f) => f.path === "src/app.ts")).toBe(true);
  });

  it("blocks pipelines with no actionable recommendation", () => {
    const repo = addRepository({ name: "noop-repo", kind: "project", files: SAMPLE_FILES }, "operator-1");
    const run = runDeveloperPipeline(repo.id, "do something exotic", "operator-1");
    expect(run.proposed).toHaveLength(0);
    expect(run.blocked.length).toBeGreaterThan(0);
  });

  it("verifies applied changes by re-running diagnostics", async () => {
    const repo = addRepository({ name: "verify-repo", kind: "project", files: SAMPLE_FILES }, "operator-1");
    indexRepository(repo.id);
    const change = requestChange(
      { repoId: repo.id, kind: "create-file", path: "src/clean.ts", description: "add clean file", content: "export const ok = true;\n" },
      "operator-1"
    );
    const executed = await executeApprovedChange(change.id, "operator-1");
    expect(executed.applied).toBe(true);
    const updated = listChanges().find((c) => c.id === change.id);
    expect(updated?.verification?.diagnosticsAfter).toBeGreaterThanOrEqual(0);
    expect(getRepository(repo.id)?.files.some((f) => f.path === "src/clean.ts")).toBe(true);
    expect(replaceFiles(repo.id, [], "operator-1")).toBe(true);
    expect(repositoryStats(repo.id).files).toBe(0);
  });
});