/* Post-build Next.js standalone asset finalizer.
   Copies public/ and .next/static/ into .next/standalone/ so standalone
   production servers (`node .next/standalone/server.js`) serve static chunks,
   icons, MediaPipe WASM/models, and manifest assets with zero 404s. */

import { cpSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const standaloneDir = join(root, ".next", "standalone");

if (!existsSync(standaloneDir)) {
  console.log("[finalize-standalone] .next/standalone not present; skipping asset copy.");
  process.exit(0);
}

const staticSrc = join(root, ".next", "static");
const staticDest = join(standaloneDir, ".next", "static");
if (existsSync(staticSrc)) {
  mkdirSync(join(standaloneDir, ".next"), { recursive: true });
  cpSync(staticSrc, staticDest, { recursive: true, force: true });
}

const publicSrc = join(root, "public");
const publicDest = join(standaloneDir, "public");
if (existsSync(publicSrc)) {
  cpSync(publicSrc, publicDest, { recursive: true, force: true });
}

console.log("[finalize-standalone] Standalone static & public assets finalized.");
