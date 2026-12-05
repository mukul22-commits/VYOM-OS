/* 3D cybersecurity visualization builders. Pure functions that convert SOC /
   threat data into scene-graph-ready geometry descriptions (positions, links,
   bands) that a Three.js layer renders directly. Deterministic (seeded PRNG)
   so layouts are stable and unit-testable without a GPU.

   Concepts implemented:
   - SOC event particle field        → socEventField
   - attack graph in 3D              → attackGraph3d (concentric rings by depth)
   - threat relationship arcs        → threatArcs
   - incident timeline helix         → incidentHelix
   - network topology layers         → networkTopology
   - evidence constellation          → evidenceConstellation */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Point3 {
  position: Vec3;
  id: string;
  band: number; // renderer maps band → color/size
  meta?: Record<string, string | number>;
}

export interface Link3 {
  from: Vec3;
  to: Vec3;
  aId: string;
  bId: string;
  strength?: number;
}

/** mulberry32 — small deterministic PRNG. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- SOC event particle field ---------------------------------------------------

/**
 * Events spiral outward by time (angle) and stack vertically by severity
 * (band 0=info … 3=critical). Critical events sit at eye level, front and
 * center of the operator's view.
 */
export function socEventField(events: { id: string; ts: number; severity: number }[]): { points: Point3[] } {
  const sorted = [...events].sort((a, b) => a.ts - b.ts);
  if (sorted.length === 0) return { points: [] };
  const t0 = sorted[0].ts;
  const span = Math.max(1, sorted[sorted.length - 1].ts - t0);
  const points = sorted.map((e) => {
    const t = (e.ts - t0) / span;
    const angle = t * Math.PI * 6;
    const radius = 0.8 + t * 3.2;
    const severity = Math.max(0, Math.min(3, e.severity));
    return {
      id: e.id,
      band: severity,
      position: {
        x: Math.cos(angle) * radius,
        y: 0.5 + severity * 0.55 + Math.sin(angle * 2) * 0.05,
        z: Math.sin(angle) * radius,
      },
      meta: { ts: e.ts },
    };
  });
  return { points };
}

// ---- attack graph -----------------------------------------------------------------

export interface AttackGraphNode {
  id: string;
  label: string;
  kind: "entry" | "technique" | "asset" | "objective";
}
export interface AttackGraphEdge {
  from: string;
  to: string;
}

/**
 * Places nodes on concentric rings by BFS depth from entry nodes — the
 * classic "kill chain rings" layout. Entry nodes at center, objective ring
 * outermost.
 */
export function attackGraph3d(nodes: AttackGraphNode[], edges: AttackGraphEdge[], seed = 7): { points: Point3[]; links: Link3[] } {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const depth = new Map<string, number>();
  const queue: string[] = [];
  for (const n of nodes) {
    if (n.kind === "entry") {
      depth.set(n.id, 0);
      queue.push(n.id);
    }
  }
  const adjacency = new Map<string, string[]>();
  for (const e of edges) adjacency.set(e.from, [...(adjacency.get(e.from) ?? []), e.to]);
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head];
    for (const next of adjacency.get(cur) ?? []) {
      if (!depth.has(next)) {
        depth.set(next, depth.get(cur)! + 1);
        queue.push(next);
      }
    }
  }
  // unreachable nodes go to the outermost ring
  const maxDepth = Math.max(0, ...depth.values());
  for (const n of nodes) if (!depth.has(n.id)) depth.set(n.id, maxDepth + 1);

  const rand = seededRandom(seed);
  const ringGroups = new Map<number, string[]>();
  for (const n of nodes) {
    const d = depth.get(n.id)!;
    ringGroups.set(d, [...(ringGroups.get(d) ?? []), n.id]);
  }

  const points: Point3[] = [];
  for (const [d, ids] of [...ringGroups.entries()].sort((a, b) => a[0] - b[0])) {
    const radius = d === 0 ? 0 : 1.2 + d * 1.1;
    ids.forEach((nodeId, i) => {
      const angle = (i / Math.max(1, ids.length)) * Math.PI * 2 + rand() * 0.35;
      points.push({
        id: nodeId,
        band: byId.get(nodeId)?.kind === "objective" ? 3 : d === 0 ? 2 : 1,
        position: { x: Math.cos(angle) * radius, y: (rand() - 0.5) * 0.4, z: Math.sin(angle) * radius },
        meta: { depth: d, label: byId.get(nodeId)?.label ?? nodeId },
      });
    });
  }

  const posById = new Map(points.map((p) => [p.id, p.position]));
  const links = edges
    .filter((e) => posById.has(e.from) && posById.has(e.to))
    .map((e) => ({ from: posById.get(e.from)!, to: posById.get(e.to)!, aId: e.from, bId: e.to }));
  return { points, links };
}

// ---- threat relationship arcs --------------------------------------------------------

/**
 * Entities are laid out on a grid plane; relationships become raised arcs.
 * Arc height encodes relationship strength.
 */
