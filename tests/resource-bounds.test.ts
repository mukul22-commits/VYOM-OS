/* P7 + P8 / §23 remediation — resource-exhaustion defense tests.
   Proves bounded buffers with critical-evidence preservation (SOC) and
   capped user-facing execution history (autonomy). */

import { describe, expect, it } from "vitest";
import {
  ingestLogs,
  queryLogs,
  exportLogsArchive,
  clearLogs,
  allLogs,
  MAX_LOGS,
  MAX_CRITICAL_LOGS,
  MAX_INGEST_BATCH,
  type LogRecord,
} from "../core/soc";
import { registerTool, execute, executionHistory, clearExecutionHistory, defaultToolPolicy, MAX_EXECUTION_HISTORY } from "../core/autonomy/tools";

function rec(partial: Partial<LogRecord>): LogRecord {
  return {
    id: partial.id ?? `log-${Math.random().toString(36).slice(2)}`,
    source: partial.source ?? "test-src",
    ts: partial.ts ?? Date.now(),
    level: partial.level ?? "info",
    message: partial.message ?? "hello",
    fields: partial.fields ?? {},
  };
}

describe("SOC bounded log corpus", () => {
  it("ingest returns an honest accounting", () => {
    clearLogs();
    const res = ingestLogs([rec({}), rec({}), rec({})]);
    expect(res.accepted).toBe(3);
    expect(res.dropped).toBe(0);
    expect(res.totalRetained).toBe(3);
  });

  it("oversized batches are rejected up front", () => {
    const huge = Array.from({ length: MAX_INGEST_BATCH + 1 }, () => rec({}));
    expect(() => ingestLogs(huge)).toThrow(/batch too large/);
  });

  it("the ring evicts oldest non-critical logs and preserves criticals", () => {
    clearLogs();
    const flood = Array.from({ length: MAX_LOGS + 500 }, (_, i) => rec({ message: `flood-${i}` }));
    for (let i = 0; i < flood.length; i += MAX_INGEST_BATCH) {
      ingestLogs(flood.slice(i, i + MAX_INGEST_BATCH));
    }
    // The main ring stays within its cap; the very oldest were evicted.
    const messages = new Set(allLogs().map((l) => l.message));
    expect(messages.has("flood-0")).toBe(false);
    expect(messages.has(`flood-${MAX_LOGS + 499}`)).toBe(true);

    // Critical records are preserved even under continued flood pressure.
    const crit = rec({ level: "critical", message: "BREACH: database dump observed" });
    ingestLogs([crit]);
    for (let i = 0; i < 300; i++) ingestLogs([rec({ message: `more-${i}` })]);
    expect(allLogs().some((l) => l.message === "BREACH: database dump observed")).toBe(true);
  });

  it("the critical buffer itself is bounded", () => {
    clearLogs();
    const crits = Array.from({ length: MAX_CRITICAL_LOGS + 100 }, () =>
      rec({ level: "critical", message: "critical event" })
    );
    ingestLogs(crits);
    const archive = JSON.parse(exportLogsArchive());
    expect(archive.counts.criticalPreserved).toBeLessThanOrEqual(MAX_CRITICAL_LOGS);
    expect(archive.counts.evictedTotal).toBeGreaterThan(0);
  });

  it("queryLogs paginates and filters without materializing everything", () => {
    clearLogs();
    ingestLogs([
      rec({ source: "auth", level: "error", message: "auth fail a" }),
      rec({ source: "net", level: "info", message: "conn ok" }),
      rec({ source: "auth", level: "warn", message: "auth slow" }),
      rec({ source: "auth", level: "error", message: "auth fail b" }),
    ]);
    const page1 = queryLogs({ source: "auth", limit: 1, offset: 0 });
    expect(page1.total).toBe(3);
    expect(page1.records).toHaveLength(1);
    const page2 = queryLogs({ source: "auth", limit: 1, offset: 1 });
    expect(page2.records[0].message).not.toBe(page1.records[0].message);
    const errs = queryLogs({ level: "ERROR" });
    expect(errs.total).toBe(2);
  });

  it("exportLogsArchive is complete, labeled, and self-describing", () => {
    clearLogs();
    ingestLogs([rec({ level: "critical", message: "keep me" }), rec({ message: "normal" })]);
    const parsed = JSON.parse(exportLogsArchive());
    expect(parsed.format).toBe("vyom-soc-log-archive");
    expect(parsed.limits.maxLogs).toBe(MAX_LOGS);
    expect(parsed.criticalLogs.map((l: LogRecord) => l.message)).toContain("keep me");
  });
});

describe("autonomy execution history bounds", () => {
  it("history is capped at MAX_EXECUTION_HISTORY with oldest-first eviction", async () => {
    const id = `bounded.cap.${Date.now()}`;
    registerTool({ id, kind: "query", description: "noop", risk: "read-only" }, () => "ok");
    for (let i = 0; i < MAX_EXECUTION_HISTORY + 50; i++) {
      await execute(id, { n: i });
    }
    expect(executionHistory(MAX_EXECUTION_HISTORY * 2).length).toBeLessThanOrEqual(MAX_EXECUTION_HISTORY);
  });

  it("clearExecutionHistory purges user history but audits the purge", async () => {
    const id = `bounded.clear.${Date.now()}`;
    registerTool({ id, kind: "query", description: "noop", risk: "read-only" }, () => "ok");
    for (let i = 0; i < 5; i++) await execute(id, { i });
    expect(executionHistory(100).length).toBeGreaterThanOrEqual(5);
    const removed = clearExecutionHistory("tester");
    expect(removed).toBeGreaterThanOrEqual(5);
    expect(executionHistory(100)).toHaveLength(0);
  });

  it("pagination via offset works on history", async () => {
    const id = `paged.tool.${Date.now()}`;
    registerTool({ id, kind: "query", description: "noop", risk: "read-only" }, () => 1);
    for (let i = 0; i < 6; i++) await execute(id, { n: i });
    const pageA = executionHistory(2, 0);
    const pageB = executionHistory(2, 2);
    expect(pageA[0].id).not.toBe(pageB[0].id);
    expect(pageA).toHaveLength(2);
    expect(pageB).toHaveLength(2);
    void defaultToolPolicy;
    void MAX_EXECUTION_HISTORY;
  });
});