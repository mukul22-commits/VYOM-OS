/* §26/§27 — Attack graph modeling + automated containment executor.
   Validates reachability/shortest-path analysis, chokepoint intersection,
   model validation errors, the containment action registry (real in-runtime
   enforcement only), containIncident() plan execution with ledger + timeline
   recording, and the honesty marker on manual contained transitions. */

import { describe, expect, it, beforeEach, afterAll } from "vitest";
import {
  buildAttackGraph,
  attackGraphReport,
  AttackGraphError,
  type AgNode,
  type AgEdge,
} from "../core/security/attack-graph";
import {
  listContainmentActions,
  executeContainmentAction,
  containIncident,
  ContainmentError,
  incidentIsContainedAutomated,
} from "../core/security/containment";
import { resetContainmentLedgerForTests, hasExecutedContainment } from "../core/security/containment-ledger";
import { createIncident, advanceIncidentStatus, getIncident, incidentTimeline } from "../core/soc/incidents";
import { lockdownStatus, requestHumanOverride, resetLockdownForTests } from "../core/security/lockdown";
import { getCloudProcessingPolicy, resetCloudProcessingPolicyForTests } from "../core/ai/privacy";

// ---- §26 attack graph ---------------------------------------------------------------

const MODEL_NODES: AgNode[] = [
  { id: "vpn", label: "Edge VPN", kind: "entry" },
  { id: "web", label: "Web server", kind: "asset", criticality: 6 },
  { id: "t1190", label: "Exploit public app", kind: "technique", technique: "T1190" },
  { id: "db", label: "Database host", kind: "asset", criticality: 9, cves: ["CVE-2024-1234"] },
  { id: "jump", label: "Jump host (chokepoint)", kind: "asset", criticality: 5 },
  { id: "vault", label: "Secrets vault", kind: "objective", criticality: 10 },
  { id: "airgapped", label: "Air-gapped backup", kind: "objective", criticality: 10 },
];

const MODEL_EDGES: AgEdge[] = [
  { from: "vpn", to: "web", via: "exposed service" },
  { from: "web", to: "t1190", via: "RCE CVE-2024-0001" },
  { from: "t1190", to: "jump", via: "credential theft" },
  { from: "jump", to: "db" },
  { from: "db", to: "vault", via: "service account" },
];

describe("attack graph modeling", () => {
  it("computes BFS depth and reachability from entries", () => {
    const a = buildAttackGraph(MODEL_NODES, MODEL_EDGES);
    expect(a.depth.get("web")).toBe(1);
    expect(a.depth.get("vault")).toBe(5);
    expect(a.reachable.has("db")).toBe(true);
    expect(a.unreachable).toEqual(["airgapped"]);
    expect(a.objectivesAtRisk).toEqual(["vault"]);
    expect(a.warnings.some((w) => w.includes("airgapped"))).toBe(true);
  });

  it("finds the shortest entry→objective path", () => {
    const a = buildAttackGraph(MODEL_NODES, MODEL_EDGES);
    expect(a.paths).toHaveLength(1);
    expect(a.paths[0].nodeIds).toEqual(["vpn", "web", "t1190", "jump", "db", "vault"]);
  });

  it("detects chokepoints shared by ALL paths to an objective", () => {
    // Two independent branches converge on jump → vault.
    const nodes: AgNode[] = [
      { id: "e1", label: "Entry A", kind: "entry" },
      { id: "e2", label: "Entry B", kind: "entry" },
      { id: "midA", label: "Mid A", kind: "asset" },
      { id: "midB", label: "Mid B", kind: "asset" },
      { id: "jump", label: "Jump host", kind: "asset" },
      { id: "crown", label: "Crown jewels", kind: "objective" },
    ];
    const edges: AgEdge[] = [
      { from: "e1", to: "midA" },
      { from: "e2", to: "midB" },
      { from: "midA", to: "jump" },
      { from: "midB", to: "jump" },
      { from: "jump", to: "crown" },
    ];
    const a = buildAttackGraph(nodes, edges);
    expect(a.chokepoints.map((c) => c.nodeId)).toEqual(["jump"]);
    expect(a.chokepoints[0].protects).toEqual(["crown"]);
  });

  it("reports no chokepoint when fully disjoint paths exist", () => {
    const nodes: AgNode[] = [
      { id: "e1", label: "Entry A", kind: "entry" },
      { id: "p1", label: "Path 1", kind: "asset" },
      { id: "p2", label: "Path 2", kind: "asset" },
      { id: "o1", label: "Obj", kind: "objective" },
    ];
    const edges: AgEdge[] = [
      { from: "e1", to: "p1" },
      { from: "e1", to: "p2" },
      { from: "p1", to: "o1" },
      { from: "p2", to: "o1" },
    ];
    const a = buildAttackGraph(nodes, edges);
    expect(a.chokepoints).toHaveLength(0);
  });

  it("survives cycles and validates the model honestly", () => {
    const cycleEdges: AgEdge[] = [...MODEL_EDGES, { from: "vault", to: "web" }];
    expect(() => buildAttackGraph(MODEL_NODES, cycleEdges)).not.toThrow();
    expect(() => buildAttackGraph(MODEL_NODES.slice(1), MODEL_EDGES)).toThrow(AttackGraphError);
    expect(() => buildAttackGraph(MODEL_NODES, [{ from: "ghost", to: "web" }])).toThrow(/unknown node 'ghost'/);
    expect(() =>
      buildAttackGraph([{ ...MODEL_NODES[0] }], [])
    ).toThrow(/at least one 'objective'/);
  });

  it("report carries the provenance disclaimer and path summary", () => {
    const report = attackGraphReport(buildAttackGraph(MODEL_NODES, MODEL_EDGES));
    expect(report).toContain("operator-declared model");
    expect(report).toContain("PATH vpn → vault");
    expect(report).toContain("CHOKEPOINTS (0)"); // single path ⇒ nothing to intersect
  });
});

