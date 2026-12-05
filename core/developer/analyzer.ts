/* Project analyzer — deterministic static analysis over the indexed files:
   diagnostics (TODOs, missing imports, syntax-hint heuristics), module/export
   discovery, import graph, language stats, and a simple complexity estimate. */

import { audit } from "../security/audit-log";
import { getRepository } from "./repository";
import { languageOf } from "./indexer";
import type { Diagnostic, RepoAnalysis } from "./types";

const IMPORT_RE = /^\s*(?:import\s+(?:[\w{}*,\s]+?\s+from\s+)?["']([^"']+)["']|from\s+["']([^"']+)["']|require\(["']([^"']+)["']\))/;
const EXPORT_RE = /^\s*export\s+(?:async\s+)?(?:function|const|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/;

export function analyzeRepository(repoId: string): RepoAnalysis {
  const repo = getRepository(repoId);
  if (!repo) throw new Error(`unknown repository '${repoId}'`);
  const diagnostics: Diagnostic[] = [];
  const languages: Record<string, number> = {};
  const modules = new Set<string>();
  const exports: string[] = [];
  const imports: { from: string; to: string }[] = [];
  const complexity: Record<string, number> = {};
  let todoCount = 0;

  for (const file of repo.files) {
    const lang = languageOf(file.path);
    languages[lang] = (languages[lang] ?? 0) + 1;
    const lines = file.content.split("\n");
    const basename = file.path.split("/").pop() ?? file.path;

    lines.forEach((line, i) => {
      const num = i + 1;
      if (/TODO|FIXME|HACK|XXX/.test(line)) {
        todoCount += 1;
        diagnostics.push({ path: file.path, line: num, severity: "info", code: "todo", message: `TODO marker: ${line.trim().slice(0, 80)}` });
      }
      const importMatch = IMPORT_RE.exec(line);
      if (importMatch) {
        const raw = importMatch[1] ?? importMatch[2] ?? importMatch[3];
        const target = raw.replace(/^@\//, "").replace(/^\.{1,2}\//, "");
        imports.push({ from: file.path, to: target });
        if (raw.startsWith(".")) {
          const resolved = repo.files.some(
            (f) => f.path === target || f.path.endsWith(`/${target}`) || f.path.endsWith(`${target}.ts`) || f.path.endsWith(`${target}.tsx`)
          );
          if (!resolved) {
            diagnostics.push({ path: file.path, line: num, severity: "warning", code: "missing-import", message: `unresolved import '${raw}'` });
          }
        }
      }
      const exportMatch = EXPORT_RE.exec(line);
      if (exportMatch) {
        const name = exportMatch[1];
        exports.push(name);
        modules.add(basename.replace(/\.(tsx?|jsx?)$/, ""));
      }
    });

    const depth = Math.max(1, (file.content.match(/\{/g) ?? []).length - (file.content.match(/\}/g) ?? []).length + 1);
    complexity[file.path] = depth * (lines.length / 60 + 1);
  }

  const analysis: RepoAnalysis = {
    repositoryId: repoId,
    fileCount: repo.files.length,
    totalLines: repo.files.reduce((s, f) => s + f.content.split("\n").length, 0),
    languages,
    diagnostics,
    modules: [...modules].sort(),
    exports,
    imports,
    todoCount,
    complexity,
  };
  audit("developer", "repo:analyzed", { ok: true, detail: `${repoId} ${diagnostics.length} diagnostics` });
  return analysis;
}