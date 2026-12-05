/* File sandbox — path confinement for the File Agent. Server-side only.
   Pure functions so confinement logic is unit-testable without filesystem.
   The API route additionally re-verifies real paths (symlink escape). */

import path from "node:path";

export const FILE_READ_LIMIT_BYTES = 256 * 1024;

export type SandboxPathVerdict =
  | { ok: true; abs: string }
  | { ok: false; error: "empty" | "outside-root" | "invalid" };

/**
 * Resolve a client-supplied relative path inside the sandbox root.
 * Any traversal (.., absolute paths, drive letters, symlink aliases) lands
 * outside the root and is rejected before any filesystem access.
 */
export function resolveSandboxedPath(root: string, requested: unknown): SandboxPathVerdict {
  if (typeof requested !== "string" || requested.trim().length === 0) {
    return { ok: false, error: "empty" };
  }
  if (requested.includes("\0")) {
    return { ok: false, error: "invalid" };
  }
  if (/^[a-zA-Z]:/.test(requested) || path.win32.isAbsolute(requested) || path.posix.isAbsolute(requested)) {
    return { ok: false, error: "outside-root" };
  }
  const normalized = requested.replace(/\\/g, "/");
  const rootResolved = path.resolve(root);
  const abs = path.resolve(rootResolved, normalized);
  const rel = path.relative(rootResolved, abs);
  if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) {
    return { ok: true, abs };
  }
  return { ok: false, error: "outside-root" };
}

/** Re-verify a real path (post-symlink-resolution) stays inside the root. */
export function realPathInsideRoot(root: string, abs: string): boolean {
  const rootResolved = path.resolve(root);
  const rel = path.relative(rootResolved, abs);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** Sandbox root from env, defaulting to the project-local .data/files. */
export function defaultFilesRoot(): string {
  return process.env.VYOM_FILES_ROOT ?? path.join(process.cwd(), ".data", "files");
}