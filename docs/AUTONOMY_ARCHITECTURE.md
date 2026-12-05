# VYOM Autonomous Intelligence — Governed Runtime

Phase 18 adds goal-directed autonomy with a hard governance layer. The
design principle: **planning is free, execution is governed**.

## Architecture

```
goals.ts      → goal + task DAG planning (no effects)
tools.ts      → the ONLY path to real effects (policy gates)
runtime.ts    → bounded tick loop driving goals through tools.ts
learning.ts   → honest local statistics over execution history
```

## Goal graphs (`core/autonomy/goals.ts`)

- A goal decomposes into a DAG of tasks: explicit `dependsOn`, risk
  classification (`read-only` / `low` / `medium` / `high`), and a
  verification criterion per task.
- Dependencies must belong to the same goal; cycles are detectable
  (DFS) and surfaced in the UI.
- Readiness is computed, never assumed: a task runs only when all of its
  dependencies are verified-done.

## Governed tool executor (`core/autonomy/tools.ts`)

Every execution passes one gate, in order:

1. Runtime enabled? Per-tool overrides respected?
2. Risk resolution — stricter of tool default vs task request wins.
3. Approval check — high-risk tools, `alwaysConfirm` tools, and any risk
   outside `autoRunRisks` require a single-use approval token bound to
   that exact tool id.
4. **Dry-run is the factory default**: executions are simulated and
   outputs are marked `{ simulated: true }` until an operator explicitly
   arms live mode.
5. Real execution records success AND failure honestly in history.

There is no code path that applies a real effect without passing this
gate — panels, agents, and the runtime all go through `execute()`.

## Bounded runtime (`core/autonomy/runtime.ts`)

- Ticks execute at most `maxTasksPerTick` tasks across active goals.
- Readiness is re-polled after each completion so dependency chains can
  advance within a tick.
- On failure: the task is marked failed with its error, the tick pauses,
  and the goal becomes `failed`. No blind retries.
- Tasks needing approval are skipped (not dropped) — a human approves via
  token and the next tick retries.
- Manual-verification tasks always require human sign-off to complete.

## Learning loop (`core/autonomy/learning.ts`)

No hidden training. The loop derives inspectable statistics from the
operator's own execution history:

- **Tool reliability**: success rates; flags tools under 60% after ≥3 runs.
- **Risk distribution**: warns when >30% of real work was high-risk.
- **Planning suggestions**: failures under weak verification criteria.
- **Verification gaps**: counts tasks "completed" only in dry-run.

Everything stays local by default; nothing leaves the device unless sync
is explicitly configured for the `memory` scope.

## Threat model notes

- Approval tokens are single-use and tool-bound; forged or replayed
  tokens fail closed.
- Disabling the runtime or a tool refuses instantly, including mid-plan.
- All refusals, approvals, executions, and ticks are audited through the
  standard audit log.
