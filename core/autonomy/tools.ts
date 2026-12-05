/* Phase 18 — governed tool executor. The ONLY path from planned tasks to
   real effects. Every execution is policy-checked (risk gates, confirmation
   requirements, dry-run mode), audited, and recorded for the learning loop.
   High-risk actions REQUIRE explicit human approval tokens. */

import { audit } from "../security/audit-log";
import type { TaskRisk } from "./goals";

export type ToolKind = "query" | "analyze" | "mutate" | "external";

export interface ToolSpec {
  id: string;
  kind: ToolKind;
  description: string;
  /** Default risk if the task doesn't specify one. */
  risk: TaskRisk;
  /** Even at low risk, always require approval (e.g. sending messages). */
  alwaysConfirm?: boolean;
}

export interface ToolPolicy {
  /** Global kill switch — when false NOTHING executes. */
  enabled: boolean;
  /** When true, executions run validation only and return simulated output. */
  dryRun: boolean;
  /** Risk levels that may auto-run without human approval. */
  autoRunRisks: TaskRisk[];
  /** Per-tool overrides. */
  toolOverrides: Map<string, { enabled: boolean }>;
}

export const defaultToolPolicy: ToolPolicy = {
  enabled: true,
  dryRun: true, // VYOM ships safe: simulation until explicitly armed
  autoRunRisks: ["read-only", "low"],
  toolOverrides: new Map(),
};

export type ApprovalToken = string;

export interface ExecutionRecord {
  id: string;
  taskId: string | null;
  toolId: string;
  args: Record<string, unknown>;
  risk: TaskRisk;
  approved: boolean;
  dryRun: boolean;
  ok: boolean;
  output?: unknown;
  error?: string;
  ts: number;
}

const registry = new Map<string, ToolSpec>();
const handlers = new Map<string, (args: Record<string, unknown>) => Promise<unknown> | unknown>();
const history: ExecutionRecord[] = [];

/* Resource bounds (P8 / §23): the execution history is USER-facing activity
   history, capped with oldest-first eviction. It is NOT the security audit
   trail — that lives in core/security/audit-log and is never truncated here. */
export const MAX_EXECUTION_HISTORY = 500;

let seq = 0;

export function registerTool(spec: ToolSpec, handler: (args: Record<string, unknown>) => Promise<unknown> | unknown): void {
  registry.set(spec.id, spec);
  handlers.set(spec.id, handler);
  audit("autonomy", "tool:register", { ok: true, detail: `${spec.id} (${spec.kind}, ${spec.risk})` });
}

export function listTools(): ToolSpec[] {
  return [...registry.values()];
}

export function getTool(id: string): ToolSpec | undefined {
  return registry.get(id);
}

export function executionHistory(limit = 50, offset = 0): ExecutionRecord[] {
  // Newest-first view; offset pages backwards from the newest record.
  const end = Math.max(0, history.length - Math.max(0, offset));
  const start = Math.max(0, end - Math.max(1, limit));
  return history.slice(start, end).reverse();
}

/**
 * Purge the user-facing execution history (e.g. after operator review).
 * The action itself is written to the SECURITY audit log so the purge is
 * always visible in the tamper-evident trail.
 */
export function clearExecutionHistory(by: string): number {
  const n = history.length;
  history.length = 0;
  audit("autonomy", "history:cleared", { ok: true, detail: `${n} records by ${by}` });
  return n;
}

export class ExecutionRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExecutionRefusedError";
  }
}

/**
 * The single execution gate. Order of checks:
 *   1. runtime enabled + tool exists + tool not disabled
 *   2. risk resolution (task risk vs tool default → stricter wins)
 *   3. approval requirement (autoRun list / alwaysConfirm / high risk)
 *   4. dry-run short-circuit (validate only)
 *   5. real execution
 */
export async function execute(
  toolId: string,
  args: Record<string, unknown>,
  opts: { taskId?: string | null; requestedRisk?: TaskRisk; approval?: ApprovalToken; policy?: ToolPolicy } = {}
): Promise<ExecutionRecord> {
  const policy = opts.policy ?? defaultToolPolicy;
  const spec = registry.get(toolId);

  const refuse = (why: string): never => {
    audit("autonomy", "tool:refused", { ok: false, detail: `${toolId}: ${why}` });
    throw new ExecutionRefusedError(`${toolId}: ${why}`);
  };

  if (!policy.enabled) {
    refuse("runtime is disabled");
  }
  if (!spec || !handlers.has(toolId)) {
    refuse("unknown tool");
  }
  if (policy.toolOverrides.get(toolId)?.enabled === false) {
    refuse("tool disabled by policy");
  }
  // narrowed after the guards above
  const tool = spec as ToolSpec;

  // stricter of the two risks wins
  const order: TaskRisk[] = ["read-only", "low", "medium", "high"];
  const risk = order.indexOf(opts.requestedRisk ?? tool.risk) >= order.indexOf(tool.risk) ? (opts.requestedRisk ?? tool.risk) : tool.risk;

  const needsApproval =
    tool.alwaysConfirm ||
    risk === "high" ||
    !policy.autoRunRisks.includes(risk);

  if (needsApproval && !opts.approval) refuse(`approval required for risk '${risk}'`);
  if (needsApproval && opts.approval && !verifyApproval(opts.approval, toolId)) refuse("invalid approval token");

  let record: ExecutionRecord;
  if (policy.dryRun) {
    record = {
      id: `exec-${Date.now().toString(36)}-${++seq}`,
      taskId: opts.taskId ?? null,
      toolId,
      args,
      risk,
      approved: !!opts.approval,
      dryRun: true,
      ok: true,
      output: { simulated: true, note: "dry-run — no effect performed", wouldRun: `${toolId}(${JSON.stringify(args)})` },
      ts: Date.now(),
    };
  } else {
    try {
      const output = await handlers.get(toolId)!(args);
      record = {
        id: `exec-${Date.now().toString(36)}-${++seq}`,
        taskId: opts.taskId ?? null,
        toolId,
        args,
        risk,
        approved: !!opts.approval,
        dryRun: false,
        ok: true,
        output,
        ts: Date.now(),
      };
    } catch (e) {
      record = {
        id: `exec-${Date.now().toString(36)}-${++seq}`,
        taskId: opts.taskId ?? null,
        toolId,
        args,
        risk,
        approved: !!opts.approval,
        dryRun: false,
        ok: false,
        error: (e as Error).message,
        ts: Date.now(),
      };
    }
  }

  history.push(record);
  while (history.length > MAX_EXECUTION_HISTORY) history.shift(); // oldest-first eviction
  audit("autonomy", record.dryRun ? "tool:dry-run" : record.ok ? "tool:executed" : "tool:failed", {
    ok: record.ok,
    detail: `${toolId} risk=${risk}${record.taskId ? ` task=${record.taskId}` : ""}`,
  });
  return record;
}

/** Approval tokens are single-purpose and bound to a tool. */
const issuedApprovals = new Set<string>();

export function issueApproval(toolId: string): ApprovalToken {
  const token = `approve:${toolId}:${crypto.getRandomValues(new Uint32Array(1))[0].toString(36)}`;
  issuedApprovals.add(token);
  audit("autonomy", "approval:issued", { ok: true, detail: toolId });
  return token;
}

function verifyApproval(token: string, toolId: string): boolean {
  if (!issuedApprovals.has(token)) return false;
  issuedApprovals.delete(token); // single use
  return token.startsWith(`approve:${toolId}:`);
}
