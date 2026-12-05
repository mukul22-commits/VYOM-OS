/* Threat intelligence — IOC management, structured feed ingestion,
   enrichment, actor/campaign relationships, threat scoring, and intelligence
   reports with source tracking. All analysis is deterministic and local; no
   external services are called. */

import { audit } from "../security/audit-log";

export type IocType = "ipv4" | "domain" | "url" | "filehash" | "email" | "registry";

export interface Ioc {
  id: string;
  value: string;
  type: IocType;
  source: string; // feed or manual entry, tracked for provenance
  firstSeen: number;
  lastSeen: number;
  score: number; // 0..100 threat score
  /** 0..1 analyst confidence in this indicator. */
  confidence: number;
  /** 0..1 reliability of the source that provided it. */
  sourceReliability: number;
  tags: string[];
  relatedActors: string[];
  relatedCampaigns: string[];
  /** MITRE ATT&CK technique ids, e.g. ["T1078"]. */
  mitreTechniques: string[];
  notes?: string;
}

export interface ThreatActor {
  id: string;
  name: string;
  description: string;
  campaigns: string[];
  mitreTechniques: string[];
}

export interface Campaign {
  id: string;
  name: string;
  description: string;
  actorIds: string[];
  iocIds: string[];
}

export interface ThreatFeed {
  id: string;
  name: string;
  source: string;
  entries: Ioc[];
  lastIngested: number;
}

const iocs = new Map<string, Ioc>();
const actors = new Map<string, ThreatActor>();
const campaigns = new Map<string, Campaign>();
const feeds = new Map<string, ThreatFeed>();

let seq = 0;

export function classifyIoc(value: string): IocType {
  if (/^[0-9]{1,3}(\.[0-9]{1,3}){3}$/.test(value)) return "ipv4";
  if (/^[0-9a-f]{32,64}$/i.test(value)) return "filehash";
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) return "email";
  if (/^https?:\/\//i.test(value)) return "url";
  if (/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(value)) return "domain";
  return "registry";
}

/** Ingest a structured indicator (manual or feed entry). */
export function addIoc(input: {
  value: string;
  source: string;
  tags?: string[];
  score?: number;
  confidence?: number;
  sourceReliability?: number;
  mitreTechniques?: string[];
}): Ioc {
  const value = input.value.trim().toLowerCase();
  const existing = [...iocs.values()].find((i) => i.value === value);
  if (existing) {
    const updated: Ioc = {
      ...existing,
      lastSeen: Date.now(),
      tags: [...new Set([...existing.tags, ...(input.tags ?? [])])],
      mitreTechniques: [...new Set([...existing.mitreTechniques, ...(input.mitreTechniques ?? [])])],
    };
    iocs.set(existing.id, updated);
    audit("ti", "ioc:updated", { ok: true, detail: `${value} (${existing.type})` });
    return updated;
  }
  const reliability = input.sourceReliability ?? reliabilityOfSource(input.source);
  const ioc: Ioc = {
    id: `ioc-${Date.now().toString(36)}-${++seq}`,
    value,
    type: classifyIoc(value),
    source: input.source,
    firstSeen: Date.now(),
    lastSeen: Date.now(),
    score: Math.min(100, input.score ?? baseScore(input.source)),
    confidence: clampUnit(input.confidence ?? 0.5),
    sourceReliability: clampUnit(reliability),
    tags: input.tags ?? [],
    relatedActors: [],
    relatedCampaigns: [],
    mitreTechniques: input.mitreTechniques ?? [],
  };
  iocs.set(ioc.id, ioc);
  audit("ti", "ioc:added", { ok: true, detail: `${value} type=${ioc.type}` });
  return ioc;
}

export function listIocs(): Ioc[] {
  return [...iocs.values()].sort((a, b) => b.lastSeen - a.lastSeen);
}

export function findIoc(value: string): Ioc | undefined {
  const v = value.trim().toLowerCase();
  return [...iocs.values()].find((i) => i.value === v);
}

export function deleteIoc(id: string): boolean {
  const existed = iocs.delete(id);
  if (existed) audit("ti", "ioc:deleted", { ok: true, detail: id });
  return existed;
}

/** Enrichment: passive analysis of an indicator (no external lookups). */
export function enrich(ioc: Ioc): { type: IocType; reputationSignals: string[]; suggestedScore: number } {
  const signals: string[] = [];
  let score = ioc.score;
  if (ioc.type === "filehash") {
    signals.push("hash type: SHA-256 length");
    score = Math.max(score, 40);
  }
  if (ioc.type === "domain" && (ioc.value.endsWith(".tk") || ioc.value.endsWith(".ml") || ioc.value.length > 25)) {
    signals.push("suspicious TLD or unusually long domain");
    score = Math.min(100, score + 15);
  }
  if (ioc.tags.includes("phishing") || ioc.tags.includes("malware")) {
    signals.push(`tagged: ${ioc.tags.filter((t) => t === "phishing" || t === "malware").join(", ")}`);
    score = Math.min(100, score + 20);
  }
  if (signals.length === 0) signals.push("no strong reputation signals");
  audit("ti", "ioc:enriched", { ok: true, detail: ioc.value });
  return { type: ioc.type, reputationSignals: signals, suggestedScore: score };
}

