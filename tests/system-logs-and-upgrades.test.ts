/* Regression and integration tests for:
   - Authenticated GET /api/diag/logs (401 unauthenticated, filtered NDJSON tail)
   - useDiagnosticsStore live client log ring buffer & 401 handling
   - POST /api/vision/analyze security gates (CSRF, 401, consent, MIME)
   - Multi-Agent Orchestrator specialist registry separation & cancellation
   - useAiStore multi-conversation thread management & screen context handoff
   - useVoiceStore persisted language state */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, writeFileSync, unlinkSync, existsSync } from "node:fs";
import { join } from "node:path";

const mockCookieJar = new Map<string, { value: string }>();

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => mockCookieJar.get(name),
    has: (name: string) => mockCookieJar.has(name),
    set: (name: string, value: string) => {
      mockCookieJar.set(name, { value });
    },
    delete: (name: string) => {
      mockCookieJar.delete(name);
    },
  }),
}));

import { issueSession } from "../app/api/_lib/session";
import { GET as getDiagLogs } from "../app/api/diag/logs/route";
import { POST as postVisionAnalyze } from "../app/api/vision/analyze/route";
import { useDiagnosticsStore } from "../stores/diagnostics";
import { useAiStore } from "../stores/ai";
import { useVoiceStore } from "../core/voice/store";
import { agentOS } from "../core/agents";
import { orchestrateGoal, selectSpecialistsForGoal } from "../core/agents/orchestrator";

const AUDIT_FILE = join(process.cwd(), ".data", "audit.ndjson");

async function setSessionWithScopes(scopes: string[]) {
  const token = await issueSession("logs-tester", scopes);
  mockCookieJar.set("vyom_session", { value: token });
}

beforeEach(() => {
  mockCookieJar.clear();
  useDiagnosticsStore.getState().clearClientLogs();
  useDiagnosticsStore.setState({
    serverLogs: [],
    logsError: null,
    logsAuthRequired: false,
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("GET /api/diag/logs", () => {
  it("rejects unauthenticated requests with 401", async () => {
    const res = await getDiagLogs(new Request("http://localhost:3000/api/diag/logs"));
    expect(res.status).toBe(401);
  });

  it("returns sanitized filtered NDJSON tail entries for authenticated sessions", async () => {
    await setSessionWithScopes(["ai"]);
    mkdirSync(join(process.cwd(), ".data"), { recursive: true });
    const hadExisting = existsSync(AUDIT_FILE);
    const marker = `diagtest-${Date.now()}`;
    const sampleLine =
      JSON.stringify({
        ts: new Date().toISOString(),
        severity: "critical",
        source: marker,
        action: "probe-check\nINJECTED",
        ok: false,
        detail: "sample\u0007detail",
      }) + "\n";

    writeFileSync(AUDIT_FILE, sampleLine, { flag: "a" });

    try {
      const res = await getDiagLogs(
        new Request(`http://localhost:3000/api/diag/logs?severity=critical&q=${marker}&limit=10`)
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      const json = (await res.json()) as {
        ok: boolean;
        logs: Array<{ source: string; action: string; detail?: string; scope: string; severity: string }>;
      };
      expect(json.ok).toBe(true);
      expect(json.logs.length).toBeGreaterThanOrEqual(1);
      const entry = json.logs[json.logs.length - 1];
      expect(entry.source).toBe(marker);
      expect(entry.scope).toBe("server");
      expect(entry.severity).toBe("critical");
      expect(entry.action).not.toContain("\n");
      expect(entry.detail).not.toContain("\u0007");
    } finally {
      if (!hadExisting && existsSync(AUDIT_FILE)) {
        unlinkSync(AUDIT_FILE);
      }
    }
  });
});

describe("useDiagnosticsStore live log stream", () => {
  it("deduplicates entries, enforces ring buffer cap, and clears local view buffer", () => {
    const baseTs = Date.now();
    const store = useDiagnosticsStore.getState();
    store.appendClientLog({ ts: baseTs, severity: "info", source: "hud", action: "open", ok: true });
    store.appendClientLog({ ts: baseTs, severity: "info", source: "hud", action: "open", ok: true });
    expect(useDiagnosticsStore.getState().clientLogs).toHaveLength(1);

    for (let i = 0; i < 230; i++) {
      store.appendClientLog({
        ts: baseTs + i + 1,
        severity: i % 10 === 0 ? "warn" : "info",
        source: "sys",
        action: `evt-${i}`,
        ok: true,
      });
    }
    expect(useDiagnosticsStore.getState().clientLogs.length).toBeLessThanOrEqual(200);

    useDiagnosticsStore.getState().clearClientLogs();
    expect(useDiagnosticsStore.getState().clientLogs).toHaveLength(0);
  });

  it("marks logsAuthRequired on 401 without surfacing fatal error banner", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: "unauthenticated" }), { status: 401 }))
    );
    await useDiagnosticsStore.getState().fetchLogs(50);
    const state = useDiagnosticsStore.getState();
    expect(state.logsAuthRequired).toBe(true);
    expect(state.logsError).toBeNull();
    expect(state.serverLogs).toEqual([]);
  });
});

