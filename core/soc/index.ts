/* SOC â€” alert management, log analysis, correlation, and hunting. Logs are
   ingested as structured records (parsed fixtures); correlation rules run
   over the ingested corpus. Nothing here performs network actions. */

import { audit } from "../security/audit-log";
import type { DataProvenance } from "../security/provenance";

export type AlertSeverity = "low" | "medium" | "high" | "critical";
export type AlertState = "open" | "investigating" | "contained" | "closed";
export type AlertPriority = "urgent" | "high" | "normal" | "low";
export type AnalystId = string;

export interface SocAlert {
  id: string;
  title: string;
  severity: AlertSeverity;
  priority: AlertPriority;
  state: AlertState;
  source: string; // log source / detection rule id
  createdAt: number;
  relatedIocs: string[];
  riskScore: number; // 0..100
  notes: string[];
  assignee?: AnalystId;
  /** Explicit telemetry labeling â€” never present mock events as live. */
  provenance: DataProvenance;
}

/** Allowed state transitions for the SOC workflow. */
export const ALERT_TRANSITIONS: Record<AlertState, AlertState[]> = {
  open: ["investigating", "closed"],
  investigating: ["contained", "open", "closed"],
  contained: ["closed", "investigating", "open"],
  closed: ["open"],
};

export function canTransition(from: AlertState, to: AlertState): boolean {
  return ALERT_TRANSITIONS[from].includes(to);
}

export interface LogRecord {
  id: string;
  source: string;
  ts: number;
  level: string;
  message: string;
  fields: Record<string, string | number | boolean>;
}

export interface DetectionRule {
  id: string;
  name: string;
  description: string;
  match: (log: LogRecord) => boolean;
  severity: AlertSeverity;
  enabled: boolean;
}

const alerts = new Map<string, SocAlert>();
const logs: LogRecord[] = [];
const rules = new Map<string, DetectionRule>();

let seq = 0;

// ---- alerts ----------------------------------------------------------------

export function createAlert(
  input: Omit<SocAlert, "id" | "state" | "createdAt" | "riskScore" | "notes" | "priority" | "provenance" | "relatedIocs"> & {
    priority?: AlertPriority;
    provenance?: DataProvenance;
    relatedIocs?: string[];
  }
): SocAlert {
  const alert: SocAlert = {
    ...input,
    id: `alert-${Date.now().toString(36)}-${++seq}`,
    state: "open",
    createdAt: Date.now(),
    riskScore: riskOfSeverity(input.severity),
    priority: input.priority ?? priorityOfSeverity(input.severity),
    relatedIocs: input.relatedIocs ?? [],
    notes: [],
    provenance: input.provenance ?? "unknown",
  };
  alerts.set(alert.id, alert);
  scheduleSocPersist();
  audit("soc", "alert:create", { ok: true, detail: `${alert.id} ${alert.severity} ${alert.provenance}` });
  return alert;
}

export function listAlerts(state?: AlertState): SocAlert[] {
  const all = [...alerts.values()].sort((a, b) => b.createdAt - a.createdAt);
  return state ? all.filter((a) => a.state === state) : all;
}

export function setAlertState(id: string, state: AlertState, note?: string): SocAlert | null {
  const alert = alerts.get(id);
  if (!alert) return null;
  if (!canTransition(alert.state, state)) {
    audit("soc", "alert:state-denied", { ok: false, detail: `${id} ${alert.state} â†’ ${state} not allowed` });
    throw new Error(`cannot move alert from '${alert.state}' to '${state}'`);
  }
  const updated: SocAlert = {
    ...alert,
    state,
    notes: note ? [...alert.notes, `${new Date().toISOString()}: ${note}`] : alert.notes,
  };
  alerts.set(id, updated);
  scheduleSocPersist();
  audit("soc", "alert:state", { ok: true, detail: `${id} â†’ ${state}` });
  return updated;
}

export function setAlertPriority(id: string, priority: AlertPriority): SocAlert | null {
  const alert = alerts.get(id);
  if (!alert) return null;
  const updated: SocAlert = { ...alert, priority };
  alerts.set(id, updated);
  scheduleSocPersist();
  audit("soc", "alert:priority", { ok: true, detail: `${id} â†’ ${priority}` });
  return updated;
}

