# VYOM AgentOS

The AgentOS turns the OS into a small fleet of least-privilege agents
(`core/agents/**`). Agents receive goals, produce *plans* (proposed tool
calls), execute them through the shared tool/permission layer, and leave a
full audit trail. Nothing an agent can do bypasses the OS security boundary.

## Design principles

- **No unrestricted agent.** Every agent has an explicit permission scope, an
  allowlist of tools, resource limits, and an execution policy. There is no
  `shell.run` beyond an allowlisted subset; no tool grants universal access.
- **Tools are shared, permissions are per-agent.** Agents cannot invent
  capabilities; they can only use tools the OS already vets.
- **Humans approve what matters.** `manual` and `suggest-only` policies gate
  step execution (or whole plans) behind approval requests with a TTL.
- **Everything is recorded.** Plans, approvals, tool results, failures and
  cancellations land in a per-session audit trail and the HUD timeline.

## Agents (initial roster)

| Agent | Policy | Permissions | Tools | Purpose |
| --- | --- | --- | --- | --- |
| `agent.personal` | autonomous | session, system | system.info, system.time, search, web.open | personal assistant (facts, time, quick tasks) |
| `agent.research` | suggest-only | session, search, web | search, web.open | deep searches; proposals require approval |
| `agent.file` | manual | session, files | file.list, file.read | read files inside the sandbox; read-only |
| `agent.developer` | manual | session, system | system.info, system.time | developer assistance; every step approved |
| `agent.system-assistant` | autonomous | session, system | system.info, system.time | environment/status assistant |

## Execution flow

```
goal ──► plan (planner: goal + agent policy + tool allowlist)
           ├─ step: { toolId, input }
           └─ approval gate (manual/suggest-only) ── TTL, grant/deny
                └─ tool executor
                     ├─ scope check: agent.permissions ⊇ tool.requiresScope
                     ├─ allowlist check: tool ∈ agent.allowedTools
                     ├─ limits: maxSteps, maxToolCalls, maxTokens, maxWallMs
                     └─ step timeout (retried once)
                          └─ record step → audit trail → next step
```

## Concurrency & queueing

- Tasks run per-agent and strictly serialized: an agent runs one task at a
  time; further goals queue FIFO (`core/agents/runtime/queue.ts`).
- Queue depth is bounded (`MAX_QUEUE_DEPTH` 10, counting the running task);
  overflow is rejected, never dropped silently.
- Queued tasks can be cancelled before they start; a cancelled task never
  runs a tool.
- `queueDepth(agentId)` / `totalDepth()` expose pressure to the UI.

## Policies & approvals

| Policy | Behavior |
| --- | --- |
| `autonomous` | steps execute without approval (still scoped + allowlisted + limited) |
| `suggest-only` | the whole plan is presented once; approval required before any step |
| `manual` | every step requires approval |

- Approvals carry a TTL (`approvalTtlMs`); pending approvals auto-expire and
  the task is denied with an audit record.
- `setExecutionPolicy(agentId, policy)` / `setApprovalTtl(agentId, ms)` apply
  runtime overrides per agent (merged at read time, `core/agents/registry.ts`).

## Failure & cancellation semantics

- A failed tool call **fails the task**: the step is recorded (`ok: false`)
  with its error and the task settles as `failed` — the audit trail stays
  intact for forensics.
- A step timeout is retried once; a second timeout fails the task.
- Cancellation (`cancelTask`) aborts the running step and settles as
  `cancelled`. `executor.replacePlanProvider` allows policy upgrades to swap
  the planner mid-lifecycle.

## Files sandbox (agent.file)

- All file access is **read-only** (`file.list`, `file.read`) and confined to
  the sandbox root (`VYOM_FILES_ROOT`, default `<cwd>/.data/files`).
- Paths are resolved inside the root and re-verified against the real path
  after symlink resolution; traversal (`..`) and escaping symlinks are
  rejected.
- Reads are capped at 256 KB (`FILE_READ_LIMIT_BYTES`); agents can never
  write, rename, or delete files.

## UI

`components/agents/agent-panel.tsx`: agent cards with policy selectors, goal
submission (with AI-plan toggle), live sessions with cancel, approval
requests (GRANT/DENY), and an activity timeline. The HUD exposes the
AGENTS panel and a live agent-activity chip.

## Configuration

| Env var | Default | Purpose |
| --- | --- | --- |
| `VYOM_FILES_ROOT` | `<cwd>/.data/files` | sandbox root for file tools |

## Known limits

- Planner currently infers `file.read` input from the goal; tool inputs are
  otherwise static — no autonomous `search` tool call yet.
- In-memory session store: history is lost on server restart (metrics and
  audit survive in the audit log).