/** Threat scoring — blend base score with enrichment signals. */
export function scoreIoc(ioc: Ioc): number {
  const enriched = enrich(ioc);
  return Math.round((ioc.score + enriched.suggestedScore) / 2);
}

export function linkActor(iocId: string, actorId: string): boolean {
  const ioc = iocs.get(iocId);
  if (!ioc) return false;
  const updated: Ioc = { ...ioc, relatedActors: [...new Set([...ioc.relatedActors, actorId])] };
  iocs.set(iocId, updated);
  audit("ti", "ioc:linked", { ok: true, detail: `${iocId} → ${actorId}` });
  return true;
}

export function addActor(input: { name: string; description: string; campaigns?: string[]; mitreTechniques?: string[] }): ThreatActor {
  const actor: ThreatActor = {
    id: `actor-${Date.now().toString(36)}-${++seq}`,
    name: input.name,
    description: input.description,
    campaigns: input.campaigns ?? [],
    mitreTechniques: input.mitreTechniques ?? [],
  };
  actors.set(actor.id, actor);
  audit("ti", "actor:added", { ok: true, detail: input.name });
  return actor;
}

export function listActors(): ThreatActor[] {
  return [...actors.values()];
}

// ---- campaigns ---------------------------------------------------------------

export function addCampaign(input: { name: string; description: string; actorIds?: string[]; iocIds?: string[] }): Campaign {
  const campaign: Campaign = {
    id: `campaign-${Date.now().toString(36)}-${++seq}`,
    name: input.name,
    description: input.description,
    actorIds: input.actorIds ?? [],
    iocIds: input.iocIds ?? [],
  };
  campaigns.set(campaign.id, campaign);
  for (const actorId of campaign.actorIds) {
    const actor = actors.get(actorId);
    if (actor) actors.set(actorId, { ...actor, campaigns: [...new Set([...actor.campaigns, campaign.id])] });
  }
  for (const iocId of campaign.iocIds) {
    const ioc = iocs.get(iocId);
    if (ioc) iocs.set(iocId, { ...ioc, relatedCampaigns: [...new Set([...ioc.relatedCampaigns, campaign.id])] });
  }
  audit("ti", "campaign:added", { ok: true, detail: `${campaign.id} actors=${campaign.actorIds.length} iocs=${campaign.iocIds.length}` });
  return campaign;
}

export function listCampaigns(): Campaign[] {
  return [...campaigns.values()];
}

export function linkIocToCampaign(iocId: string, campaignId: string): boolean {
  const ioc = iocs.get(iocId);
  if (!ioc) return false;
  const updated: Ioc = { ...ioc, relatedCampaigns: [...new Set([...ioc.relatedCampaigns, campaignId])] };
  iocs.set(iocId, updated);
  const campaign = campaigns.get(campaignId);
  if (campaign) campaigns.set(campaignId, { ...campaign, iocIds: [...new Set([...campaign.iocIds, iocId])] });
  audit("ti", "ioc:campaign-linked", { ok: true, detail: `${iocId} → ${campaignId}` });
  return true;
}

// ---- MITRE ATT&CK -------------------------------------------------------------

export interface MitreTechnique {
  id: string;
  name: string;
  tactic: string;
}

export const MITRE_ATTACK_CATALOG: MitreTechnique[] = [
  { id: "T1078", name: "Valid Accounts", tactic: "Initial Access" },
  { id: "T1059", name: "Command and Scripting Interpreter", tactic: "Execution" },
  { id: "T1071", name: "Application Layer Protocol", tactic: "Command and Control" },
  { id: "T1041", name: "Exfiltration Over C2 Channel", tactic: "Exfiltration" },
  { id: "T1566", name: "Phishing", tactic: "Initial Access" },
  { id: "T1547", name: "Boot or Logon Autostart Execution", tactic: "Persistence" },
  { id: "T1053", name: "Scheduled Task/Job", tactic: "Persistence" },
  { id: "T1136", name: "Create Account", tactic: "Persistence" },
  { id: "T1482", name: "Domain Trust Discovery", tactic: "Discovery" },
  { id: "T1555", name: "Credentials from Password Stores", tactic: "Credential Access" },
];

export function listMitreTechniques(): MitreTechnique[] {
  return [...MITRE_ATTACK_CATALOG];
}