/** Analyst assignment â€” one alert is owned by one analyst at a time. */
export function assignAlert(id: string, analyst: AnalystId): SocAlert | null {
  const alert = alerts.get(id);
  if (!alert) return null;
  const updated: SocAlert = { ...alert, assignee: analyst, notes: [...alert.notes, `${new Date().toISOString()}: assigned to ${analyst}`] };
  alerts.set(id, updated);
  scheduleSocPersist();
  audit("soc", "alert:assign", { ok: true, detail: `${id} â†’ ${analyst}` });
  return updated;
}

/** The alert queue â€” triaged order: urgent â†’ critical severity first. */
export function alertQueue(state?: AlertState): SocAlert[] {
  const order: Record<AlertPriority, number> = { urgent: 0, high: 1, normal: 2, low: 3 };
  const sev: Record<AlertSeverity, number> = { critical: 0, high: 1, medium: 2, low: 3 };
  const all = [...alerts.values()].filter((a) => (state ? a.state === state : true));
  return all.sort((a, b) => order[a.priority] - order[b.priority] || sev[a.severity] - sev[b.severity] || b.createdAt - a.createdAt);
}

export function alertById(id: string): SocAlert | undefined {
  return alerts.get(id);
}

export function addAlertNote(id: string, note: string): SocAlert | null {
  const alert = alerts.get(id);
  if (!alert) return null;
  const updated: SocAlert = { ...alert, notes: [...alert.notes, `${new Date().toISOString()}: ${note}`] };
  alerts.set(id, updated);
  scheduleSocPersist();
  audit("soc", "alert:note", { ok: true, detail: id });
  return updated;
}

export function riskOfSeverity(severity: AlertSeverity): number {
  return { low: 20, medium: 40, high: 70, critical: 95 }[severity];
}

export function priorityOfSeverity(severity: AlertSeverity): AlertPriority {
  const table: Record<AlertSeverity, AlertPriority> = { low: "low", medium: "normal", high: "high", critical: "urgent" };
  return table[severity];
}

// ---- dynamic risk scoring (multi-factor) ------------------------------------
/* Upgrades the static severityâ†’risk map: risk now decays with age (24h
   half-life), is weighted by telemetry provenance (live > historical >
   simulated), and boosted by peer pressure (other open alerts from the same
   source in the last hour). Creation keeps the static score so triage has an
   immediate value; recomputation refines it as context accrues. */

const PROVENANCE_WEIGHT: Record<DataProvenance, number> = {
  live: 1,
  lab: 0.9,
  historical: 0.8,
  unknown: 0.7,
  simulated: 0.5,
};

const PEER_WINDOW_MS = 3_600_000;
const RISK_HALF_LIFE_H = 24;

export function recomputeRisk(id: string, now = Date.now()): number | null {
  const alert = alerts.get(id);
  if (!alert) return null;
  const base = riskOfSeverity(alert.severity);
  const ageHours = Math.max(0, (now - alert.createdAt) / 3_600_000);
  const decay = Math.pow(0.5, ageHours / RISK_HALF_LIFE_H);
  const peers = [...alerts.values()].filter(
    (x) => x.id !== id && x.source === alert.source && x.state !== "closed" && Math.abs(x.createdAt - alert.createdAt) < PEER_WINDOW_MS
  ).length;
  const boost = Math.min(1.3, 1 + 0.1 * peers);
  const risk = Math.round(Math.min(100, Math.max(0, base * PROVENANCE_WEIGHT[alert.provenance] * decay * boost)));
  alerts.set(id, { ...alert, riskScore: risk });
  return risk;
}

export function recomputeAllRisks(now = Date.now()): void {
  for (const id of [...alerts.keys()]) recomputeRisk(id, now);
}

// ---- state snapshot / restore (persistence support) -------------------------

export interface SocSnapshot {
  seq: number;
  alerts: SocAlert[];
}

export function snapshotSoc(): SocSnapshot {
  return { seq, alerts: [...alerts.values()] };
}

/** Fail-closed callers validate BEFORE calling this. */
export function restoreSoc(snapshot: SocSnapshot): void {
  alerts.clear();
  for (const a of snapshot.alerts) alerts.set(a.id, a);
  seq = snapshot.seq;
}