export function threatArcs(entities: { id: string; label: string }[], relations: { from: string; to: string; strength?: number }[]): { anchors: Point3[]; arcs: { from: Vec3; to: Vec3; apex: Vec3; aId: string; bId: string; strength: number }[] } {
  const cols = Math.ceil(Math.sqrt(Math.max(1, entities.length)));
  const rand = seededRandom(11);
  const anchors: Point3[] = entities.map((e, i) => ({
    id: e.id,
    band: 1,
    position: { x: ((i % cols) - (cols - 1) / 2) * 1.4, y: 0, z: (Math.floor(i / cols) - Math.floor((entities.length - 1) / cols) / 2) * 1.4 + (rand() - 0.5) * 0.1 },
    meta: { label: e.label },
  }));
  const posById = new Map(anchors.map((a) => [a.id, a.position]));
  const arcs = relations
    .filter((r) => posById.has(r.from) && posById.has(r.to))
    .map((r) => {
      const from = posById.get(r.from)!;
      const to = posById.get(r.to)!;
      const strength = r.strength ?? 0.5;
      const apex = { x: (from.x + to.x) / 2, y: 0.6 + strength * 1.4, z: (from.z + to.z) / 2 };
      return { from, to, apex, aId: r.from, bId: r.to, strength };
    });
  return { anchors, arcs };
}

// ---- incident timeline helix ------------------------------------------------------------

/** Incidents wind up a helix: time → angle+height, status → radius offset. */
export function incidentHelix(incidents: { id: string; title: string; openedAt: number; open: boolean }[]): { points: Point3[] } {
  const sorted = [...incidents].sort((a, b) => a.openedAt - b.openedAt);
  if (sorted.length === 0) return { points: [] };
  const t0 = sorted[0].openedAt;
  const span = Math.max(1, sorted[sorted.length - 1].openedAt - t0);
  const points = sorted.map((inc, i) => {
    const t = (inc.openedAt - t0) / span;
    const angle = t * Math.PI * 4;
    const radius = inc.open ? 1.9 : 1.3;
    return {
      id: inc.id,
      band: inc.open ? 3 : 1,
      position: { x: Math.cos(angle) * radius, y: 0.2 + t * 2.4 + i * 0.001, z: Math.sin(angle) * radius },
      meta: { title: inc.title },
    };
  });
  return { points };
}

// ---- network topology ---------------------------------------------------------------------

export interface TopologyTier {
  name: string;
  nodes: { id: string; label: string }[];
}

/** Tiers stack horizontally in Y (internet → DMZ → core → OT…); nodes fan out per layer. */
export function networkTopology(tiers: TopologyTier[], seed = 3): { points: Point3[]; links: Link3[] } {
  const rand = seededRandom(seed);
  const points: Point3[] = [];
  tiers.forEach((tier, ti) => {
    const y = ((tiers.length - 1) / 2 - ti) * 1.1;
    tier.nodes.forEach((node, ni) => {
      const spread = Math.max(1, tier.nodes.length);
      points.push({
        id: node.id,
        band: ti === 0 ? 0 : ti === tiers.length - 1 ? 3 : 1,
        position: { x: (ni - (spread - 1) / 2) * 1.2, y: y + (rand() - 0.5) * 0.08, z: (rand() - 0.5) * 0.6 },
        meta: { tier: tier.name, label: node.label },
      });
    });
  });
  const posById = new Map(points.map((p) => [p.id, p.position]));
  const links: Link3[] = [];
  for (let t = 0; t < tiers.length - 1; t++) {
    for (const upper of tiers[t].nodes) {
      for (const lower of tiers[t + 1].nodes) {
        if (posById.has(upper.id) && posById.has(lower.id) && rand() > 0.45) {
          links.push({ from: posById.get(upper.id)!, to: posById.get(lower.id)!, aId: upper.id, bId: lower.id, strength: 0.4 });
        }
      }
    }
  }
  return { points, links };
}

// ---- evidence constellation --------------------------------------------------------------------

/** Evidence items form a constellation; links draw direct relationships between artifacts. */
export function evidenceConstellation(evidence: { id: string; label: string; kind: string }[], links: { from: string; to: string }[], seed = 21): { points: Point3[]; links: Link3[] } {
  const rand = seededRandom(seed);
  const points: Point3[] = evidence.map((e) => ({
    id: e.id,
    band: e.kind === "hash-verified" ? 2 : 1,
    position: { x: (rand() - 0.5) * 4, y: (rand() - 0.5) * 2.4, z: (rand() - 0.5) * 4 },
    meta: { label: e.label, kind: e.kind },
  }));
  const posById = new Map(points.map((p) => [p.id, p.position]));
  const edges: Link3[] = links
    .filter((l) => posById.has(l.from) && posById.has(l.to))
    .map((l) => ({ from: posById.get(l.from)!, to: posById.get(l.to)!, aId: l.from, bId: l.to }));
  return { points, links: edges };
}