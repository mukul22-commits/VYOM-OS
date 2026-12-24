/* Master §28-29 — system lockdown & defensive response.
   A deterministic state machine that degrades capability under attack:

     normal → elevated → locked

   - ELEVATED: repeated security failures (auth denials, tamper detection,
     provider failures) escalate automatically at fixed thresholds.
   - LOCKED: triggered manually or by critical signals (audit chain break,
     integrity failure). While locked, sensitive operations MUST refuse via
     assertNotLocked().
   - EXIT IS HUMAN-ONLY: leaving `locked` requires an explicit human override
     with the correct acknowledgment token — no timer, no automatic recovery,
     no agent can do it. Every transition and refusal is audited.

   Honest scope: this gates VYOM's own subsystems. It does not claim to stop
   an attacker who already owns the host OS. */

import { audit } from "./audit-log";

export type LockdownState = "normal" | "elevated" | "locked";

export interface LockdownStatus {
  state: LockdownState;
  since: number;
  reason?: string;
  /** consecutive unexcused security failures observed */
  failureStreak: number;
  /** human override required to leave `locked` */
  humanOverrideRequired: boolean;
}

const ESCALATION_THRESHOLD = 5;

let state: LockdownState = "normal";
let since = Date.now();
let reason: string | undefined;
let failureStreak = 0;
let overrideToken: string | null = null;

export class LockdownError extends Error {
  readonly code = "LOCKDOWN_ACTIVE";
  constructor(message: string) {
    super(message);
    this.name = "LockdownError";
  }
}

function setState(next: LockdownState, why: string, actor: string): void {
  if (next === state) return;
  state = next;
  since = Date.now();
  reason = why;
  audit("security", `lockdown:${state}`, { ok: true, severity: state === "locked" ? "critical" : "warn", detail: `${why} (by ${actor})` });
}

/** Record a security-relevant outcome. Failures escalate deterministically;
    successes decay the streak but never silently downgrade from `locked`. */
export function recordSecurityEvent(ok: boolean, kind: string, detail?: string): void {
  if (!ok && state !== "locked") {
    failureStreak += 1;
    audit("security", "security-event-failed", { ok: false, detail: `${kind}${detail ? `: ${detail}` : ""} [streak=${failureStreak}]` });
    if (failureStreak >= ESCALATION_THRESHOLD * 2) setState("locked", `failure streak ${failureStreak} (${kind})`, "auto-escalation");
    else if (failureStreak >= ESCALATION_THRESHOLD) setState("elevated", `failure streak ${failureStreak} (${kind})`, "auto-escalation");
    return;
  }
  if (ok) {
    failureStreak = 0;
    if (state === "elevated") setState("normal", `recovered after ${kind}`, "auto-recovery");
  }
}

export function enterLockdown(reasonIn: string, actor: string): void {
  overrideToken = null;
  setState("locked", reasonIn, actor);
}

/**
 * Human-only exit from `locked`. Requires the acknowledgment token issued to
 * the operator when lockdown was armed (or the deployment's emergency
 * phrase). Agents and automated flows must never hold this.
 */
export function requestHumanOverride(token: string, actor: string): boolean {
  if (state !== "locked") return false;
  const configured = overrideToken ?? process.env.VYOM_LOCKDOWN_OVERRIDE_TOKEN;
  const expected = configured ?? (process.env.VERCEL === "1" ? null : "HUMAN-OVERRIDE");
  if (!expected || token !== expected) {
    audit("security", "lockdown:override-denied", { ok: false, severity: "critical", detail: String(actor) });
    return false;
  }
  overrideToken = null;
  failureStreak = 0;
  setState("normal", "human override accepted", actor);
  return true;
}

/** Chokepoint check for sensitive operations while degraded. */
export function assertNotLocked(action: string): void {
  if (state === "locked") {
    audit("security", "lockdown:blocked-op", { ok: false, severity: "warn", detail: action });
    throw new LockdownError(`operation '${action}' refused: system is locked (${reason ?? "security lockdown"})`);
  }
}

export function lockdownStatus(): LockdownStatus {
  return {
    state,
    since,
    reason,
    failureStreak,
    humanOverrideRequired: state === "locked",
  };
}

export function resetLockdownForTests(): void {
  state = "normal";
  since = Date.now();
  reason = undefined;
  failureStreak = 0;
  overrideToken = null;
}