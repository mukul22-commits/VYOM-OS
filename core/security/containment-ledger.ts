/* §26/§27 support — per-incident containment ledger.
   A tiny shared record of which automated containment actions have actually
   executed against an incident. Lives in its own module so both the SOC
   incident state machine and the containment executor can read it without an
   import cycle. The ledger is deliberately dumb: it records facts, it does
   not enforce anything. */

export interface ContainmentRecord {
  at: number;
  actionId: string;
  actor: string;
  detail: string;
}

const executed = new Map<string, ContainmentRecord[]>();

/** Record that a containment action really executed against an incident. */
export function recordContainment(incidentId: string, rec: ContainmentRecord): void {
  const list = executed.get(incidentId) ?? [];
  list.push(rec);
  executed.set(incidentId, list);
}

/** All containment actions recorded against an incident (newest last). */
export function containmentFor(incidentId: string): readonly ContainmentRecord[] {
  return executed.get(incidentId) ?? [];
}

/** True when at least one containment action has executed for the incident. */
export function hasExecutedContainment(incidentId: string): boolean {
  return (executed.get(incidentId)?.length ?? 0) > 0;
}

/** Test hook — clears all records. */
export function resetContainmentLedgerForTests(): void {
  executed.clear();
}
