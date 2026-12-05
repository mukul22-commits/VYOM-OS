/* Cyber lab — isolated, authorized environments for offensive-security
   practice. A lab declares its targets and rules of engagement up front; lab
   operations are confined to lab/CTF targets and validate CTF flag formats.
   There is no general-purpose attack tooling anywhere. */

import { audit } from "../security/audit-log";

export interface LabDef {
  id: string;
  name: string;
  description: string;
  /** Target ids this lab owns (must exist in the declaring scope). */
  targetIds: string[];
  rulesOfEngagement: string[];
  /** CTF flag format, e.g. "VYOM{...}". */
  flagFormat: RegExp;
  flagDescription: string;
}

export interface LabSession {
  id: string;
  labId: string;
  operator: string;
  startedAt: number;
  endedAt: number | null;
  events: { at: number; kind: string; detail: string }[];
}

const labs = new Map<string, LabDef>();
const sessions = new Map<string, LabSession>();

let seq = 0;

export function defineLab(def: LabDef): LabDef {
  if (labs.has(def.id)) throw new Error(`lab already defined: ${def.id}`);
  labs.set(def.id, def);
  audit("cyber-lab", "lab:defined", { ok: true, detail: `${def.id} targets=${def.targetIds.length}` });
  return def;
}

export function listLabs(): LabDef[] {
  return [...labs.values()];
}

export function getLab(id: string): LabDef | undefined {
  return labs.get(id);
}

export function startSession(labId: string, operator: string): LabSession {
  const lab = labs.get(labId);
  if (!lab) throw new Error(`unknown lab '${labId}'`);
  const session: LabSession = {
    id: `session-${Date.now().toString(36)}-${++seq}`,
    labId,
    operator,
    startedAt: Date.now(),
    endedAt: null,
    events: [{ at: Date.now(), kind: "session-start", detail: `operator ${operator}` }],
  };
  sessions.set(session.id, session);
  audit("cyber-lab", "session:start", { ok: true, detail: `${session.id} lab=${labId}` });
  return session;
}

export function endSession(id: string): LabSession | null {
  const session = sessions.get(id);
  if (!session) return null;
  const updated: LabSession = { ...session, endedAt: Date.now(), events: [...session.events, { at: Date.now(), kind: "session-end", detail: "operator ended session" }] };
  sessions.set(id, updated);
  audit("cyber-lab", "session:end", { ok: true, detail: id });
  return updated;
}

export function listSessions(): LabSession[] {
  return [...sessions.values()];
}

export function activeSessions(): LabSession[] {
  return sessions ? [...sessions.values()].filter((s) => s.endedAt === null) : [];
}

/** Lab confinement — a target is only actionable inside its owning lab. */
export function isLabTarget(lab: LabDef, targetId: string): boolean {
  return lab.targetIds.includes(targetId);
}

export interface FlagCheck {
  ok: boolean;
  reason?: string;
}

/** Validate a submitted CTF flag against the lab's declared format. */
export function checkFlag(lab: LabDef, flag: string): FlagCheck {
  if (lab.flagFormat.test(flag.trim())) {
    audit("cyber-lab", "flag:valid", { ok: true, detail: lab.id });
    return { ok: true };
  }
  audit("cyber-lab", "flag:invalid", { ok: false, detail: lab.id });
  return { ok: false, reason: `flag must match ${lab.flagDescription}` };
}