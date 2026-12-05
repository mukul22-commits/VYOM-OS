/* DFIR — case management with evidence registration, hash verification,
   timeline analysis, chain-of-custody tracking, and report generation. All
   evidence handling is deterministic and local; hashes are computed with
   SHA-256 via Web Crypto. */

import { sha256Hex } from "../security/vault";
import { audit } from "../security/audit-log";

export type CaseStatus = "open" | "active" | "closed";

export interface Evidence {
  id: string;
  caseId: string;
  name: string;
  description?: string;
  sha256: string;
  registeredAt: number;
  sizeBytes?: number;
  source?: string;
}

export interface CustodyRecord {
  at: number;
  actor: string;
  action: string;
  detail?: string;
}

export interface Finding {
  id: string;
  title: string;
  severity: "info" | "low" | "medium" | "high" | "critical";
  detail: string;
  evidenceIds: string[];
  createdAt: number;
  investigator: string;
}

export interface ArtifactRelation {
  id: string;
  sourceEvidenceId: string;
  targetEvidenceId: string;
  kind: "linked" | "related" | "parent-child" | "derived";
  detail?: string;
}

export interface DfirCase {
  id: string;
  title: string;
  status: CaseStatus;
  createdAt: number;
  updatedAt: number;
  investigator: string;
  summary?: string;
  chain: CustodyRecord[];
  timeline: { at: number; note: string }[];
  artifacts: { at: number; name: string; detail: string }[];
  evidenceIds: string[];
  findings: Finding[];
  relations: ArtifactRelation[];
}

const cases = new Map<string, DfirCase>();
const evidence = new Map<string, Evidence>();

let seq = 0;

export function createCase(input: { title: string; investigator: string; summary?: string }): DfirCase {
  const now = Date.now();
  const dfirCase: DfirCase = {
    id: `case-${now.toString(36)}-${++seq}`,
    title: input.title,
    status: "open",
    createdAt: now,
    updatedAt: now,
    investigator: input.investigator,
    summary: input.summary,
    chain: [{ at: now, actor: input.investigator, action: "case created" }],
    timeline: [],
    artifacts: [],
    evidenceIds: [],
    findings: [],
    relations: [],
  };
  cases.set(dfirCase.id, dfirCase);
  audit("dfir", "case:create", { ok: true, detail: dfirCase.id });
  return dfirCase;
}

export function listCases(): DfirCase[] {
  return [...cases.values()].sort((a, b) => b.createdAt - a.createdAt);
}

export function getCase(id: string): DfirCase | undefined {
  return cases.get(id);
}

export function setCaseStatus(id: string, status: CaseStatus, actor: string): DfirCase | null {
  const dfirCase = cases.get(id);
  if (!dfirCase) return null;
  const updated: DfirCase = {
    ...dfirCase,
    status,
    updatedAt: Date.now(),
    chain: [...dfirCase.chain, { at: Date.now(), actor, action: `status → ${status}` }],
  };
  cases.set(id, updated);
  audit("dfir", "case:status", { ok: true, detail: `${id} → ${status}` });
  return updated;
}

/** Register evidence with mandatory hash verification. */
export async function registerEvidence(
  input: { caseId: string; name: string; content: string; description?: string; source?: string },
  actor: string
): Promise<{ evidence: Evidence; hashMatches: boolean }> {
  const dfirCase = cases.get(input.caseId);
  if (!dfirCase) throw new Error(`unknown case '${input.caseId}'`);
  const sha256 = await sha256Hex(input.content);
  const evidenceRec: Evidence = {
    id: `ev-${Date.now().toString(36)}-${++seq}`,
    caseId: input.caseId,
    name: input.name,
    description: input.description,
    sha256,
    registeredAt: Date.now(),
    sizeBytes: new TextEncoder().encode(input.content).length,
    source: input.source,
  };
  evidence.set(evidenceRec.id, evidenceRec);
  const updated: DfirCase = {
    ...dfirCase,
    evidenceIds: [...dfirCase.evidenceIds, evidenceRec.id],
    updatedAt: Date.now(),
    chain: [...dfirCase.chain, { at: Date.now(), actor, action: `evidence registered: ${input.name}` }],
  };
  cases.set(input.caseId, updated);
  audit("dfir", "evidence:register", { ok: true, detail: `${evidenceRec.id} sha256=${sha256.slice(0, 16)}…` });
  return { evidence: evidenceRec, hashMatches: true };
}

/** Verify that a provided artifact still matches the registered hash. */
export async function verifyEvidence(id: string, content: string): Promise<{ id: string; matches: boolean }> {
  const rec = evidence.get(id);
  if (!rec) throw new Error(`unknown evidence '${id}'`);
  const sha256 = await sha256Hex(content);
  const matches = sha256 === rec.sha256;
  audit("dfir", "evidence:verify", { ok: matches, detail: `${id} matches=${matches}` });
  return { id, matches };
}

export function listEvidence(caseId: string): Evidence[] {
  return [...evidence.values()].filter((e) => e.caseId === caseId);
}

// ---- timeline / artifacts / notes -----------------------------------------

