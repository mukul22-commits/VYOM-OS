/* The safety pipeline — the only way any cyber operation runs:
     1. resolve operation            (unknown → denied)
     2. Authorization                (explicit grant, unexpired, unrevoked)
     3. Scope Validation             (target inside the grant's scope)
     4. Permission Engine            (capability present in the grant)
     5. Confirmation gate            (high-impact ops require explicit user ok)
     6. Tool Execution               (the registered handler — nothing else)
     7. Logging                      (full audit record)
     8. Result Verification          (independent verified flag / re-check)
   Denial reasons are audited; every result records the stage it stopped at. */

import { audit } from "../security/audit-log";
import { checkAuthorization, CyberDenied } from "./authorization";
import { getScope, getTarget, validateTarget } from "./scope";
import { checkCapability } from "./permissions";
import { getOperation } from "./operations";
import type { CyberOpRequest, CyberOpResult } from "./types";

function denied(req: CyberOpRequest, stage: CyberOpResult["stage"], reason: string, detail: string): CyberOpResult {
  audit("cyber", `denied:${stage}`, { ok: false, detail: `${reason}: ${detail}` });
  return { ok: false, op: req.op, targetId: req.targetId, stage, error: detail, auditedAt: Date.now() };
}

export async function runCyberOp(req: CyberOpRequest, signal?: AbortSignal): Promise<CyberOpResult> {
  // 1. resolve operation
  const op = getOperation(req.op);
  if (!op) return denied(req, "authorization", "unknown-operation", `no such operation '${req.op}'`);

  // 2. authorization
  let grant;
  try {
    grant = checkAuthorization(req.grantId as string, req.operator);
  } catch (err) {
    if (err instanceof CyberDenied) return denied(req, "authorization", err.reason, err.message);
    return denied(req, "authorization", "no-grant", String(err));
  }

  // 3. scope validation
  const scope = getScope(grant.scopeId);
  if (!scope) return denied(req, "scope", "no-grant", `grant references unknown scope '${grant.scopeId}'`);
  const targetVerdict = validateTarget(scope, req.targetId);
  if (!targetVerdict.allowed) {
    return denied(req, "scope", "target-out-of-scope", targetVerdict.reason ?? "target not in scope");
  }
  const target = getTarget(scope, req.targetId);
  void target;

  // 4. permission engine
  try {
    checkCapability(grant, op.requiredCapability);
  } catch (err) {
    return denied(req, "permission", "capability-denied", String(err));
  }

  // 5. confirmation gate for high-impact ops
  if (op.requiresConfirmation && req.confirmation !== true) {
    return denied(req, "confirmation", "confirmation-required", `${req.op} requires explicit confirmation`);
  }

  // 6. tool execution
  const ctx = {
    operator: req.operator,
    grant,
    scope,
    signal: signal ?? new AbortController().signal,
    audit: (action: string, o: { ok?: boolean; detail?: string }) => audit("cyber", action, o),
  };
  let output;
  try {
    output = await op.execute(req.input, ctx);
  } catch (err) {
    return denied(req, "execution", "execution-failed", String(err));
  }

  // 7. logging
  audit("cyber", `op:${req.op}`, {
    ok: output.ok,
    detail: `${req.operator} → ${req.targetId} verified=${output.verified}`,
  });

  // 8. result verification
  if (!output.ok) {
    return {
      ok: false,
      op: req.op,
      targetId: req.targetId,
      stage: "verification",
      verified: false,
      error: output.error ?? "operation failed",
      auditedAt: Date.now(),
    };
  }
  return {
    ok: true,
    op: req.op,
    targetId: req.targetId,
    stage: "verification",
    verified: output.verified,
    output: output.data,
    auditedAt: Date.now(),
  };
}