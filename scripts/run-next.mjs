/* Cross-platform build & standalone start wrapper (Windows, macOS, Linux).
   Replaces POSIX-only inline env assignments (NODE_ENV=..., PORT=${PORT:-3000})
   in package.json so all desktop developer environments work identically. */

import { spawnSync } from "node:child_process";
import { join } from "node:path";

const mode = process.argv[2];

function run(cmd, args, env) {
  const res = spawnSync(cmd, args, {
    stdio: "inherit",
    env,
    shell: process.platform === "win32",
  });
  if (typeof res.status === "number") return res.status;
  return res.error ? 1 : 0;
}

if (mode === "build") {
  const env = { ...process.env, NODE_ENV: "production" };
  const nextBin = join(process.cwd(), "node_modules", "next", "dist", "bin", "next");
  const buildStatus = run(process.execPath, [nextBin, "build"], env);
  if (buildStatus !== 0) process.exit(buildStatus);
  const finalizeStatus = run(
    process.execPath,
    [join(process.cwd(), "scripts", "finalize-standalone.mjs")],
    env
  );
  process.exit(finalizeStatus);
}

if (mode === "start") {
  const env = {
    ...process.env,
    NODE_ENV: "production",
    PORT: process.env.PORT || "3000",
    HOSTNAME: process.env.HOSTNAME || "0.0.0.0",
  };
  const serverEntry = join(process.cwd(), ".next", "standalone", "server.js");
  const startStatus = run(process.execPath, [serverEntry], env);
  process.exit(startStatus);
}

console.error(`Usage: node scripts/run-next.mjs <build|start>`);
process.exit(1);
