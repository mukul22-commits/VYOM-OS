import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { it } from "vitest";

// Keeps the isolated state/audio regression checks in the existing Vitest suite.
// The child mocks browser boundaries, not the implementation under test.
it("passes assistant activity and speech cancellation regressions", () => {
  execFileSync(process.execPath, ["--test", fileURLToPath(new URL("./assistant-core.node.mjs", import.meta.url))], {
    encoding: "utf8",
    timeout: 30_000,
    stdio: "pipe",
  });
}, 40_000);
