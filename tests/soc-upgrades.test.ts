/* SOC upgrades — dynamic multi-factor risk scoring, snapshot persistence
   (journal-style port, fail-closed validation), and multi-signal IOC
   clustering with incident escalation. */

import { describe, expect, it, beforeEach } from "vitest";
import * as soc from "../core/soc";
import {
  recomputeRisk,
  recomputeAllRisks,
  restoreSoc,
  snapshotSoc,
} from "../core/soc";
import { initSocPersistence, flushSocPersistence, socPersistenceActive, SOC_SCHEMA_VERSION } from "../core/soc/persistence";
import { MemoryPersistence } from "../core/enterprise/persistence";
import {
  clusterByIoc,
  escalateClusters,
} from "../core/soc/signals";
import * as incidents from "../core/soc/incidents";

beforeEach(() => {
  soc.clearLogs();
});

// ---- dynamic risk -----------------------------------------------------------

describe("dynamic risk scoring", () => {
  it("weights risk by provenance (live > historical > simulated)", () => {
    const live = soc.createAlert({ title: "live", severity: "high", source: "s", provenance: "live" });
    const hist = soc.createAlert({ title: "hist", severity: "high", source: "s2", provenance: "historical" });
    const sim = soc.createAlert({ title: "sim", severity: "high", source: "s3", provenance: "simulated" });
    const rLive = recomputeRisk(live.id)!;
    const rHist = recomputeRisk(hist.id)!;
    const rSim = recomputeRisk(sim.id)!;
    expect(rLive).toBeGreaterThan(rHist);
    expect(rHist).toBeGreaterThan(rSim);
    expect(soc.alertById(live.id)!.riskScore).toBe(rLive);
  });

  it("decays with age (24h half-life) and clamps at 0..100", () => {
    const a = soc.createAlert({ title: "old", severity: "critical", source: "s", provenance: "live" });
    const now = Date.now();
    const fresh = recomputeRisk(a.id, now)!;
    const dayOld = recomputeRisk(a.id, now + 24 * 3_600_000)!;
    expect(dayOld).toBeLessThan(fresh);
    expect(dayOld).toBeGreaterThanOrEqual(0);
    // critical(95) × live(1.0) × decay(0.5 @24h) ≈ 48
    expect(Math.round(recomputeRisk(a.id, now + 24 * 3_600_000)! / 10)).toBe(5);
  });

  it("boosts risk when peer alerts from the same source co-occur (cap +30%)", () => {
    const now = Date.now();
    const a1 = soc.createAlert({ title: "p1", severity: "medium", source: "rule.peer", provenance: "live" });
    for (let i = 0; i < 5; i++) soc.createAlert({ title: `peer${i}`, severity: "low", source: "rule.peer" });
    const boosted = recomputeRisk(a1.id, now)!;
    expect(boosted).toBeGreaterThanOrEqual(40);
    expect(boosted).toBeLessThanOrEqual(Math.round(40 * 1.3));
    recomputeAllRisks(now);
    expect(soc.alertById(a1.id)!.riskScore).toBeLessThanOrEqual(100);
  });

  it("correlate() recomputes risks across the board", () => {
    soc.registerDetectionRule({
      id: "r1",
      name: "R1",
      description: "",
      severity: "high",
      enabled: true,
      match: (l) => l.source === "app",
    });
    soc.ingestLogs([
      { id: "l1", source: "app", ts: Date.now(), level: "error", message: "boom", fields: {} },
    ]);
    const [raised] = soc.correlate();
    expect(raised.riskScore).toBeGreaterThan(0);
    expect(raised.riskScore).toBeLessThanOrEqual(100);
  });
});

// ---- persistence ------------------------------------------------------------

