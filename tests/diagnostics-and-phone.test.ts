import { describe, expect, it } from "vitest";
import { GET as diagGet } from "@/app/api/diag/route";
import { resolvePhoneAccessTargets, deriveSharedCloudOrigin } from "@/core/network/phone-url";
import { generateQrMatrix } from "@/core/network/qr";
import { MODULES } from "@/modules/registry";
import {
  formatDurationSec,
  readBatteryState,
  snapshotFromBatteryManager,
} from "@/core/platform/battery";
import { useDiagnosticsStore } from "@/stores/diagnostics";
import {
  formatDurationSec,
  readBatteryState,
  snapshotFromBatteryManager,
} from "@/core/platform/battery";
import { useDiagnosticsStore } from "@/stores/diagnostics";

describe("System Diagnostics & Phone Access resolution", () => {
  it("serves detailed sanitized CPU, memory, and process health via /api/diag?details=1", async () => {
    const req = new Request("https://ais-pre-demo.run.app/api/diag?details=1", {
      headers: { host: "ais-pre-demo.run.app" },
    });
    const res = await diagGet(req);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      diagnostics: {
        cpu: { hostUtilizationPct: number; processUtilizationPct: number; coreCount: number };
        memory: { hostTotalMb: number; hostUsedMb: number; processRssMb: number; processHeapUsedMb: number };
        eventLoopLagMs: number;
        processes: { id: string; status: string }[];
      };
      phoneHints: { lanOrigins: string[] };
    };

    expect(body.ok).toBe(true);
    expect(body.diagnostics.cpu.coreCount).toBeGreaterThanOrEqual(1);
    expect(body.diagnostics.cpu.hostUtilizationPct).toBeGreaterThanOrEqual(0);
    expect(body.diagnostics.memory.hostTotalMb).toBeGreaterThan(0);
    expect(body.diagnostics.memory.processRssMb).toBeGreaterThan(0);
    expect(body.diagnostics.processes.some((p) => p.id === "http-core")).toBe(true);
    // On non-loopback cloud hosts, LAN internal interface IPs must not leak
    expect(body.phoneHints.lanOrigins).toEqual([]);
  });

  it("maps ais-dev origins to public ais-pre Shared App URLs so phone links do not return 404", () => {
    expect(
      deriveSharedCloudOrigin("https://ais-dev-pv3vnesmiyh4tw5npc74bx-363996975590.asia-southeast1.run.app")
    ).toBe("https://ais-pre-pv3vnesmiyh4tw5npc74bx-363996975590.asia-southeast1.run.app");

    const fromDev = resolvePhoneAccessTargets(
      "https://ais-dev-pv3vnesmiyh4tw5npc74bx-363996975590.asia-southeast1.run.app"
    );
    expect(fromDev.isPrivateDevHost).toBe(true);
    expect(fromDev.recommendedUrl).toBe(
      "https://ais-pre-pv3vnesmiyh4tw5npc74bx-363996975590.asia-southeast1.run.app/os"
    );

    const fromLocalhost = resolvePhoneAccessTargets("http://localhost:3000", {
      lanOrigins: ["http://192.168.1.42:3000"],
    });
    expect(fromLocalhost.isLoopbackHost).toBe(true);
    expect(fromLocalhost.recommendedUrl).toBe("http://192.168.1.42:3000/os");
  });

  it("generates valid standards-compliant QR matrix for long HTTPS Shared URLs", () => {
    const url = "https://ais-pre-pv3vnesmiyh4tw5npc74bx-363996975590.asia-southeast1.run.app/os";
    const matrix = generateQrMatrix(url);
    expect(matrix.length).toBeGreaterThanOrEqual(29);
    expect(matrix.every((r) => r.length === matrix.length)).toBe(true);
    expect(matrix[3][3]).toBe(true);
    expect(matrix[3][matrix.length - 4]).toBe(true);
    expect(matrix[matrix.length - 4][3]).toBe(true);
  });

  it("registers System Diagnostics in the VYOM module registry", () => {
    const mod = MODULES.find((m) => m.id === "diagnostics");
    expect(mod).toBeDefined();
    expect(mod?.name).toBe("System Diagnostics");
    expect(mod?.panel).toBe("diagnostics");
  });

  it("derives honest hardware battery health snapshots and handles restricted environments", async () => {
    const chargingSnap = snapshotFromBatteryManager({
      charging: true,
      chargingTime: 1800,
      dischargingTime: Number.POSITIVE_INFINITY,
      level: 0.86,
    });
    expect(chargingSnap.supported).toBe(true);
    expect(chargingSnap.chargePct).toBe(86);
    expect(chargingSnap.healthPct).toBe(100);
    expect(chargingSnap.healthLabel).toBe("OPTIMAL");
    expect(chargingSnap.status).toBe("charging");
    expect(chargingSnap.detail).toContain("30m");

    const criticalSnap = snapshotFromBatteryManager({
      charging: false,
      chargingTime: Number.POSITIVE_INFINITY,
      dischargingTime: 900,
      level: 0.12,
    });
    expect(criticalSnap.healthLabel).toBe("CRITICAL");
    expect(criticalSnap.drainRatePctPerHour).toBe(48);
    expect(criticalSnap.healthPct).toBe(5);
    expect(formatDurationSec(900)).toBe("15m");
    expect(formatDurationSec(null)).toBe("—");

    const serverSnap = await readBatteryState();
    expect(serverSnap.supported).toBe(false);
    expect(serverSnap.chargePct).toBeNull();
  });

  it("tracks real-time WebGL telemetry honestly without synthetic 60 FPS defaults", async () => {
    const { useSessionStore } = await import("@/stores/session");
    const initial = useDiagnosticsStore.getState();
    expect(initial.client.webgl.fps).toBe(0);
    expect(initial.client.webgl.gpuMemoryPressurePct).toBe(0);
    expect(initial.client.webgl.available).toBe(false);

    useSessionStore.getState().setWebglStats({
      available: true,
      webgl2: true,
      version: "WebGL 2.0",
      fps: 58,
      frameTimeMs: 17.2,
      frameBudgetPct: 103,
      drawCalls: 42,
      triangles: 18400,
      textures: 6,
      geometries: 14,
      programs: 5,
      gpuMemoryEstimateMb: 48,
      gpuMemoryPressurePct: 19,
    });
    await useDiagnosticsStore.getState().refreshNow();
    const updated = useDiagnosticsStore.getState();
    expect(updated.fpsHistory.at(-1)).toBe(58);
    expect(useSessionStore.getState().webglStats.available).toBe(true);
    expect(useSessionStore.getState().webglStats.fps).toBe(58);
  });
});