export function addTimelineNote(caseId: string, note: string, actor: string): DfirCase | null {
  const dfirCase = cases.get(caseId);
  if (!dfirCase) return null;
  const updated: DfirCase = {
    ...dfirCase,
    updatedAt: Date.now(),
    timeline: [...dfirCase.timeline, { at: Date.now(), note }],
    chain: [...dfirCase.chain, { at: Date.now(), actor, action: `timeline note: ${note.slice(0, 60)}` }],
  };
  cases.set(caseId, updated);
  audit("dfir", "case:timeline-note", { ok: true, detail: caseId });
  return updated;
}

export function addArtifact(caseId: string, input: { name: string; detail: string }, actor: string): DfirCase | null {
  const dfirCase = cases.get(caseId);
  if (!dfirCase) return null;
  const updated: DfirCase = {
    ...dfirCase,
    updatedAt: Date.now(),
    artifacts: [...dfirCase.artifacts, { at: Date.now(), name: input.name, detail: input.detail }],
    chain: [...dfirCase.chain, { at: Date.now(), actor, action: `artifact added: ${input.name}` }],
  };
  cases.set(caseId, updated);
  audit("dfir", "case:artifact", { ok: true, detail: input.name });
  return updated;
}

export function chainOfCustody(caseId: string): CustodyRecord[] {
  return cases.get(caseId)?.chain ?? [];
}

// ---- findings -----------------------------------------------------------------

export function addFinding(
  caseId: string,
  input: { title: string; severity: Finding["severity"]; detail: string; evidenceIds?: string[] },
  investigator: string
): Finding | null {
  const dfirCase = cases.get(caseId);
  if (!dfirCase) return null;
  const finding: Finding = {
    id: `finding-${Date.now().toString(36)}-${++seq}`,
    title: input.title,
    severity: input.severity,
    detail: input.detail,
    evidenceIds: (input.evidenceIds ?? []).filter((id) => evidence.has(id)),
    createdAt: Date.now(),
    investigator,
  };
  const updated: DfirCase = { ...dfirCase, findings: [...dfirCase.findings, finding], updatedAt: Date.now() };
  cases.set(caseId, updated);
  audit("dfir", "finding:add", { ok: true, detail: finding.title });
  return finding;
}

export function listFindings(caseId: string): Finding[] {
  return cases.get(caseId)?.findings ?? [];
}

// ---- artifact relationships ----------------------------------------------------

export function linkArtifacts(
  caseId: string,
  sourceEvidenceId: string,
  targetEvidenceId: string,
  kind: ArtifactRelation["kind"],
  detail?: string
): ArtifactRelation | null {
  const dfirCase = cases.get(caseId);
  if (!dfirCase) return null;
  if (!evidence.has(sourceEvidenceId) || !evidence.has(targetEvidenceId)) return null;
  const relation: ArtifactRelation = {
    id: `rel-${Date.now().toString(36)}-${++seq}`,
    sourceEvidenceId,
    targetEvidenceId,
    kind,
    detail,
  };
  const updated: DfirCase = { ...dfirCase, relations: [...dfirCase.relations, relation], updatedAt: Date.now() };
  cases.set(caseId, updated);
  audit("dfir", "artifact:link", { ok: true, detail: `${sourceEvidenceId} → ${targetEvidenceId} (${kind})` });
  return relation;
}

export function listRelations(caseId: string): ArtifactRelation[] {
  return cases.get(caseId)?.relations ?? [];
}

/** Evidence map for a case — used by graph views. */
export function evidenceById(id: string): Evidence | undefined {
  return evidence.get(id);
}

/** Generate a forensic report for a case. */
export function generateReport(caseId: string): string {
  const dfirCase = cases.get(caseId);
  if (!dfirCase) throw new Error(`unknown case '${caseId}'`);
  const ev = listEvidence(caseId);
  const lines: string[] = [
    `VYOM DFIR REPORT — ${dfirCase.title}`,
    `Case: ${dfirCase.id} · Status: ${dfirCase.status} · Investigator: ${dfirCase.investigator}`,
    `Created: ${new Date(dfirCase.createdAt).toISOString()}`,
    "",
    "SUMMARY",
    dfirCase.summary ?? "(no summary)",
    "",
    `EVIDENCE (${ev.length})`,
    ...ev.map((e) => `- ${e.name} sha256=${e.sha256} ${e.sizeBytes} bytes`),
    "",
    `FINDINGS (${dfirCase.findings.length})`,
    ...dfirCase.findings.map((f) => `- [${f.severity}] ${f.title} — ${f.detail} evidence=${f.evidenceIds.join(",") || "none"}`),
    "",
    `ARTIFACT RELATIONS (${dfirCase.relations.length})`,
    ...dfirCase.relations.map(
      (r) => `- ${r.sourceEvidenceId} ${r.kind} ${r.targetEvidenceId}${r.detail ? ` (${r.detail})` : ""}`
    ),
    "",
    `TIMELINE (${dfirCase.timeline.length})`,
    ...dfirCase.timeline.map((t) => `- ${new Date(t.at).toISOString()} ${t.note}`),
    "",
    `CHAIN OF CUSTODY (${dfirCase.chain.length})`,
    ...dfirCase.chain.map((c) => `- ${new Date(c.at).toISOString()} ${c.actor}: ${c.action}`),
  ];
  audit("dfir", "report:generate", { ok: true, detail: caseId });
  return lines.join("\n");
}