type PersistHook = () => void;
let persistHook: PersistHook | null = null;

/** Registered by persistence.initSocPersistence(); no-op until then. */
export function setSocPersistHook(hook: PersistHook | null): void {
  persistHook = hook;
}

function scheduleSocPersist(): void {
  try {
    persistHook?.();
  } catch {
    /* persistence must never break the SOC workflow */
  }
}

// ---- log ingestion ---------------------------------------------------------

/* Resource-exhaustion defense (P7 / Â§23): the corpus is a bounded ring.
   Oldest NON-CRITICAL logs are evicted first; critical records are moved to a
   separate preserved buffer so evidence of severe events is never silently
   dropped by volume alone. Both buffers are capped; every eviction is counted
   and reported to callers and in exports. */

export const MAX_LOGS = 10_000;
export const MAX_CRITICAL_LOGS = 2_000;
export const MAX_INGEST_BATCH = 5_000;

const criticalLogs: LogRecord[] = [];

let droppedCount = 0;

function isCriticalRecord(record: LogRecord): boolean {
  const lvl = record.level.toLowerCase();
  if (lvl === "critical" || lvl === "emerg" || lvl === "alert") return true;
  return /critical|breach|compromis/i.test(record.message) && (lvl === "error" || lvl === "warn");
}

function pushBounded(record: LogRecord): void {
  if (isCriticalRecord(record)) {
    if (logs.length >= MAX_LOGS) {
      // Prefer keeping it in the main ring if there is room to reclaim.
      const idx = logs.findIndex((l) => !isCriticalRecord(l));
      if (idx !== -1) {
        logs.splice(idx, 1);
        droppedCount += 1;
      }
    }
    criticalLogs.push(record);
    while (criticalLogs.length > MAX_CRITICAL_LOGS) {
      criticalLogs.shift();
      droppedCount += 1;
    }
    return;
  }
  while (logs.length >= MAX_LOGS) {
    const idx = logs.findIndex((l) => !isCriticalRecord(l));
    if (idx === -1) break; // ring saturated with criticals â€” drop from front
    logs.splice(idx, 1);
    droppedCount += 1;
  }
  if (logs.length < MAX_LOGS) logs.push(record);
  else {
    logs.shift();
    droppedCount += 1;
  }
}

export interface IngestResult {
  accepted: number;
  dropped: number;
  totalRetained: number;
}

/** Ingest a batch of structured log records into the bounded corpus. */
export function ingestLogs(records: LogRecord[]): IngestResult {
  if (records.length > MAX_INGEST_BATCH) throw new Error(`batch too large: ${records.length} > ${MAX_INGEST_BATCH}`);
  let accepted = 0;
  for (const record of records) {
    pushBounded(record);
    accepted += 1;
  }
  audit("soc", "logs:ingested", { ok: true, detail: `${accepted} records, retained=${logs.length}+${criticalLogs.length}` });
  return { accepted, dropped: Math.max(0, records.length - accepted), totalRetained: logs.length + criticalLogs.length };
}

export function clearLogs(): void {
  logs.length = 0;
  criticalLogs.length = 0;
  droppedCount = 0;
}

export function allLogs(): LogRecord[] {
  return [...logs, ...criticalLogs];
}

export interface LogQuery {
  offset?: number;
  limit?: number;
  level?: string;
  source?: string;
  since?: number;
}

/** Paginated, filtered query over the retained corpus (newest last). */
export function queryLogs(q: LogQuery = {}): { records: LogRecord[]; total: number; offset: number } {
  const filtered = allLogs().filter(
    (l) =>
      (!q.level || l.level.toLowerCase() === q.level.toLowerCase()) &&
      (!q.source || l.source === q.source) &&
      (!q.since || l.ts >= q.since)
  );
  const total = filtered.length;
  const offset = Math.max(0, q.offset ?? 0);
  const limit = Math.min(Math.max(1, q.limit ?? 200), MAX_INGEST_BATCH);
  return { records: filtered.slice(offset, offset + limit), total, offset };
}

