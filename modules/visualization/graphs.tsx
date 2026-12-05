"use client";

/* Shared SVG views for the SOC command center — attack timeline, relationship
   graphs, IOC/incident/campaign graphs, threat heatmap, case timeline. These
   render the deterministic data from core/visualization; every item carries a
   provenance badge so LIVE vs SIMULATED vs LAB vs HISTORICAL vs UNKNOWN is
   always explicit. */

import type { GraphData, TimelineEvent, HeatmapCell } from "@/core/visualization";
import { provenanceLabel } from "@/core/security/provenance";

export function ProvenanceBadge({ p }: { p: string }) {
  const label = provenanceLabel(p as "live");
  const tone = p === "live" ? "prov-live" : p === "simulated" ? "prov-sim" : p === "lab" ? "prov-lab" : p === "historical" ? "prov-hist" : "prov-unknown";
  return <span className={`provenance-badge ${tone}`}>{label}</span>;
}

const KIND_COLORS: Record<string, string> = {
  alert: "#ff6b6b",
  incident: "#ffb347",
  ioc: "#4dd7ff",
  actor: "#c9d6ff",
  campaign: "#b57bff",
  evidence: "#7ee787",
  finding: "#ffd43b",
  case: "#aee3ff",
  default: "#8892b0",
};

const SEVERITY_COLORS: Record<string, string> = {
  critical: "#ff3333",
  high: "#ff6b6b",
  medium: "#ffb347",
  low: "#ffd43b",
};

export function GraphView({ data, width = 460, height = 300 }: { data: GraphData; width?: number; height?: number }) {
  const nodes = data.nodes;
  if (nodes.length === 0) return <div className="personal-line dim">No entities to graph.</div>;
  const cx = width / 2;
  const cy = height / 2;
  const radius = Math.min(cx, cy) - 46;
  const positions = new Map<string, { x: number; y: number }>();
  nodes.forEach((n, i) => {
    const angle = (i / nodes.length) * Math.PI * 2 - Math.PI / 2;
    positions.set(n.id, { x: cx + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius });
  });

  return (
    <svg className="graph-view" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="relationship graph">
      {data.edges.map((e) => {
        const s = positions.get(e.source);
        const t = positions.get(e.target);
        if (!s || !t) return null;
        return (
          <line key={e.id} x1={s.x} y1={s.y} x2={t.x} y2={t.y} stroke="#3b4261" strokeWidth={1} strokeDasharray={e.kind === "derived" ? "4 3" : undefined} />
        );
      })}
      {nodes.map((n) => {
        const p = positions.get(n.id)!;
        const fill = n.severity && SEVERITY_COLORS[n.severity] ? SEVERITY_COLORS[n.severity] : KIND_COLORS[n.kind] ?? KIND_COLORS.default;
        return (
          <g key={n.id}>
            <circle cx={p.x} cy={p.y} r={13} fill={fill} fillOpacity={0.18} stroke={fill} strokeWidth={1.5} />
            <text x={p.x} y={p.y + 4} textAnchor="middle" fontSize={9} fill={fill}>
              {n.label.length > 18 ? `${n.label.slice(0, 17)}…` : n.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export function TimelineView({ events, width = 460 }: { events: TimelineEvent[]; width?: number }) {
  if (events.length === 0) return <div className="personal-line dim">No timeline events.</div>;
  const rowH = 26;
  const height = Math.max(120, events.length * rowH + 20);
  return (
    <svg className="graph-view" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="timeline">
      <line x1={30} y1={8} x2={30} y2={height - 12} stroke="#3b4261" strokeWidth={2} />
      {events.map((e, i) => {
        const y = 16 + i * rowH;
        const color = e.severity && SEVERITY_COLORS[e.severity] ? SEVERITY_COLORS[e.severity] : "#8892b0";
        return (
          <g key={i}>
            <circle cx={30} cy={y - 4} r={4} fill={color} />
            <text x={42} y={y} fontSize={10} fill="#c9d6ff">
              {new Date(e.at).toISOString().slice(11, 19)}
            </text>
            <text x={110} y={y} fontSize={10} fill="#e6e9f5">
              {e.label.length > 64 ? `${e.label.slice(0, 63)}…` : e.label}
            </text>
            <foreignObject x={width - 84} y={y - 10} width={80} height={18}>
              <div className="prov-inline">
                <ProvenanceBadge p={e.provenance} />
              </div>
            </foreignObject>
          </g>
        );
      })}
    </svg>
  );
}

export function HeatmapView({ cells, width = 460 }: { cells: HeatmapCell[]; width?: number }) {
  const rows = [...new Set(cells.map((c) => c.row))];
  const cols = [...new Set(cells.map((c) => c.col))];
  const cell = 52;
  const height = rows.length * cell + 30;
  const intensity = (count: number) => (count === 0 ? "#141824" : count >= 8 ? "#ff3333" : count >= 4 ? "#ff6b6b" : count >= 2 ? "#ffb347" : "#5b6178");
  return (
    <svg className="graph-view" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="threat heatmap">
      <text x={0} y={12} fontSize={10} fill="#8892b0">severity →</text>
      {cols.map((c, ci) => (
        <text key={c} x={60 + ci * cell + cell / 2} y={26} fontSize={9} textAnchor="middle" fill="#8892b0">
          {c.toUpperCase()}
        </text>
      ))}
      {rows.map((r, ri) => {
        const y = 34 + ri * cell;
        return (
          <g key={r}>
            <text x={0} y={y + cell / 2 + 3} fontSize={9} fill="#8892b0">
              {r}
            </text>
            {cols.map((c, ci) => {
              const count = cells.find((cell) => cell.row === r && cell.col === c)?.count ?? 0;
              const x = 60 + ci * cell;
              return (
                <rect key={`${r}-${c}`} x={x} y={y} width={cell - 6} height={cell - 6} rx={4} fill={intensity(count)}>
                  <title>{`${r} / ${c}: ${count}`}</title>
                </rect>
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}