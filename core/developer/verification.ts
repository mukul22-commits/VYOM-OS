/* Verification — after an approved change is applied, verification re-runs
   the analyzer and compares diagnostics before/after. A change that
   introduces new error-level diagnostics is marked failed. */

import { audit } from "../security/audit-log";
import { analyzeRepository } from "./analyzer";
import { getChange } from "./approval";
import type { VerificationResult } from "./types";

export function verifyChange(changeId: string, diagnosticsBefore: number): VerificationResult {
  const change = getChange(changeId);
  if (!change) return { ok: false, diagnosticsBefore, diagnosticsAfter: 0, message: "unknown change" };
  const analysis = analyzeRepository(change.repoId);
  const errors = analysis.diagnostics.filter((d) => d.severity === "error").length;
  const ok = errors === 0 && analysis.diagnostics.length <= diagnosticsBefore;
  audit("developer", "change:verified", { ok, detail: `${changeId} errors=${errors}` });
  return {
    ok,
    diagnosticsBefore,
    diagnosticsAfter: analysis.diagnostics.length,
    message: ok ? `verification passed: ${analysis.diagnostics.length} diagnostics (${errors} errors)` : `verification failed: ${analysis.diagnostics.length} diagnostics (${errors} errors)`,
  };
}

/** Full pipeline step for a change: apply (approved) then verify. */
export async function applyAndVerify(changeId: string, actor: string): Promise<{ applied: boolean; verification: VerificationResult }> {
  const { runTool } = await import("./tools");
  const result = runTool("apply-diff", { changeId }, actor);
  const verification = verifyChange(changeId, 0);
  return { applied: result.ok, verification };
}