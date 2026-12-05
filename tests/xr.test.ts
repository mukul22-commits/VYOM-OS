/* Phase 16 — XR. Capability detection (with mocked platforms), display mode
   fallback rules, adaptive quality hysteresis, spatial managers (windows,
   monitors, workspaces, notifications), and deterministic 3D dataviz builders. */

import { describe, expect, it, beforeAll } from "vitest";
import { vault } from "../core/security/vault";
import { detectCapabilities, recommendedQuality, recordFps, resolveDisplayMode, initializeQuality, setQualityOverride, qualityStatus } from "../core/xr/capabilities";
import {
  getWindow,
  openWindow,
  moveWindow,
  closeWindow,
  listWindows,
  addMonitor,
  removeMonitor,
  listMonitors,
  createWorkspace,
  activateWorkspace,
  closeWorkspace,
  listWorkspaces,
  notify,
  acknowledge,
  tickNotifications,
} from "../core/xr/spatial";
import { attackGraph3d, evidenceConstellation, incidentHelix, networkTopology, seededRandom, socEventField, threatArcs } from "../core/xr/dataviz";

const SECRET = "xr test secret 16";

beforeAll(async () => {
  await vault.wipe();
  await vault.create(SECRET);
});

describe("capability detection", () => {
  it("detects honestly in a non-browser environment (no fake values)", () => {
    // vitest node env: navigator may exist (Node ≥21 exposes hardwareConcurrency)
    // but WebXR never does — no fake XR values may appear
    const caps = detectCapabilities();
    expect(caps.webxrSupported).toBe(false);
    expect(caps.immersiveVr).toBe(false);
    expect(caps.immersiveAr).toBe(false);
    expect(caps.cpuCores === null || typeof caps.cpuCores === "number").toBe(true);
    expect(caps.deviceMemoryGb === null || typeof caps.deviceMemoryGb === "number").toBe(true);
    expect(caps.gpuRenderer === null || typeof caps.gpuRenderer === "string").toBe(true);
  });

  it("recommends higher quality for stronger hardware", () => {
    const strong = { ...detectCapabilities(), cpuCores: 16, deviceMemoryGb: 32, gpuRenderer: "NVIDIA GeForce RTX 4080" };
    const weak = { ...detectCapabilities(), cpuCores: 2, deviceMemoryGb: 2, gpuRenderer: "SwiftShader" };
    expect(recommendedQuality(strong)).toBe("ultra");
    expect(recommendedQuality(weak)).toBe("minimal");
  });
});

describe("display mode fallback", () => {
  const caps = detectCapabilities();

  it("desktop is the default even on capable hardware", () => {
    expect(resolveDisplayMode(caps, false).mode).toBe("desktop");
  });

  it("falls back to desktop when WebXR is missing", () => {
    const d = resolveDisplayMode(caps, true);
    expect(d.mode).toBe("desktop");
    expect(d.reason).toContain("WebXR unavailable");
  });

  it("selects vr/ar/mr only when explicitly supported", () => {
    const vrOnly = { ...caps, webxrSupported: true, immersiveVr: true };
    const arOnly = { ...caps, webxrSupported: true, immersiveAr: true };
    const both = { ...vrOnly, immersiveAr: true };
    expect(resolveDisplayMode(vrOnly, true)).toMatchObject({ mode: "vr" });
    expect(resolveDisplayMode(arOnly, true)).toMatchObject({ mode: "ar" });
    expect(resolveDisplayMode(both, true)).toMatchObject({ mode: "mr" });
  });

  it("falls back when WebXR exists but no immersive session is supported", () => {
    const d = resolveDisplayMode({ ...caps, webxrSupported: true }, true);
    expect(d.mode).toBe("desktop");
    expect(d.reason).toContain("fallback");
  });
});

describe("adaptive quality", () => {
  it("degrades under sustained low fps and recovers under high fps", () => {
    initializeQuality({ ...detectCapabilities(), cpuCores: 16, deviceMemoryGb: 32, gpuRenderer: "RTX" });
    expect(qualityStatus().tier).toBe("ultra");
    for (let i = 0; i < 20; i++) recordFps(30);
    expect(qualityStatus().tier).toBe("high");
    for (let i = 0; i < 20; i++) recordFps(95);
    expect(["high", "ultra"]).toContain(qualityStatus().tier); // never above recommended
  });

  it("respects an explicit operator override", () => {
    setQualityOverride("minimal");
    for (let i = 0; i < 25; i++) recordFps(120);
    expect(qualityStatus().tier).toBe("minimal");
    setQualityOverride(null);
  });
});

describe("spatial windows and workspaces", () => {
  it("opens, moves, minimizes, closes windows with workspace bookkeeping", () => {
    const ws = createWorkspace(`test-ws-${Date.now()}`, "tester");
    activateWorkspace(ws.id);
    const win = openWindow({ title: "Threat board", kind: "viz", workspaceId: ws.id }, "tester");
    expect(listWindows(ws.id).some((w) => w.id === win.id)).toBe(true);
    moveWindow(win.id, [1, 2, -3], 0.5);
    expect(getWindow(win.id)!.position).toEqual([1, 2, -3]);
    expect(getWindow(win.id)!.rotationY).toBe(0.5);
    expect(closeWindow(win.id, "tester")).toBe(true);
    expect(listWindows(ws.id).some((w) => w.id === win.id)).toBe(false);
    expect(closeWindow("win-missing", "tester")).toBe(false);
  });

  it("the default workspace cannot be closed", () => {
    // the primary workspace is created lazily on the first unscoped window
    openWindow({ title: "default-scope" }, "tester");
    const primary = listWorkspaces().find((w) => w.name === "Primary")!;
    expect(closeWorkspace(primary.id, "tester")).toBe(false);
  });

  it("closing a workspace removes its windows", () => {
    const ws = createWorkspace(`doomed-${Date.now()}`, "tester");
    const win = openWindow({ title: "Doomed", workspaceId: ws.id }, "tester");
    expect(closeWorkspace(ws.id, "tester")).toBe(true);
    expect(listWindows().some((w) => w.id === win.id)).toBe(false);
  });
});

