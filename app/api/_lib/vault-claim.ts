/* Server-side operator vault claim binding for /api/auth/vault-bootstrap.
   On first remote vault unlock, atomically pins a salted scrypt hash of the
   operator's PBKDF2 claim verifier in .data/vault-claim.json (never storing the
   raw secret). Subsequent remote requests must present the matching claim or
   sign in with an enrolled WebAuthn passkey. */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

interface StoredVaultClaim {
  saltHex: string;
  hashHex: string;
  claimedAt: number;
}

const DATA_DIR = join(process.cwd(), ".data");
const CLAIM_FILE = join(DATA_DIR, "vault-claim.json");
const CLAIM_HEX_RE = /^[0-9a-f]{64}$/i;

export function isValidVaultClaimFormat(claim: unknown): claim is string {
  return typeof claim === "string" && CLAIM_HEX_RE.test(claim.trim());
}

function readStoredClaim(): StoredVaultClaim | null {
  try {
    if (!existsSync(CLAIM_FILE)) return null;
    const parsed = JSON.parse(readFileSync(CLAIM_FILE, "utf8")) as Partial<StoredVaultClaim>;
    if (
      typeof parsed.saltHex === "string" &&
      typeof parsed.hashHex === "string" &&
      parsed.saltHex.length >= 16 &&
      parsed.hashHex.length >= 64
    ) {
      return {
        saltHex: parsed.saltHex,
        hashHex: parsed.hashHex,
        claimedAt: Number(parsed.claimedAt) || Date.now(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function verifyOrPinRemoteVaultClaim(claim: string): {
  ok: boolean;
  newlyClaimed: boolean;
} {
  const normalized = claim.trim().toLowerCase();
  if (!isValidVaultClaimFormat(normalized)) {
    return { ok: false, newlyClaimed: false };
  }

  const existing = readStoredClaim();
  if (!existing) {
    const saltHex = randomBytes(16).toString("hex");
    const hashHex = scryptSync(normalized, saltHex, 32).toString("hex");
    const rec: StoredVaultClaim = { saltHex, hashHex, claimedAt: Date.now() };
    try {
      mkdirSync(DATA_DIR, { recursive: true });
      writeFileSync(CLAIM_FILE, JSON.stringify(rec, null, 2), {
        encoding: "utf8",
        mode: 0o600,
      });
    } catch {
      return { ok: false, newlyClaimed: false };
    }
    return { ok: true, newlyClaimed: true };
  }

  try {
    const derived = scryptSync(normalized, existing.saltHex, 32);
    const expected = Buffer.from(existing.hashHex, "hex");
    if (derived.length !== expected.length) {
      return { ok: false, newlyClaimed: false };
    }
    return { ok: timingSafeEqual(derived, expected), newlyClaimed: false };
  } catch {
    return { ok: false, newlyClaimed: false };
  }
}