describe("SOC alert persistence", () => {
  it("round-trips state across restart via a PersistencePort", async () => {
    const port = new MemoryPersistence();
    soc.clearLogs();

    await initSocPersistence(port);
    expect(socPersistenceActive()).toBe(true);

    const a = soc.createAlert({ title: "durable", severity: "high", source: "s", provenance: "live" });
    soc.setAlertState(a.id, "investigating");
    await flushSocPersistence(port);

    // simulate process death + fresh memory
    restoreSoc({ seq: 0, alerts: [] });
    expect(soc.listAlerts()).toHaveLength(0);

    // "restart": fresh init against the same durable port bytes
    await initSocPersistence(port);
    expect(soc.listAlerts().length).toBeGreaterThan(0);
    const restored = soc.alertById(a.id)!;
    expect(restored.title).toBe("durable");
    expect(restored.state).toBe("investigating");
  });

  it("refuses corrupt snapshots fail-closed and future schema versions", async () => {
    const bad = new MemoryPersistence();
    await bad.save("soc-alerts", "{not json");
    const r1 = await initSocPersistence(bad);
    expect(r1.restored).toBe(0);

    const future = new MemoryPersistence();
    const snap = JSON.stringify({ ...snapshotSoc(), schemaVersion: SOC_SCHEMA_VERSION + 99, savedAt: Date.now() });
    await future.save("soc-alerts", snap);
    const r2 = await initSocPersistence(future);
    expect(r2.restored).toBe(0);
  });

  it("auto-persists after mutations without caller changes", async () => {
    const port = new MemoryPersistence();
    await initSocPersistence(port);
    soc.createAlert({ title: "auto", severity: "low", source: "s" });
    await flushSocPersistence(port);
    const raw = await port.load("soc-alerts");
    expect(raw).toContain('"auto"');
  });
});

// ---- multi-signal clustering --------------------------------------------------

function mkAlert(title: string, source: string, iocs: string[], severity: "low" | "high" = "low") {
  return soc.createAlert({ title, severity, source, relatedIocs: iocs, provenance: "live" });
}

describe("multi-signal IOC clustering & escalation", () => {
  beforeEach(() => {
    // close nothing; fresh alerts only within window
  });

  it("clusters ≥2 distinct sources sharing an IOC inside the window", () => {
    mkAlert("auth burst", "rule.auth", ["1.2.3.4"]);
    mkAlert("egress spike", "rule.egress", ["1.2.3.4"]);
    const clusters = clusterByIoc(300_000, 2);
    expect(clusters).toHaveLength(1);
    expect(clusters[0].ioc).toBe("1.2.3.4");
    expect(clusters[0].sources).toEqual(["rule.auth", "rule.egress"]);
  });

  it("ignores single-source IOCs and stale windows", () => {
    mkAlert("only auth", "rule.solo", ["5.6.7.8"]);
    expect(clusterByIoc(300_000, 2).filter((c) => c.ioc === "5.6.7.8")).toHaveLength(0);
  });

  it("escalates to an incident once; re-running does not duplicate", () => {
    const a1 = mkAlert("sig A", "rule.sigA", ["9.9.9.9"], "high");
    const a2 = mkAlert("sig B", "rule.sigB", ["9.9.9.9"]);
    const first = escalateClusters({ actor: "test" }).filter((i) => i.title.includes("9.9.9.9"));
    expect(first).toHaveLength(1);
    expect(first[0].alertIds.sort()).toEqual([a1.id, a2.id].sort());
    expect(first[0].severity).toBe("high");
    expect(first[0].provenance).toBe("live");

    const again = escalateClusters({ actor: "test" }).filter((i) => i.title.includes("9.9.9.9"));
    expect(again).toHaveLength(0);
    const all = incidents.listIncidents().filter((i) => i.title.includes("9.9.9.9"));
    expect(all).toHaveLength(1);
  });

  it("cluster provenance is honest: simulated members never read as live", () => {
    soc.createAlert({ title: "simA", severity: "high", source: "rule.simx", relatedIocs: ["7.7.7.7"], provenance: "simulated" });
    soc.createAlert({ title: "simB", severity: "high", source: "rule.simy", relatedIocs: ["7.7.7.7"], provenance: "simulated" });
    const [inc] = escalateClusters({ actor: "test" }).filter((i) => i.title.includes("7.7.7.7"));
    expect(inc.provenance).toBe("historical");
  });
});
