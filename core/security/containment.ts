/* §26/§27 — Automated containment executor.
   Closes the honest gap noted in the master architecture: the incident state
   machine had a "contained" status, but moving an incident there triggered NO
   actual containment. This module provides the enforcement layer.

   Scope honesty: VYOM is a local-first OS, not an EDR or firewall. It cannot
   kill arbitrary OS processes or reconfigure network equipment. What it CAN
   genuinely enforce inside its own runtime is:
     - identity: revoke every live session for a user (session.ts)
     - ai:       revoke cloud-processing consent — all cloud AI egress stops
                 failing closed at the privacy gate (ai/privacy.ts)
     - system:   enter full security lockdown (§28-29) — sensitive operations
                 are refused at kernel.assertNotLocked chokepoints

   Every execution is audited, recorded in the shared containment ledger, and
   appended to the incident timeline. containIncident() is the sanctioned way
   to reach `contained`: it executes a plan and only then transitions. */

import { audit } from "./audit-log";
import { revokeAllForUser } from "../identity/session";
import { revokeCloudConsent, getCloudProcessingPolicy } from "../ai/privacy";
import { enterLockdown, lockdownStatus } from "./lockdown";
import { recordContainment, containmentFor } from "./containment-ledger";
import {
  advanceIncidentStatus,
  addInvestigationNote,
  canTransitionIncident,
  getIncident,
  type Incident,
} from "../soc/incidents";

export type ContainmentActionId = "revoke-user-sessions" | "cut-cloud-egress" | "enter-lockdown";

export interface ContainmentActionSpec {
  id: ContainmentActionId;
  label: string;
  /** What the action REALLY does in this runtime — no capability inflation. */
  effect: string;
  scope: "identity" | "ai" | "system";
  /** True when the action needs a subject (e.g. which user's sessions die). */
  requiresSubject: boolean;
}

export interface ContainmentOutcome {
  actionId: ContainmentActionId;
  ok: boolean;
  at: number;
  detail: string;
}

export class ContainmentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ContainmentError";
  }
}

const REGISTRY: Record<ContainmentActionId, ContainmentActionSpec> = {
  "revoke-user-sessions": {
    id: "revoke-user-sessions",
    label: "Revoke user sessions",
    effect: "Every live authenticated session for the subject user is revoked; they must re-authenticate.",
    scope: "identity",
    requiresSubject: true,
  },
  "cut-cloud-egress": {
    id: "cut-cloud-egress",
    label: "Cut cloud AI egress",
    effect: "Cloud-processing consent is revoked; all guarded AI calls fail closed locally until consent is re-granted.",
    scope: "ai",
    requiresSubject: false,
  },
  "enter-lockdown": {
    id: "enter-lockdown",
    label: "Enter security lockdown",
    effect: "System enters §28-29 lockdown; sensitive operations are refused at kernel chokepoints until human override.",
    scope: "system",
    requiresSubject: false,
  },
};

export function listContainmentActions(): ContainmentActionSpec[] {
  return Object.values(REGISTRY);
}

export function containmentAction(id: ContainmentActionId): ContainmentActionSpec {
  const spec = REGISTRY[id];
  if (!spec) throw new ContainmentError(`unknown containment action '${id}'`);
  return spec;
}

/**
 * Execute one containment action NOW (independent of any incident).
 * Idempotency notes per action: session revocation of an already-revoked set
 * reports 0; egress cut when already denied reports as such; lockdown while
 * already locked is a no-op that still returns ok with an explicit detail.
 */
export function executeContainmentAction(
  actionId: ContainmentActionId,
  actor: string,
  opts: { subjectUserId?: string; reason?: string } = {}
): ContainmentOutcome {
  const spec = containmentAction(actionId);
  const at = Date.now();
  let detail: string;

  if (spec.requiresSubject && !opts.subjectUserId) {
    throw new ContainmentError(`action '${actionId}' requires subjectUserId`);
  }

  switch (actionId) {
    case "revoke-user-sessions": {
      const n = revokeAllForUser(opts.subjectUserId!);
      detail = `revoked ${n} live session(s) for ${opts.subjectUserId}`;
      break;
    }
    case "cut-cloud-egress": {
      const prior = getCloudProcessingPolicy();
      revokeCloudConsent(actor);
      detail = prior.allowed
        ? `cloud consent revoked (was purpose='${prior.purpose}' by ${prior.grantedBy})`
        : "cloud processing was already denied — gate remains fail-closed";
      break;
    }
    case "enter-lockdown": {
      if (lockdownStatus().state === "locked") {
        detail = `already locked since ${new Date(lockdownStatus().since ?? 0).toISOString()} — no change`;
      } else {
        enterLockdown(opts.reason ?? `containment by ${actor}`, actor);
        detail = "lockdown armed — human override required to exit";
      }
      break;
    }
  }

  const outcome: ContainmentOutcome = { actionId, ok: true, at, detail };
  audit("containment", "action:execute", { ok: true, severity: "warn", detail: `${actionId}: ${detail}` });
  return outcome;
}

/**
 * The sanctioned path to incident status `contained`.
 * Executes every action in the plan against this incident, records each in
 * the ledger + incident timeline, then performs the state transition. If no
 * actions are planned it refuses — use advanceIncidentStatus explicitly if a
 * human decides containment without automation, and the timeline will carry
 * the honesty marker.
 */
export function containIncident(
  incidentId: string,
  plan: { actions: ContainmentActionId[]; subjectUserId?: string },
  actor = "operator"
): Incident {
  const incident = getIncident(incidentId);
  if (!incident) throw new ContainmentError(`unknown incident '${incidentId}'`);
  if (!plan.actions.length) {
    throw new ContainmentError("empty containment plan — refusing to mark 'contained' without action");
  }
  if (!canTransitionIncident(incident.status, "contained")) {
    throw new ContainmentError(`incident '${incidentId}' cannot transition ${incident.status} → contained`);
  }

  const outcomes: ContainmentOutcome[] = [];
  for (const actionId of plan.actions) {
    outcomes.push(executeContainmentAction(actionId, actor, { subjectUserId: plan.subjectUserId }));
    recordContainment(incidentId, { at: Date.now(), actionId, actor, detail: outcomeDetail(outcomes.at(-1)!) });
  }

  // Timeline entries land via note (kind stays compatible), then transition.
  for (const o of outcomes) {
    addInvestigationNote(incidentId, `[containment] ${o.actionId} — ${o.detail}`, actor);
  }
  const updated = advanceIncidentStatus(incidentId, "contained", actor, `automated plan: ${plan.actions.join(", ")}`);
  if (!updated) throw new ContainmentError(`transition failed for '${incidentId}'`);
  return updated;
}

/** True when the incident has had ≥1 automated containment action executed. */
export function incidentIsContainedAutomated(incidentId: string): boolean {
  return containmentFor(incidentId).length > 0;
}

function outcomeDetail(o: ContainmentOutcome): string {
  return `${o.actionId} @ ${new Date(o.at).toISOString()}`;
}
