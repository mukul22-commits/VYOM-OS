/* §26 — Attack graph modeling.
   Operator-supplied model of hosts/assets, exploitable techniques, and trust
   edges. Answers the defensive questions:
     - which assets are reachable from which entry points, at what depth?
     - what are the shortest attack paths to crown-jewel objectives?
     - which nodes are CHOKEPOINTS (present on every path to an objective)
       and therefore the highest-leverage mitigations?

   Honesty rules, consistent with the rest of VYOM:
     - this is a MODELING tool over operator-declared data — it discovers
       nothing about real networks by itself
     - chokepoint detection is path-intersection over declared shortest paths
       (a practical approximation of articulation points, labeled as such)
     - every report carries a provenance disclaimer

   Output node kinds deliberately match core/xr/dataviz.ts so the analysis can
   be rendered with attackGraph3d() without adaptation. */

export type AgNodeKind = "entry" | "technique" | "asset" | "objective";

export interface AgNode {
  id: string;
  label: string;
  kind: AgNodeKind;
  /** ATT&CK-style technique id when kind === "technique", e.g. "T1190". */
  technique?: string;
  cves?: string[];
  /** Business value 0..10 for assets/objectives (defensive prioritization). */
  criticality?: number;
}

export interface AgEdge {
  from: string;
  to: string;
  /** How the step is achieved, e.g. "unpatched CVE-2024-1234". */
  via?: string;
}

export interface AttackPath {
  objectiveId: string;
  entryId: string;
  /** Node ids from entry to objective inclusive. */
  nodeIds: string[];
}

export interface Chokepoint {
  nodeId: string;
  protects: string[];
}

export interface AttackGraphAnalysis {
  nodes: Map<string, AgNode>;
  edges: AgEdge[];
  /** BFS depth per reachable node from its nearest entry. */
  depth: Map<string, number>;
  /** Every node reachable from at least one entry (entries included). */
  reachable: Set<string>;
  unreachable: string[];
  /** Shortest entry→objective path per (entry, objective) pair that has one. */
  paths: AttackPath[];
  objectivesAtRisk: string[];
  chokepoints: Chokepoint[];
  warnings: string[];
}

export class AttackGraphError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AttackGraphError";
  }
}

/** Validate + analyze a declared model. Deterministic and pure. */
export function buildAttackGraph(nodesIn: AgNode[], edgesIn: AgEdge[]): AttackGraphAnalysis {
  const warnings: string[] = [];
  const nodes = new Map<string, AgNode>();
  for (const n of nodesIn) {
    if (nodes.has(n.id)) throw new AttackGraphError(`duplicate node id '${n.id}'`);
    if (n.kind === "technique" && !n.technique) warnings.push(`technique node '${n.id}' has no technique id`);
    if ((n.kind === "asset" || n.kind === "objective") && (n.criticality ?? 0) > 10) {
      throw new AttackGraphError(`node '${n.id}' criticality must be ≤ 10`);
    }
    nodes.set(n.id, { ...n });
  }

  const entries = [...nodes.values()].filter((n) => n.kind === "entry");
  const objectives = [...nodes.values()].filter((n) => n.kind === "objective");
  if (!entries.length) throw new AttackGraphError("model needs at least one 'entry' node");
  if (!objectives.length) throw new AttackGraphError("model needs at least one 'objective' node");

  // Adjacency with edge validation.
  const adjacency = new Map<string, AgEdge[]>();
  for (const e of edgesIn) {
    if (!nodes.has(e.from)) throw new AttackGraphError(`edge references unknown node '${e.from}'`);
    if (!nodes.has(e.to)) throw new AttackGraphError(`edge references unknown node '${e.to}'`);
    adjacency.set(e.from, [...(adjacency.get(e.from) ?? []), e]);
  }

  // Per-entry BFS (cycle-safe): each entry gets its own parent tree so that
  // entries sharing downstream nodes still yield genuinely distinct
  // shortest-path candidates.
  const depth = new Map<string, number>();
  const parentsByEntry = new Map<string, Map<string, string>>();
  const queue: string[] = [];
  for (const en of entries) {
    const localDepth = new Map<string, number>([[en.id, 0]]);
    const parent = new Map<string, string>();
    const q: string[] = [en.id];
    for (let head = 0; head < q.length; head++) {
      const cur = q[head];
      for (const edge of adjacency.get(cur) ?? []) {
        if (!localDepth.has(edge.to)) {
          localDepth.set(edge.to, localDepth.get(cur)! + 1);
          parent.set(edge.to, cur);
          q.push(edge.to);
        }
      }
    }
    parentsByEntry.set(en.id, parent);
    for (const [id, d] of localDepth) {
      const known = depth.get(id);
      if (known === undefined || d < known) depth.set(id, d);
    }
    queue.length = 0;
  }

  const reachable = new Set(depth.keys());
  const unreachable = [...nodes.keys()].filter((id) => !reachable.has(id));
  for (const obj of objectives) {
    if (!reachable.has(obj.id)) warnings.push(`objective '${obj.id}' is NOT reachable in this model`);
  }

  // Shortest path per (entry, objective), reconstructed from that entry's
  // own parent tree; ties resolved by first-come order.
  const paths: AttackPath[] = [];
  for (const en of entries) {
    const parent = parentsByEntry.get(en.id)!;
    for (const obj of objectives) {
      const chain = walkParents(obj.id, en.id, parent);
      if (chain) upsertPath(paths, en.id, obj.id, chain);
    }
  }

  // Chokepoints: nodes on EVERY declared shortest path to an objective,
  // excluding the entry itself and the objective itself.
  const chokepoints: Chokepoint[] = [];
  for (const obj of objectives) {
    const objPaths = paths.filter((p) => p.objectiveId === obj.id);
    if (!objPaths.length || objPaths.length === 1) continue; // single path ⇒ nothing to intersect meaningfully
    const [first, ...rest] = objPaths.map((p) => new Set(p.nodeIds.slice(1, -1)));
    const shared = [...first].filter((id) => rest.every((set) => set.has(id)));
    for (const nodeId of shared.sort()) {
      const existing = chokepoints.find((c) => c.nodeId === nodeId);
      if (existing) existing.protects.push(obj.id);
      else chokepoints.push({ nodeId, protects: [obj.id] });
    }
  }

  const analysis: AttackGraphAnalysis = {
    nodes,
    edges: edgesIn.map((e) => ({ ...e })),
    depth,
    reachable,
    unreachable,
    paths,
    objectivesAtRisk: objectives.filter((o) => reachable.has(o.id)).map((o) => o.id),
    chokepoints,
    warnings,
  };
  return analysis;
}

