/* Developer approval — the "Developer Approval" gate. Any change that
   modifies repository files (create/edit/delete/apply-diff) requires an
   explicit operator approval before a controlled tool may act. Read-only
   tools never need approval. All decisions are audited. */

import { audit } from "../security/audit-log";
import type { DeveloperChange } from "./types";

const changes = new Map<string, DeveloperChange>();

let seq = 0;

export function requestChange(
  input: Omit<DeveloperChange, "id" | "requestedAt" | "status" | "proposedBy">,
  proposedBy: string
): DeveloperChange {
  const change: DeveloperChange = {
    ...input,
    id: `change-${Date.now().toString(36)}-${++seq}`,
    proposedBy,
    requestedAt: Date.now(),
    status: "pending",
  };
  changes.set(change.id, change);
  audit("developer", "change:requested", { ok: true, detail: `${change.id} ${change.kind} ${change.path}` });
  return change;
}

export function listChanges(status?: DeveloperChange["status"]): DeveloperChange[] {
  const all = [...changes.values()].sort((a, b) => b.requestedAt - a.requestedAt);
  return status ? all.filter((c) => c.status === status) : all;
}

export function getChange(id: string): DeveloperChange | undefined {
  return changes.get(id);
}

export function approveChange(id: string, approvedBy: string): DeveloperChange | null {
  const change = changes.get(id);
  if (!change || change.status !== "pending") return null;
  const updated: DeveloperChange = { ...change, status: "approved", approvedBy };
  changes.set(id, updated);
  audit("developer", "change:approved", { ok: true, detail: `${id} by ${approvedBy}` });
  return updated;
}

export function rejectChange(id: string, rejectedBy: string): DeveloperChange | null {
  const change = changes.get(id);
  if (!change || change.status !== "pending") return null;
  const updated: DeveloperChange = { ...change, status: "rejected" };
  changes.set(id, updated);
  audit("developer", "change:rejected", { ok: true, detail: `${id} by ${rejectedBy}` });
  return updated;
}

export function markChangeApplied(id: string, verification?: DeveloperChange["verification"]): DeveloperChange | null {
  const change = changes.get(id);
  if (!change) return null;
  const updated: DeveloperChange = {
    ...change,
    status: verification && !verification.ok ? "failed" : "applied",
    appliedAt: Date.now(),
    verification,
  };
  changes.set(id, updated);
  audit("developer", "change:applied", { ok: verification?.ok ?? true, detail: `${id} ${verification?.message ?? ""}` });
  return updated;
}