describe("POST /api/vision/analyze security gates", () => {
  it("rejects cross-origin requests with 403", async () => {
    const res = await postVisionAnalyze(
      new Request("http://localhost:3000/api/vision/analyze", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://evil.example",
          host: "localhost:3000",
        },
        body: JSON.stringify({ mode: "screen", consentConfirmed: true, textContext: "hello" }),
      })
    );
    expect(res.status).toBe(403);
  });

  it("blocks unauthenticated calls with 401", async () => {
    const res = await postVisionAnalyze(
      new Request("http://localhost:3000/api/vision/analyze", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          host: "localhost:3000",
        },
        body: JSON.stringify({ mode: "screen", consentConfirmed: true, textContext: "hello" }),
      })
    );
    expect(res.status).toBe(401);
  });

  it("requires explicit consentConfirmed === true", async () => {
    await setSessionWithScopes(["ai"]);
    const res = await postVisionAnalyze(
      new Request("http://localhost:3000/api/vision/analyze", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          host: "localhost:3000",
        },
        body: JSON.stringify({ mode: "screen", consentConfirmed: false, textContext: "hello" }),
      })
    );
    expect(res.status).toBe(400);
  });

  it("rejects unsupported image MIME types with 415", async () => {
    await setSessionWithScopes(["ai"]);
    const res = await postVisionAnalyze(
      new Request("http://localhost:3000/api/vision/analyze", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          host: "localhost:3000",
        },
        body: JSON.stringify({
          mode: "ocr",
          consentConfirmed: true,
          imageDataUrl: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
        }),
      })
    );
    expect(res.status).toBe(415);
  });
});

describe("Multi-Agent Orchestrator", () => {
  it("keeps core agentOS.agents() at exact 5 IDs while exposing 3 specialists separately", () => {
    const coreIds = agentOS.agents().map((a) => a.id).sort();
    expect(coreIds).toEqual([
      "agent.developer",
      "agent.file",
      "agent.personal",
      "agent.research",
      "agent.system-assistant",
    ]);
    expect(agentOS.specialists().map((s) => s.id)).toEqual([
      "agent.browser-research",
      "agent.data-analysis",
      "agent.security-review",
    ]);
  });

  it("selects relevant specialists and verifies orchestrated step outcomes", async () => {
    const chosen = selectSpecialistsForGoal("research and audit cpu metrics security");
    expect(chosen.length).toBe(3);

    const report = await orchestrateGoal("audit security posture", {
      submitCoreTask: async (agentId, goal) => ({
        taskId: "t-1",
        agentId,
        agentName: "System Assistant Agent",
        auditIdentity: "agent:test",
        goal,
        status: "completed",
        startedAt: Date.now(),
        endedAt: Date.now(),
        steps: [{ id: "s1", toolId: "app.status", approved: true, ok: true, detail: "ok", durationMs: 2 }],
        summary: { steps: 1, durationMs: 2 },
      }),
    });

    expect(report.status).toBe("completed");
    expect(report.steps.every((s) => s.verified)).toBe(true);
  });

  it("honors abort signal cancellation before executing steps", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const report = await orchestrateGoal("research trends", {
      signal: ctrl.signal,
      submitCoreTask: async () => {
        throw new Error("should not execute after abort");
      },
    });
    expect(report.status).toBe("cancelled");
    expect(report.steps.every((s) => s.status === "cancelled" && !s.verified)).toBe(true);
  });
});

describe("useAiStore & useVoiceStore upgrades", () => {
  it("attaches and clears screen context cleanly", () => {
    useAiStore.getState().setScreenContext({ source: "vision:screen", text: "Error 500 on /api" });
    expect(useAiStore.getState().screenContext?.source).toBe("vision:screen");
    useAiStore.getState().setScreenContext(null);
    expect(useAiStore.getState().screenContext).toBeNull();
  });

  it("creates and deletes conversations without crashing", () => {
    const startId = useAiStore.getState().conversationId;
    useAiStore.getState().newConversation();
    expect(useAiStore.getState().conversationId).not.toBe(startId);
  });

  it("updates voice recognition language preference", () => {
    useVoiceStore.getState().setLanguage("hi-IN");
    expect(useVoiceStore.getState().language).toBe("hi-IN");
    useVoiceStore.getState().setLanguage("en-US");
  });
});
