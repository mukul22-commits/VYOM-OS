/* Recommendations — deterministic, rule-based suggestions derived from the
   analysis (the "AI → Recommendation" step of the pipeline). No model runs
   here; the rules are explicit and explainable. */

import { audit } from "../security/audit-log";
import { analyzeRepository } from "./analyzer";
import { getRepository } from "./repository";
import type { Recommendation } from "./types";

let seq = 0;

export function generateRecommendations(repoId: string): Recommendation[] {
  const repo = getRepository(repoId);
  if (!repo) throw new Error(`unknown repository '${repoId}'`);
  const analysis = analyzeRepository(repoId);
  const recommendations: Recommendation[] = [];

  for (const d of analysis.diagnostics.filter((x) => x.code === "missing-import")) {
    recommendations.push({
      id: `rec-${++seq}`,
      kind: "diagnostic",
      title: `Fix unresolved import in ${d.path.split("/").pop()}`,
      detail: `${d.path}:${d.line} — ${d.message}`,
      priority: "high",
    });
  }

  const untested = analysis.modules.filter(
    (m) => !repo.files.some((f) => /test|spec/i.test(f.path) && f.path.toLowerCase().includes(m.toLowerCase()))
  );
  if (untested.length > 0) {
    recommendations.push({
      id: `rec-${++seq}`,
      kind: "test",
      title: `Add tests for ${untested.length} module(s)`,
      detail: `No test/spec file mentions: ${untested.slice(0, 6).join(", ")}`,
      priority: "medium",
    });
  }

  const complex = Object.entries(analysis.complexity).filter(([, c]) => c > 10);
  if (complex.length > 0) {
    recommendations.push({
      id: `rec-${++seq}`,
      kind: "refactor",
      title: `Refactor high-complexity file(s)`,
      detail: complex.map(([p, c]) => `${p} (complexity ${c.toFixed(1)})`).join(", "),
      priority: "medium",
    });
  }

  const readme = repo.files.some((f) => /readme/i.test(f.path));
  if (!readme) {
    recommendations.push({
      id: `rec-${++seq}`,
      kind: "docs",
      title: "Add a README",
      detail: "No README file found in the workspace.",
      priority: "low",
    });
  }

  const secrets = repo.files.filter((f) => /(api[_-]?key|secret|token|password)\s*[:=]/i.test(f.content));
  if (secrets.length > 0) {
    recommendations.push({
      id: `rec-${++seq}`,
      kind: "security",
      title: "Possible secrets committed",
      detail: `Files with key/secret-like assignments: ${secrets.map((f) => f.path).join(", ")}`,
      priority: "high",
    });
  }

  audit("developer", "recommendations", { ok: true, detail: `${repoId} → ${recommendations.length}` });
  return recommendations;
}