// ---- §27 automated containment ------------------------------------------------------

beforeEach(() => {
  resetContainmentLedgerForTests();
  resetLockdownForTests();
  resetCloudProcessingPolicyForTests();
});

afterAll(() => {
  resetLockdownForTests();
});

describe("containment registry", () => {
  it("lists only genuinely enforceable actions with honest effects", () => {
    const actions = listContainmentActions();
    expect(actions.map((a) => a.id).sort()).toEqual(["cut-cloud-egress", "enter-lockdown", "revoke-user-sessions"]);
    for (const a of actions) expect(a.effect.length).toBeGreaterThan(20);
  });

  it("cuts cloud AI egress and reports prior consent state", () => {
    const before = getCloudProcessingPolicy();
    expect(before.allowed).toBe(false); // shipped default is deny
    const out = executeContainmentAction("cut-cloud-egress", "soc-analyst");
    expect(out.ok).toBe(true);
    expect(out.detail).toContain("already denied");
    expect(getCloudProcessingPolicy().allowed).toBe(false);
  });

  it("enters lockdown once; second execution is an explicit no-op", () => {
    const first = executeContainmentAction("enter-lockdown", "soc-analyst", { reason: "test drill" });
    expect(first.detail).toContain("lockdown armed");
    expect(lockdownStatus().state).toBe("locked");

    const second = executeContainmentAction("enter-lockdown", "soc-analyst");
    expect(second.ok).toBe(true);
    expect(second.detail).toContain("already locked");
  });

  it("requires a subject user id for session revocation", () => {
    expect(() => executeContainmentAction("revoke-user-sessions", "bot")).toThrow(ContainmentError);
  });

  it("rejects unknown action ids", () => {
    expect(() => executeContainmentAction("nuke-from-orbit" as never, "x")).toThrow(/unknown containment action/);
  });
});

describe("containIncident — sanctioned path to 'contained'", () => {
  it("executes the plan, records the ledger, and transitions the incident", () => {
    const inc = createIncident({ title: "Active intrusion" });
    advanceIncidentStatus(inc.id, "investigating");

    const updated = containIncident(
      inc.id,
      { actions: ["cut-cloud-egress"] },
      "analyst-riley"
    );

    expect(updated.status).toBe("contained");
    expect(hasExecutedContainment(inc.id)).toBe(true);
    expect(incidentIsContainedAutomated(inc.id)).toBe(true);

    const kinds = incidentTimeline(inc.id).map((t) => t.kind);
    expect(kinds.filter((k) => k === "note")).toHaveLength(1); // containment note
    const stateEntry = incidentTimeline(inc.id).find((t) => t.kind === "state" && t.detail.includes("automated plan"));
    expect(stateEntry?.detail).toContain("cut-cloud-egress");
  });

  it("refuses an empty plan and refuses invalid transitions", () => {
    const inc = createIncident({ title: "Fresh" }); // status open
    expect(() => containIncident(inc.id, { actions: [] }, "op")).toThrow(/empty containment plan/);
    // open → contained is not a legal transition
    expect(() => containIncident(inc.id, { actions: ["enter-lockdown"] }, "op")).toThrow(/cannot transition/);
    // lockdown must NOT have been executed by the failed attempt
    expect(lockdownStatus().state).toBe("normal");
    expect(hasExecutedContainment(inc.id)).toBe(false);
    expect(getIncident(inc.id)!.status).toBe("open");
  });

  it("labels manual contained transitions that skip automation", () => {
    const inc = createIncident({ title: "Manual flow" });
    advanceIncidentStatus(inc.id, "investigating");
    const updated = advanceIncidentStatus(inc.id, "contained", "human-analyst")!;
    const entry = incidentTimeline(updated.id).filter((t) => t.kind === "state").at(-1)!;
    expect(entry.detail).toContain("→ contained");
    expect(entry.detail).toContain("(no automated containment executed");
    expect(hasExecutedContainment(updated.id)).toBe(false);
  });

  it("lockdown via containment requires human override to exit", () => {
    const inc = createIncident({ title: "Full lockdown drill" });
    advanceIncidentStatus(inc.id, "investigating");
    containIncident(inc.id, { actions: ["enter-lockdown"] }, "ir-lead");
    expect(lockdownStatus().state).toBe("locked");
    expect(requestHumanOverride("wrong-token", "attacker")).toBe(false);
    expect(requestHumanOverride("HUMAN-OVERRIDE", "admin")).toBe(true);
    expect(lockdownStatus().state).toBe("normal");
  });
});
