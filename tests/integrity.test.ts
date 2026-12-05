import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sha256Bytes } from "../core/security/integrity";
import { sha256Hex } from "../core/security/vault";

const PUBLIC = join(__dirname, "..", "public");
const manifest = JSON.parse(readFileSync(join(PUBLIC, "manifest.json"), "utf8"));
const sig = JSON.parse(readFileSync(join(PUBLIC, "manifest.sig.json"), "utf8"));

describe("integrity verification", () => {
  it("asset hashes are computed over raw bytes (hex-text hash regression)", async () => {
    for (const asset of manifest.assets.slice(0, 4)) {
      const buf = readFileSync(join(PUBLIC, asset.path));
      const hash = await sha256Bytes(buf);
      expect(hash, asset.path).toBe(asset.sha256);
    }
  });

  it("manifest digest matches the signed digest (raw-bytes canonical form)", async () => {
    const raw = readFileSync(join(PUBLIC, "manifest.json"), "utf8");
    const digest = await sha256Hex(raw);
    expect(digest).toBe(sig.digest);
  });

  it("re-serializing the manifest is NOT the canonical form (the old bug)", async () => {
    const reSerialized = JSON.stringify(manifest);
    const digest = await sha256Hex(reSerialized);
    expect(digest).not.toBe(sig.digest);
  });
});