function walkParents(objectiveId: string, entryId: string, parent: Map<string, string>): string[] | null {
  const chain = [objectiveId];
  let cur = objectiveId;
  while (cur !== entryId) {
    const p = parent.get(cur);
    if (p === undefined) return null; // objective not descended from this entry
    chain.unshift(p);
    cur = p;
    if (chain.length > parent.size + 2) return null; // paranoia bound
  }
  return chain;
}

function upsertPath(paths: AttackPath[], entryId: string, objectiveId: string, nodeIds: string[]): void {
  const i = paths.findIndex((p) => p.entryId === entryId && p.objectiveId === objectiveId);
  if (i >= 0) paths[i] = { objectiveId, entryId, nodeIds };
  else paths.push({ objectiveId, entryId, nodeIds });
}

/** Plain-text report with mandatory provenance disclaimer. */
export function attackGraphReport(a: AttackGraphAnalysis): string {
  const lines: string[] = [
    "VYOM ATTACK GRAPH ANALYSIS",
    "PROVENANCE: operator-declared model — analytical aid over supplied data, not a network discovery result.",
    "",
    `NODES ${a.nodes.size} · EDGES ${a.edges.length} · REACHABLE ${a.reachable.size} · UNREACHABLE ${a.unreachable.length}`,
    `OBJECTIVES AT RISK (${a.objectivesAtRisk.length}): ${a.objectivesAtRisk.join(", ") || "none"}`,
    "",
  ];
  for (const p of a.paths) {
    const labels = p.nodeIds.map((id) => a.nodes.get(id)?.label ?? id);
    lines.push(`PATH ${p.entryId} → ${p.objectiveId} (length ${p.nodeIds.length - 1}): ${labels.join(" → ")}`);
  }
  if (!a.paths.length) lines.push("PATHS: none — no objective reachable from any entry.");
  lines.push("");
  lines.push(`CHOKEPOINTS (${a.chokepoints.length}):`);
  for (const c of a.chokepoints) {
    const n = a.nodes.get(c.nodeId)!;
    lines.push(`- ${c.nodeId} (${n.label}) protects ${c.protects.join(", ")}${n.cves?.length ? ` cves=${n.cves.join(",")}` : ""}`);
  }
  if (a.warnings.length) {
    lines.push("", "WARNINGS:");
    for (const w of a.warnings) lines.push(`! ${w}`);
  }
  return lines.join("\n");
}
