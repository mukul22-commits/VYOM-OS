/* Integrity & application boot verification — Section 1.2.
   The app ships a signed release manifest (manifest.sig.json). The manifest
   lists release metadata and a digest of the source manifest. Because this is a
   web application this is an application-integrity gate, not secure boot.
   On failure the boot sequence shows the (only) orange HUD warning. */

import { bytesToHex, sha256Hex } from "./vault";
import { audit } from "./audit-log";
import { recordSecurityEvent } from "./lockdown";

export interface SourceManifest {
  version: string;
  build: number;
  issuedAt: string;
  assets: { path: string; sha256: string }[];
}

export interface SignedManifest {
  version: string;
  digest: string; // sha256 hex of the canonical source manifest JSON
  signature: string; // HMAC-SHA256 over `digest`, server key `VYOM_INTEGRITY_KEY`
}

export type IntegrityStatus =
  | { state: "pending" }
  | { state: "verified"; version: string }
  | { state: "failed"; reason: string }
  | { state: "dev" };

let cached: IntegrityStatus = { state: "pending" };

export async function verifyIntegrity(): Promise<IntegrityStatus> {
  if (process.env.NODE_ENV === "development") {
    cached = { state: "dev" };
    return cached;
  }
  try {
    const [sourceRes, sigRes, keyRes] = await Promise.all([
      fetch("/manifest.json", { cache: "no-store" }),
      fetch("/manifest.sig.json", { cache: "no-store" }),
      fetch("/api/integrity", { cache: "no-store" }),
    ]);
    if (!sourceRes.ok || !sigRes.ok || !keyRes.ok) throw new Error("manifest fetch failed");
    // Digest the raw manifest bytes, exactly as the server does; re-serializing
    // the parsed JSON is NOT canonical (whitespace/trailing newline differ).
    const raw = await sourceRes.text();
    const manifest: SourceManifest = JSON.parse(raw);
    const signed: SignedManifest = await sigRes.json();
    const expectedDigest: string = (await keyRes.json()).digest;

    const digest = await sha256Hex(raw);
    if (digest !== signed.digest) throw new Error("manifest digest mismatch");
    if (digest !== expectedDigest) throw new Error("manifest not signed for this build");

    // Verify a sampled asset against its declared hash.
    const sample = manifest.assets.slice(0, 8);
    for (const asset of sample) {
      const res = await fetch(asset.path, { cache: "no-store" });
      const buf = await res.arrayBuffer();
      const hash = await sha256Bytes(buf);
      if (hash !== asset.sha256) throw new Error(`asset tampered: ${asset.path}`);
    }

    cached = { state: "verified", version: manifest.version };
    audit("integrity", "boot-verify", { ok: true, detail: `version ${manifest.version}` });
    return cached;
  } catch (err) {
    const reason = err instanceof Error ? err.message : "unknown failure";
    cached = { state: "failed", reason };
    audit("integrity", "boot-verify", {
      severity: "critical",
      ok: false,
      detail: reason,
    });
    return cached;
  }
}

export function integrityStatus(): IntegrityStatus {
  return cached;
}

/* ---- Continuous integrity watch ---------------------------------------
   Upgrades the self-integrity monitor from boot-only (PARTIAL) to periodic:
   re-verifies the manifest + sampled assets every interval and feeds the
   result into the defensive escalation feed (§28) so repeated tamper
   signals deterministically degrade/lock the system. Dev no-ops: manifests
   are not served in `next dev`. */

let watchTimer: ReturnType<typeof setInterval> | null = null;
let watchActive = false;

export function startIntegrityWatch(intervalMs = 60_000): void {
  if (watchActive || process.env.NODE_ENV === "development") return;
  watchActive = true;
  watchTimer = setInterval(() => {
    void verifyIntegrity()
      .then((status) => {
        if (status.state === "failed") {
          recordSecurityEvent(false, "integrity-watch", status.reason);
        } else if (status.state === "verified") {
          recordSecurityEvent(true, "integrity-watch");
        }
      })
      .catch(() => recordSecurityEvent(false, "integrity-watch", "watch cycle threw"));
  }, intervalMs);
  audit("integrity", "watch:start", { ok: true, detail: `every ${intervalMs}ms` });
}

export function stopIntegrityWatch(): void {
  if (watchTimer !== null) clearInterval(watchTimer);
  watchTimer = null;
  watchActive = false;
}

/** Test/telemetry hook — true while the periodic monitor is armed. */
export function integrityWatchActive(): boolean {
  return watchActive;
}

export async function sha256Bytes(buf: ArrayBuffer | Uint8Array): Promise<string> {
  const source = buf instanceof Uint8Array ? Uint8Array.from(buf) : new Uint8Array(buf);
  const digest = await crypto.subtle.digest("SHA-256", source);
  return bytesToHex(new Uint8Array(digest));
}
