/* Developer pipeline — the orchestrated flow:
   Repository → Analyzer → Context Builder → Recommendation (rule-based AI step)
   → Developer Approval → Controlled Tool → Verification.
   Proposes changes from recommendations; nothing mutates files without
   approval. Audited end to end. */

import { audit } from "../security/audit-log";
import { getRepository } from "./repository";
import { analyzeRepository } from "./analyzer";
import { buildDeveloperContext, contextToPrompt } from "./context-builder";
import { generateRecommendations } from "./recommendations";
import { requestChange, approveChange, listChanges } from "./approval";
import { applyAndVerify } from "./verification";
import type { DeveloperChange } from "./types";

export interface PipelineRun {
  repositoryId: string;
  contextPrompt: string;
  recommendations: ReturnType<typeof generateRecommendations>;
  proposed: DeveloperChange[];
  blocked: string[];
}

/** Run the pipeline up to the approval gate (never mutates anything). */
export function runDeveloperPipeline(repoId: string, instruction: string, proposedBy: string): PipelineRun {
  const repo = getRepository(repoId);
  if (!repo) throw new Error(`unknown repository '${repoId}'`);
  const analysis = analyzeRepository(repoId);
  const context = buildDeveloperContext(repoId);
  const contextPrompt = contextToPrompt(context);
  const recommendations = generateRecommendations(repoId);
  const proposed: DeveloperChange[] = [];
  const blocked: string[] = [];

  const lowered = instruction.toLowerCase();
  for (const rec of recommendations) {
    if (/readme/.test(lowered) && rec.kind === "docs" && rec.title.includes("README")) {
      const change = requestChange(
        {
          repoId,
          kind: "create-file",
          path: "README.md",
          description: rec.title,
          content: `# ${repo.name}\n\n${rec.detail}\n`,
        },
        proposedBy
      );
      proposed.push(change);
    } else if (/fix|diagnostic/.test(lowered) && rec.kind === "diagnostic") {
      const change = requestChange(
        {
          repoId,
          kind: "edit-file",
          path: rec.detail.split(" — ")[0].split(":")[0],
          description: rec.title,
          content: undefined,
        },
        proposedBy
      );
      proposed.push(change);
    } else if (/test/.test(lowered) && rec.kind === "test") {
      const change = requestChange(
        {
          repoId,
          kind: "create-file",
          path: "tests/generated.spec.ts",
          description: rec.title,
          content: `// generated test scaffold for: ${rec.detail}\n`,
        },
        proposedBy
      );
      proposed.push(change);
    }
  }
  if (proposed.length === 0) {
    blocked.push(`no actionable recommendation matched instruction '${instruction}' (analysis: ${analysis.diagnostics.length} diagnostics)`);
  }
  audit("developer", "pipeline:run", { ok: true, detail: `${repoId} proposed=${proposed.length}` });
  return { repositoryId: repoId, contextPrompt, recommendations, proposed, blocked };
}

/** Approve and execute one proposed change (the gate + tool + verify steps). */
export async function executeApprovedChange(changeId: string, approvedBy: string): Promise<{ approved: boolean; applied: boolean; verification: unknown }> {
  const change = listChanges().find((c) => c.id === changeId);
  if (!change) return { approved: false, applied: false, verification: null };
  const approved = approveChange(changeId, approvedBy) !== null;
  if (!approved) return { approved: false, applied: false, verification: null };
  const { applied, verification } = await applyAndVerify(changeId, approvedBy);
  return { approved, applied, verification };
}