import { describe, expect, it } from "vitest";
import path from "node:path";
import {
  resolveSandboxedPath,
  realPathInsideRoot,
  defaultFilesRoot,
  FILE_READ_LIMIT_BYTES,
} from "../core/security/file-sandbox";

const root = path.resolve("/sandbox");

describe("file sandbox — path confinement", () => {
  it("accepts relative paths inside the root", () => {
    expect(resolveSandboxedPath(root, "a.txt").ok).toBe(true);
    expect(resolveSandboxedPath(root, "sub/dir/b.txt").ok).toBe(true);
  });

  it("rejects traversal and absolute paths", () => {
    expect(resolveSandboxedPath(root, "../escape.txt").ok).toBe(false);
    expect(resolveSandboxedPath(root, "..\\escape.txt").ok).toBe(false);
    expect(resolveSandboxedPath(root, "sub/../../escape.txt").ok).toBe(false);
    expect(resolveSandboxedPath(root, "/etc/passwd").ok).toBe(false);
    expect(resolveSandboxedPath(root, "C:\\windows\\system32\\x").ok).toBe(false);
  });

  it("rejects empty and malformed requests", () => {
    expect(resolveSandboxedPath(root, "").ok).toBe(false);
    expect(resolveSandboxedPath(root, "   ").ok).toBe(false);
    expect(resolveSandboxedPath(root, undefined).ok).toBe(false);
    expect(resolveSandboxedPath(root, 42).ok).toBe(false);
    expect(resolveSandboxedPath(root, "a\u0000b").ok).toBe(false);
  });

  it("never resolves a traversal path inside the root", () => {
    for (const probe of ["../x", "../../x", "/x", "a/../../x"]) {
      const verdict = resolveSandboxedPath(root, probe);
      if (verdict.ok) {
        const rel = path.relative(root, verdict.abs);
        expect(rel.startsWith("..")).toBe(false);
      } else {
        expect(verdict.ok).toBe(false);
      }
    }
  });

  it("re-verifies real (symlink-resolved) paths", () => {
    expect(realPathInsideRoot(root, path.join(root, "notes", "a.md"))).toBe(true);
    expect(realPathInsideRoot(root, path.join(root, "..", "outside.md"))).toBe(false);
    expect(realPathInsideRoot(root, root)).toBe(true);
  });

  it("caps reads at 256 KB", () => {
    expect(FILE_READ_LIMIT_BYTES).toBe(256 * 1024);
  });

  it("defaults the root to a project-local .data/files", () => {
    expect(defaultFilesRoot()).toContain(".data");
    expect(defaultFilesRoot()).toContain("files");
  });
});