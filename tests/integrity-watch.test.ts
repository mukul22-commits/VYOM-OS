/* Continuous integrity watch — periodic re-verification feeds the §28
   defensive escalation feed. Uses fake timers + a stubbed fetch so no real
   manifests are needed: a healthy cycle keeps the streak clean, failing
   cycles increment the failure streak deterministically. */

import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import {
  startIntegrityWatch,
  stopIntegrityWatch,
  integrityWatchActive,
} from "../core/security/integrity";
import { lockdownStatus, resetLockdownForTests } from "../core/security/lockdown";

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "test");
  resetLockdownForTests();
  stopIntegrityWatch();
  vi.useFakeTimers();
});

afterEach(() => {
  stopIntegrityWatch();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("integrity watch", () => {
  it("arms and disarms, and is idempotent when started twice", () => {
    startIntegrityWatch(50);
    expect(integrityWatchActive()).toBe(true);
    startIntegrityWatch(50); // second call must not stack timers
    expect(integrityWatchActive()).toBe(true);
    stopIntegrityWatch();
    expect(integrityWatchActive()).toBe(false);
  });

  it("failing verification cycles feed the defensive escalation feed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network gone");
      })
    );
    startIntegrityWatch(50);
    await vi.advanceTimersByTimeAsync(50);
    expect(lockdownStatus().failureStreak).toBe(1);
    await vi.advanceTimersByTimeAsync(50);
    expect(lockdownStatus().failureStreak).toBe(2);
    // stopping the watch stops the bleed
    stopIntegrityWatch();
    await vi.advanceTimersByTimeAsync(500);
    expect(lockdownStatus().failureStreak).toBe(2);
  });
});
