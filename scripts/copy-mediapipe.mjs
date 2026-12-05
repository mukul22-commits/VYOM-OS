import { copyFileSync, mkdirSync, readdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const wasmDir = join(root, "node_modules", "@mediapipe", "tasks-vision", "wasm");
const outDir = join(root, "public", "mediapipe");

if (!existsSync(wasmDir)) {
  console.warn("[vyom] @mediapipe/tasks-vision not installed; skipping wasm copy.");
  process.exit(0);
}

mkdirSync(outDir, { recursive: true });

for (const file of readdirSync(wasmDir)) {
  if (file.endsWith(".wasm") || file.endsWith(".js")) {
    copyFileSync(join(wasmDir, file), join(outDir, file));
    console.log(`[vyom] mediapipe: ${file}`);
  }
}