export function mapToMitre(iocId: string, techniqueIds: string[]): boolean {
  const ioc = iocs.get(iocId);
  if (!ioc) return false;
  const valid = techniqueIds.filter((id) => MITRE_ATTACK_CATALOG.some((t) => t.id === id));
  const updated: Ioc = { ...ioc, mitreTechniques: [...new Set([...ioc.mitreTechniques, ...valid])] };
  iocs.set(iocId, updated);
  audit("ti", "ioc:mitre-mapped", { ok: true, detail: `${iocId} → ${valid.join(",")}` });
  return true;
}

// ---- source reliability / confidence -------------------------------------------

/** Confidence: blend base + reliability + enrichment signals into 0..1. */
export function confidenceOf(ioc: Ioc): number {
  const enriched = enrich(ioc);
  const scoreFactor = ioc.score / 100;
  const blend = 0.4 * ioc.confidence + 0.3 * ioc.sourceReliability + 0.3 * scoreFactor;
  if (enriched.reputationSignals.some((s) => s.startsWith("tagged:"))) return clampUnit(Math.min(0.95, blend + 0.15));
  return clampUnit(blend);
}

function reliabilityOfSource(source: string): number {
  const s = source.toLowerCase();
  if (s.includes("vt") || s.includes("virustotal") || s.includes("alienvault")) return 0.9;
  if (s.includes("feodotracker") || s.includes("abuse")) return 0.85;
  if (s.includes("feed")) return 0.7;
  if (s.includes("manual")) return 0.6;
  return 0.5;
}

function clampUnit(v: number): number {
  return Math.min(1, Math.max(0, v));
}

// ---- feeds -----------------------------------------------------------------

/** Parse a structured IOC feed (one indicator per line, optional type prefix). */
export function parseFeed(feedName: string, source: string, raw: string): Ioc[] {
  const lines = raw.split("\n").map((l) => l.trim()).filter((l) => l.length > 0 && !l.startsWith("#"));
  const entries: Ioc[] = [];
  for (const line of lines) {
    const value = line.replace(/^\[(ipv4|domain|url|filehash|email|registry)\]\s*/, "").trim();
    if (!value) continue;
    const ioc = addIoc({ value, source, tags: [feedName] });
    entries.push(ioc);
  }
  const feed: ThreatFeed = { id: feedName, name: feedName, source, entries, lastIngested: Date.now() };
  feeds.set(feedName, feed);
  audit("ti", "feed:ingested", { ok: true, detail: `${feedName} → ${entries.length} indicators` });
  return entries;
}

export function listFeeds(): ThreatFeed[] {
  return [...feeds.values()];
}

// ---- reports ---------------------------------------------------------------

/** Generate a threat intelligence report with actor, campaign, and MITRE context. */
export function generateIntelReport(filter?: { actorId?: string; minScore?: number; campaignId?: string }): string {
  const relevant = listIocs().filter((i) => {
    if (filter?.actorId && !i.relatedActors.includes(filter.actorId)) return false;
    if (filter?.campaignId && !i.relatedCampaigns.includes(filter.campaignId)) return false;
    if (filter?.minScore !== undefined && scoreIoc(i) < filter.minScore) return false;
    return true;
  });
  const lines: string[] = [
    `VYOM THREAT INTELLIGENCE REPORT`,
    `Generated: ${new Date().toISOString()}`,
    `Indicators: ${relevant.length} · Actors: ${actors.size} · Campaigns: ${campaigns.size}`,
    "",
    "TOP INDICATORS BY SCORE",
    ...relevant
      .sort((a, b) => scoreIoc(b) - scoreIoc(a))
      .slice(0, 20)
      .map(
        (i) =>
          `- ${i.value} [${i.type}] score=${scoreIoc(i)} conf=${Math.round(i.confidence * 100)}% rel=${Math.round(i.sourceReliability * 100)}% source=${i.source} actors=${i.relatedActors.join(",") || "none"} campaigns=${i.relatedCampaigns.join(",") || "none"}`
      ),
    "",
    "MITRE ATT&CK MAPPINGS",
    ...MITRE_ATTACK_CATALOG.filter((t) => relevant.some((i) => i.mitreTechniques.includes(t.id))).map(
      (t) => `- ${t.id} ${t.name} (${t.tactic}) → ${relevant.filter((i) => i.mitreTechniques.includes(t.id)).map((i) => i.value).join(", ")}`
    ),
    "",
    "ACTORS",
    ...[...actors.values()].map((a) => `- ${a.name} campaigns=${a.campaigns.join(",") || "none"} mitre=${a.mitreTechniques.join(",") || "none"}`),
    "",
    "CAMPAIGNS",
    ...[...campaigns.values()].map(
      (c) => `- ${c.name} actors=${c.actorIds.length} iocs=${c.iocIds.length} — ${c.description}`
    ),
  ];
  audit("ti", "report:generate", { ok: true, detail: `${relevant.length} iocs` });
  return lines.join("\n");
}

function baseScore(source: string): number {
  if (/feed/i.test(source)) return 30;
  if (/manual/i.test(source)) return 25;
  return 20;
}