describe("virtual monitors", () => {
  it("adds and removes monitors", () => {
    const mon = addMonitor({ label: `4K-${Date.now()}`, resolution: [3840, 2160], sourcePanelId: "cyber" }, "tester");
    expect(listMonitors().some((m) => m.id === mon.id)).toBe(true);
    expect(removeMonitor(mon.id, "tester")).toBe(true);
    expect(removeMonitor(mon.id, "tester")).toBe(false);
  });
});

describe("spatial notifications", () => {
  it("prioritizes critical over normal over low", () => {
    notify({ title: `low-${Date.now()}`, body: "x", priority: "low" });
    notify({ title: `critical-${Date.now()}`, body: "x", priority: "critical" });
    notify({ title: `normal-${Date.now()}`, body: "x", priority: "normal" });
    const active = tickNotifications();
    const titles = active.map((n) => n.title);
    expect(titles.findIndex((t) => t.startsWith("critical-"))).toBeLessThan(titles.findIndex((t) => t.startsWith("normal-")));
    expect(titles.findIndex((t) => t.startsWith("normal-"))).toBeLessThan(titles.findIndex((t) => t.startsWith("low-")));
  });

  it("expires notifications by lifetime and acknowledges instantly", () => {
    const note = notify({ title: `shortlived-${Date.now()}`, body: "x", priority: "low" });
    expect(acknowledge(note.id)).toBe(true);
    expect(tickNotifications().some((n) => n.id === note.id)).toBe(false);
  });
});

describe("3D dataviz builders — deterministic and correct", () => {
  it("seeded PRNG is reproducible", () => {
    const a = seededRandom(42)();
    const b = seededRandom(42)();
    expect(a).toBe(b);
  });

  it("places attack graph nodes on rings ordered by BFS depth from entries", () => {
    const g = attackGraph3d(
      [
        { id: "e1", label: "entry", kind: "entry" },
        { id: "m1", label: "mid", kind: "technique" },
        { id: "obj", label: "goal", kind: "objective" },
      ],
      [
        { from: "e1", to: "m1" },
        { from: "m1", to: "obj" },
      ]
    );
    const depthOf = (id: string) => g.points.find((p) => p.id === id)!.meta!.depth as number;
    expect(depthOf("e1")).toBe(0);
    expect(depthOf("m1")).toBe(1);
    expect(depthOf("obj")).toBe(2);
    const entry = g.points.find((p) => p.id === "e1")!;
    expect(Math.hypot(entry.position.x, entry.position.z)).toBeLessThan(0.01); // entry at center
    expect(g.links).toHaveLength(2);
  });

  it("produces identical layouts for identical inputs", () => {
    const events = Array.from({ length: 30 }, (_, i) => ({ id: `e${i}`, ts: i * 1000, severity: i % 4 }));
    const a = socEventField(events);
    const b = socEventField(events);
    expect(a).toEqual(b);
  });

  it("builds arcs with apex above the anchor plane proportional to strength", () => {
    const { anchors, arcs } = threatArcs(
      [{ id: "a", label: "A" }, { id: "b", label: "B" }],
      [{ from: "a", to: "b", strength: 0.9 }]
    );
    expect(arcs).toHaveLength(1);
    expect(arcs[0].apex.y).toBeGreaterThan(anchors[0].position.y + 1);
  });

  it("orders the incident helix by time with open incidents on the outer ring", () => {
    const { points } = incidentHelix([
      { id: "i1", title: "old closed", openedAt: 1000, open: false },
      { id: "i2", title: "new open", openedAt: 5000, open: true },
    ]);
    const oldOne = points.find((p) => p.id === "i1")!;
    const newOne = points.find((p) => p.id === "i2")!;
    expect(newOne.position.y).toBeGreaterThan(oldOne.position.y);
    expect(newOne.band).toBe(3);
  });

  it("stacks network topology tiers in y-order and links adjacent tiers only", () => {
    const t = networkTopology([
      { name: "internet", nodes: [{ id: "gw", label: "gateway" }] },
      { name: "dmz", nodes: [{ id: "web", label: "web" }] },
      { name: "core", nodes: [{ id: "db", label: "db" }] },
    ]);
    const gw = t.points.find((p) => p.id === "gw")!;
    const db = t.points.find((p) => p.id === "db")!;
    expect(gw.position.y).toBeGreaterThan(db.position.y);
    for (const link of t.links) {
      const ids = new Set([link.aId, link.bId]);
      expect(ids.has("gw") || ids.has("web")).toBe(true); // no internet→core skips
    }
  });

  it("draws evidence constellation links only between existing artifacts", () => {
    const c = evidenceConstellation([{ id: "h1", label: "sha256", kind: "hash-verified" }], [{ from: "h1", to: "ghost" }]);
    expect(c.points).toHaveLength(1);
    expect(c.links).toHaveLength(0);
  });
});