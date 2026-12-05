/* Operation registry — every cyber operation is a named, typed entry with a
   capability requirement, an impact level, and a strict handler. There is no
   free-form execution anywhere: an op either matches a registered handler or
   it is denied. */

import type { CyberOperationDef } from "./types";

const operations = new Map<string, CyberOperationDef>();

export function registerOperation(def: CyberOperationDef): CyberOperationDef {
  const existing = operations.get(def.id);
  if (existing) {
    // Idempotent for identical re-registration (HMR, panel remounts);
    // conflicting definitions are still a hard error.
    if (existing !== def && !sameDefinition(existing, def)) {
      throw new Error(`operation already registered with different definition: ${def.id}`);
    }
    return existing;
  }
  operations.set(def.id, def);
  return def;
}

function sameDefinition(a: CyberOperationDef, b: CyberOperationDef): boolean {
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

export function getOperation(id: string): CyberOperationDef | undefined {
  return operations.get(id);
}

export function listOperations(): CyberOperationDef[] {
  return [...operations.values()];
}

export function isHighImpact(op: CyberOperationDef): boolean {
  return op.impact === "high";
}