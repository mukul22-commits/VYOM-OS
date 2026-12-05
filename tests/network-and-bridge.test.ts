import { describe, expect, it } from "vitest";
import { classifyLatency, type ServiceLatencySample } from "@/core/network/latency";
import { generateQrMatrix } from "@/core/network/qr";
import { verifySameOrigin } from "@/app/api/_lib/origin";
import { GET as diagGet } from "@/app/api/diag/route";
import {
  DEFAULT_APP_WORKSPACE_STATE,
  readAppWorkspaceState,
  writeAppWorkspaceState,
  buildUnifiedAppContext,
} from "@/core/personal/bridge";

function sample(id: "core" | "integrity" | "ai", rttMs: number | null, status: number | null = 200): ServiceLatencySample {
  return {
    id,
    label: id,
    endpoint: `/api/${id}`,
    rttMs,
    ok: status !== null && status < 400,
    status,
    detail: status ? "connected" : "unreachable",
  };
}

describe("Network latency, backend diag, QR pairing, origin guard, and personal work bridge", () => {
  it("classifies network latency into offline, fast, good, and slow tiers", () => {
    expect(classifyLatency(false, [sample("core", 25)])).toEqual({ quality: "offline", overallRttMs: null });
    expect(classifyLatency(true, [sample("core", null, null)])).toEqual({ quality: "offline", overallRttMs: null });
    expect(classifyLatency(true, [sample("core", 42), sample("integrity", 60)])).toEqual({
      quality: "fast",
      overallRttMs: 42,
    });
    expect(classifyLatency(true, [sample("core", 195)])).toEqual({ quality: "good", overallRttMs: 195 });
    expect(classifyLatency(true, [sample("core", 480)])).toEqual({ quality: "slow", overallRttMs: 480 });
  });

  it("GET /api/diag reports backend service readiness cleanly with no-store cache", async () => {
    const req = new Request("https://vyom.example.com/api/diag", {
      headers: { host: "vyom.example.com" },
    });
    const res = await diagGet(req);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as { ok: boolean; ts: number; services: { core: string; auth: string } };
    expect(body.ok).toBe(true);
    expect(typeof body.ts).toBe("number");
    expect(body.services.core).toBe("ok");
  });

  it("verifySameOrigin normalizes explicit :443 / :80 ports while rejecting cross-site origins", () => {
    const samePort = new Request("https://app.vyom.local/api/auth/vault-bootstrap", {
      method: "POST",
      headers: {
        host: "app.vyom.local",
        origin: "https://app.vyom.local:443",
        "sec-fetch-site": "same-origin",
      },
    });
    expect(verifySameOrigin(samePort)).toBeNull();

    const evilOrigin = new Request("https://app.vyom.local/api/auth/vault-bootstrap", {
      method: "POST",
      headers: {
        host: "app.vyom.local",
        origin: "https://evil.example.com",
        "sec-fetch-site": "cross-site",
      },
    });
    expect(verifySameOrigin(evilOrigin)?.status).toBe(403);
  });

  it("generates a valid ISO 18004 QR matrix with all three finder patterns", () => {
    const matrix = generateQrMatrix("https://ais-pre-pv3vnesmiyh4tw5npc74bx-363996975590.asia-southeast1.run.app/os");
    expect(matrix.length).toBeGreaterThanOrEqual(21);
    expect(matrix.every((row) => row.length === matrix.length)).toBe(true);
    // Top-left finder center dark module at (3,3) and top-right at (3, n-4)
    expect(matrix[3][3]).toBe(true);
    expect(matrix[3][matrix.length - 4]).toBe(true);
    expect(matrix[matrix.length - 4][3]).toBe(true);
  });

  it("reads/writes persisted app workspace state and builds unified AI context", () => {
    const initial = readAppWorkspaceState();
    expect(initial.tickers.length).toBeGreaterThan(0);
    expect(DEFAULT_APP_WORKSPACE_STATE.weatherCity).toBe("San Francisco");

    const updated = writeAppWorkspaceState({ weatherCity: "Bengaluru" });
    expect(updated.weatherCity).toBe("Bengaluru");

    const blocks = buildUnifiedAppContext();
    expect(blocks.some((b) => b.source === "connected-apps" && b.untrusted)).toBe(true);
  });
});
