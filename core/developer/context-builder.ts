/* Context builder — compresses repository state into a context payload for
   the AI step, optionally focused on one path. Only already-analyzed data is
   included; no secrets or operators' personal data are ever pulled in. */

import { getRepository } from "./repository";
import { analyzeRepository } from "./analyzer";
import { languageOf } from "./indexer";
import type { DeveloperContext } from "./types";

export function buildDeveloperContext(repoId: string, focusPath?: string, limitFiles = 24): DeveloperContext {
  const repo = getRepository(repoId);
  if (!repo) throw new Error(`unknown repository '${repoId}'`);
  const analysis = analyzeRepository(repoId);
  const files = analysis.complexity
    ? Object.entries(analysis.complexity)
        .sort((a, b) => a[0].localeCompare(b[0]))
        .slice(0, limitFiles)
        .map(([path]) => {
          const f = repo.files.find((x) => x.path === path)!;
          return { path, lines: f.content.split("\n").length, language: languageOf(path) };
        })
    : [];

  const focusDiagnostics = focusPath ? analysis.diagnostics.filter((d) => d.path === focusPath) : analysis.diagnostics;
  const summary = [
    `${repo.name}: ${analysis.fileCount} files, ${analysis.totalLines} lines, ${analysis.diagnostics.length} diagnostics, ${analysis.todoCount} TODO(s)`,
    `modules: ${analysis.modules.slice(0, 12).join(", ") || "none"}`,
    focusPath ? `focus: ${focusPath}` : "",
    focusDiagnostics.length > 0 ? `focus diagnostics: ${focusDiagnostics.slice(0, 10).map((d) => `${d.code}@${d.path}:${d.line}`).join(", ")}` : "",
  ].filter(Boolean).join("\n");

  return {
    repositoryId: repoId,
    focusPath,
    files,
    diagnostics: focusDiagnostics.slice(0, 20),
    exports: analysis.exports.slice(0, 40),
    modules: analysis.modules.slice(0, 20),
    imports: analysis.imports.slice(0, 40),
    summary,
  };
}

export function contextToPrompt(context: DeveloperContext): string {
  return [
    "DEVELOPER CONTEXT (read-only, redacted)",
    context.summary,
    "",
    "FILES",
    ...context.files.map((f) => `- ${f.path} (${f.lines} lines, ${f.language})`),
    "",
    "DIAGNOSTICS",
    ...(context.diagnostics.length > 0 ? context.diagnostics.map((d) => `${d.severity} ${d.code} ${d.path}:${d.line} ${d.message}`) : ["(none)"]),
    "",
    "EXPORTS",
    ...(context.exports.length > 0 ? context.exports.join(", ") : "(none)"),
  ].join("\n");
}