/** Full export for archiving/DFIR handoff â€” includes counters + provenance. */
export function exportLogsArchive(): string {
  return JSON.stringify({
    format: "vyom-soc-log-archive",
    version: 1,
    exportedAt: Date.now(),
    counts: { main: logs.length, criticalPreserved: criticalLogs.length, evictedTotal: droppedCount },
    limits: { maxLogs: MAX_LOGS, maxCriticalLogs: MAX_CRITICAL_LOGS },
    logs,
    criticalLogs,
  });
}

/** Parse a structured text log line into a record (fixture format). */
export function parseLogLine(line: string): LogRecord | null {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)\s+(\w+)\s+(\S+)\s+(.+)$/.exec(line.trim());
  if (!match) return null;
  return {
    id: `log-${Date.now().toString(36)}-${++seq}`,
    ts: Date.parse(match[1]),
    level: match[2],
    source: match[3],
    message: match[4],
    fields: {},
  };
}

// ---- detection & correlation ----------------------------------------------

export function registerDetectionRule(rule: DetectionRule): void {
  if (rules.has(rule.id)) throw new Error(`rule already registered: ${rule.id}`);
  rules.set(rule.id, rule);
  audit("soc", "rule:register", { ok: true, detail: rule.id });
}

export function listRules(): DetectionRule[] {
  return [...rules.values()];
}

export function setRuleEnabled(id: string, enabled: boolean): boolean {
  const rule = rules.get(id);
  if (!rule) return false;
  rules.set(id, { ...rule, enabled });
  audit("soc", "rule:enable", { ok: true, detail: `${id} ${enabled}` });
  return true;
}

/** Run all enabled rules over the ingested corpus. */
export function correlate(now = Date.now()): SocAlert[] {
  const raised: SocAlert[] = [];
  for (const rule of [...rules.values()].filter((r) => r.enabled)) {
    const matches = logs.filter((l) => rule.match(l));
    if (matches.length === 0) continue;
    const alert = createAlert({
      title: rule.name,
      severity: rule.severity,
      source: rule.id,
      relatedIocs: [],
    });
    raised.push(alert);
  }
  recomputeAllRisks(now);
  audit("soc", "correlation:run", { ok: true, detail: `${raised.length} alerts @ ${new Date(now).toISOString()}` });
  return raised;
}

/** Failed-login detector: N failures from the same source within a window. */
export function failedLoginRule(threshold = 5, windowMs = 300_000): DetectionRule {
  return {
    id: "rule.failed-logins",
    name: `Failed logins â‰¥ ${threshold}`,
    description: "Multiple authentication failures from one source in a short window.",
    severity: "medium",
    enabled: true,
    match: (log) =>
      /authentication failed|login failed|auth failure/i.test(log.message) && Number(log.fields.count ?? 0) >= threshold,
  };
}

// ---- hunting ---------------------------------------------------------------

export interface HuntResult {
  query: string;
  matches: LogRecord[];
  summarized: string[];
}

export function hunt(pattern: RegExp, source?: string): HuntResult {
  const matches = logs.filter((l) => (source ? l.source === source : true) && pattern.test(`${l.level} ${l.message}`));
  audit("soc", "hunt", { ok: true, detail: `${pattern.source} â†’ ${matches.length}` });
  return { query: pattern.source, matches, summarized: matches.map((m) => m.message) };
}

// ---- timeline --------------------------------------------------------------

export interface TimelineEntry {
  ts: number;
  kind: "alert" | "log" | "note" | "state";
  label: string;
  detail?: string;
}

export function buildTimeline(alertId: string, windowMs = 3_600_000): TimelineEntry[] {
  const alert = alerts.get(alertId);
  if (!alert) return [];
  const windowStart = alert.createdAt - windowMs;
  const relevant = logs.filter((l) => l.ts >= windowStart && l.ts <= alert.createdAt);
  const timeline: TimelineEntry[] = [
    { ts: alert.createdAt, kind: "alert", label: `${alert.title} (${alert.severity})` },
    ...relevant.map((l) => ({ ts: l.ts, kind: "log" as const, label: `${l.source}: ${l.message}` })),
    ...alert.notes.map((n) => ({ ts: Date.now(), kind: "note" as const, label: n })),
  ];
  return timeline.sort((a, b) => a.ts - b.ts);
}