# VYOM AgentOS — Security

Threat model and controls for the agent subsystem (`core/agents/**`,
`core/tools/**`, `core/security/**`). Companion to `docs/AGENT_OS.md`.

## Principles

- **Agents are extensions of the user, not of the OS.** Everything an agent
  does flows through the same permission, tool, and audit machinery used by
  gestures and voice. There is no separate, more-privileged path.
- **Least privilege by construction.** Each agent declares its own scope,
  tool allowlist, limits, and policy. `agent.file` cannot write; `agent.personal`
  cannot touch files at all.
- **AI output never grants capability.** Tool calls come from *plans*; the
  model (planner) only proposes. Proposals are validated against the agent's
  static allowlist and scope — a hallucinated or injected tool id or input is
  rejected before execution.

## Permission & scope model

| Control | Where | Detail |
| --- | --- | --- |
| Scope check | executor | `tool.requiresScope` must be in `agent.permissions` (`session`, `system`, `search`, `web`, `files`) |
| Tool allowlist | executor | `tool.id` must be in `agent.allowedTools` |
| Registry allowlist | registry | unknown tool ids rejected at plan time; `registerTool` prevents duplicates |
| Resource limits | policy layer | `maxSteps`, `maxToolCalls`, `maxTokens`, `maxWallMs` enforced per task |
| Step timeout | executor | per-step timeout; retried once; second timeout fails the task |

## Failure handling

- A tool returning `{ ok: false }` (or throwing) **fails the task**: the step
  is recorded with its error, the audit trail is preserved, and no further
  steps run. This prevents "error blind" agents from continuing with
  partial/failed state.
- Timeouts and cancellation settle the task as `failed`/`cancelled`
  respectively — both are audited with the full step record.

## Approval & TTL

- `manual`/`suggest-only` gate steps/plans behind `GRANT/DENY`. Approvals
  expire after `approvalTtlMs`; an expired approval is treated as a denial —
  a stale approval can never be used to run a tool later.
- Approval requests carry the plan's full detail (tool id + input) so the
  user can judge before granting.
- `setExecutionPolicy`/`setApprovalTtl` are runtime operator controls; they
  apply per agent and are merged at read time.

## Queue safety

- Per-agent FIFO with a hard depth cap (`MAX_QUEUE_DEPTH` 10). Overflow is
  rejected; tasks never queue unboundedly or leak.
- Cancellation of a queued task removes it before any tool runs.
- The drain loop is guarded (`draining` set) so one queue cannot drain twice
  concurrently.

## File sandbox (agent.file)

- **Read-only.** `file.list` / `file.read` only; no write/rename/delete tools
  exist.
- **Path confinement.** `resolveSandboxedPath` resolves the requested path
  inside the sandbox root (`VYOM_FILES_ROOT`); `realPathInsideRoot`
  re-verifies the *resolved real path* stays inside the root — symlinks that
  escape are rejected, defeating `..` tricks and link-based escapes.
- **Size cap.** Reads limited to `FILE_READ_LIMIT_BYTES` (256 KB); the
  sandbox itself is the operator's chosen directory, never the whole disk.
- **API defense.** `app/api/agents/files` re-checks confinement server-side
  (not just in the tool layer) and is session-authenticated + rate-limited.

## Audit & observability

- Every plan, approval (grant/deny/expiry), step (ok/failure), and task
  settle is recorded in the audit trail with the agent's `auditIdentity`.
- The HUD timeline exposes the trail; usage metrics track task counts and
  durations per agent.

## Configuration

| Env var | Default | Purpose |
| --- | --- | --- |
| `VYOM_FILES_ROOT` | `<cwd>/.data/files` | sandbox root for file tools |

## Known residual risks

- Approval is human-in-the-loop, not cryptographic: a user who grants an
  approval is responsible for the plan's content (the UI shows tool id +
  input at approval time).
- The planner is model-driven; a compromised model can only propose — it
  cannot escalate tools, scopes, or limits. Worst case is a goal-shaped
  sequence of already-allowed tools, fully audited.