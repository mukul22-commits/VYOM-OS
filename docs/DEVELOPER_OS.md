# VYOM Developer OS

Phase 13 adds a developer workspace (`core/developer/`, `modules/developer/`)
with a strict, audited pipeline:

```
Repository → Analyzer → Context Builder → AI (Recommendation)
  → Developer Approval → Controlled Tool → Verification
```

## Model

| Concept | Detail |
| --- | --- |
| Repository workspace | Explicit, operator-added repositories (`core/developer/repository.ts`). No implicit filesystem access — the developer OS only sees files the operator pasted in. |
| Indexer | Term index over repository files (`indexRepository`), language detection, line counts. Rebuilt whenever files change. |
| Code search | `searchRepository` — term search with line numbers, snippets, scores; literal/case-sensitive support. |
| Analyzer | `analyzeRepository` — deterministic static analysis: module/export discovery, import graph, unresolved-import warnings, TODO/FIXME markers, language stats, complexity estimate. |
| Context builder | `buildDeveloperContext` / `contextToPrompt` — a read-only, redacted prompt payload for the AI step, optionally focused on one path. |
| Recommendations | `generateRecommendations` — explicit rule-based suggestions (missing tests, unresolved imports, high complexity, missing README, possible secrets). No model runs; every rule is explainable. |
| Approval gate | Any mutation (`create-file`, `edit-file`, `delete-file`, `apply-diff`) requires an approved `DeveloperChange` (`core/developer/approval.ts`). Approvals and rejections are audited. |
| Controlled tools | `core/developer/tools.ts` — an explicit allowlist. Read-only tools (read-file, list-files, search, show-diagnostics, run-tests, run-build) run freely; mutating tools refuse without approval. **There is no free-form command escape hatch.** |
| Run/build adapters | Labeled fixture runners (`[LAB RUNNER] …`) — no real tests or builds execute in this client-only build. Honest by construction. |
| Verification | `verifyChange` re-runs the analyzer after an approved apply and compares diagnostics; error-level regressions mark the change failed. |
| Pipeline | `runDeveloperPipeline` orchestrates analysis → context → recommendation → proposed (pending) changes; `executeApprovedChange` runs approval → tool → verification. |

## Security

- Mutations are gated: an unapproved change returns `DENIED` and is audited
  (`tool:denied`).
- The tool layer rejects unknown tool names outright — no shell, no
  `exec`, no arbitrary commands.
- Operators' personal data and vault secrets never enter the repository
  context; the context payload is built only from indexed files and
  analysis results.
- All pipeline steps (propose, approve, reject, apply, verify) are audited
  with actor attribution.

## Panel

`modules/developer/developer-panel.tsx` (HUD `DEV`):
- create/index repositories from pasted files (`--- path.ext` blocks),
- code search, diagnostics, recommendations,
- run the pipeline with an instruction, approve/reject proposed changes,
  apply + verify,
- exercise the read-only tool allowlist and observe unapproved mutations
  being refused.

## Access

- HUD: `DEV` button → `stores/shell.ts` (`"developer"`).
- Tests: `tests/developer.test.ts` covers indexing, search, diagnostics,
  recommendations, permission restrictions, tool failures, and the
  end-to-end pipeline.