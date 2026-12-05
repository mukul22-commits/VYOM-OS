/* Vision privacy policy — governs when capture may run. Default: continuous
   capture is NEVER allowed; every capture is session-scoped and explicitly
   started by the operator. Allowing continuous capture requires an explicit,
   audited policy change. Active captures are registered for the privacy
   indicators (CAM / MIC / SCREEN). */

import { audit } from "../security/audit-log";

export type ContinuousCapturePolicy = "never" | "session-only" | "always";

export interface ActiveCapture {
  kind: "camera" | "microphone" | "screen";
  startedAt: number;
  purpose: string;
}

let continuousCapturePolicy: ContinuousCapturePolicy = "never";
const captures = new Map<string, ActiveCapture>();

export function getContinuousCapturePolicy(): ContinuousCapturePolicy {
  return continuousCapturePolicy;
}

/** Explicit, audited policy change. "never" is the default and the only safe reset. */
export function setContinuousCapturePolicy(policy: ContinuousCapturePolicy, by: string): void {
  continuousCapturePolicy = policy;
  audit("vision", "policy:continuous-capture", { ok: true, detail: `${policy} by ${by}` });
}

/** Capture may start if it is session-scoped or continuous capture is permitted. */
export function canStartCapture(purpose: string): { allowed: boolean; reason: string } {
  if (continuousCapturePolicy !== "never") return { allowed: true, reason: "continuous capture permitted by policy" };
  if (purpose === "session") return { allowed: true, reason: "explicit session-scoped capture" };
  return {
    allowed: false,
    reason: "continuous capture is disabled by policy (default: never); start an explicit session instead",
  };
}

export function registerCapture(kind: ActiveCapture["kind"], purpose: string): string {
  const id = `capture-${Date.now().toString(36)}`;
  captures.set(id, { kind, startedAt: Date.now(), purpose });
  audit("vision", `capture:start`, { ok: true, detail: `${kind} ${purpose}` });
  return id;
}

export function endCapture(id: string): void {
  if (captures.delete(id)) audit("vision", "capture:end", { ok: true, detail: id });
}

export function activeCaptures(): ActiveCapture[] {
  return [...captures.values()];
}

export function captureIsActive(id: string): boolean {
  return captures.has(id);
}