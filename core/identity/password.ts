/* Password hashing — PBKDF2-HMAC-SHA256 via WebCrypto (P4 remediation, §3).
   Replaces the audit-flagged single-pass salted SHA-256. Stored format:

     pbkdf2$<iterations>$<saltHex>$<hashHex>

   Legacy records (bare hex produced by `sha256Hex(salt:password)`) are still
   verified for continuity and TRANSPARENTLY REHASHED on successful login, so
   every active account migrates to PBKDF2 without a reset campaign.
   Comparison is constant-time. Iterations are configurable (env override)
   with a hard floor; production default matches the vault KDF precedent. */

import { sha256Hex } from "../security/vault";

export const PBKDF2_ITERATIONS_DEFAULT = 310_000;
const PBKDF2_ITERATIONS_FLOOR = 10_000;
const SALT_BYTES = 16;
const HASH_BITS = 256;

export function pbkdf2Iterations(): number {
  const n = Number(process.env.VYOM_PBKDF2_ITERATIONS);
  if (!Number.isFinite(n)) return PBKDF2_ITERATIONS_DEFAULT;
  return Math.min(2_000_000, Math.max(PBKDF2_ITERATIONS_FLOOR, Math.floor(n)));
}

export interface PasswordRecord {
  /** Full stored hash string (pbkdf2$... format). */
  hash: string;
  /** Salt hex (also embedded in the record; kept alongside for legacy compat). */
  saltHex: string;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function pbkdf2(password: string, saltHex: string, iterations: number): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const salt = new Uint8Array(saltHex.match(/.{2}/g)!.map((h) => parseInt(h, 16)));
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    key,
    HASH_BITS
  );
  return toHex(new Uint8Array(bits));
}

/** Constant-time equality over equal-length hex strings (length is public). */
export function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Hash a new password with current policy iterations + fresh random salt. */
export async function hashPassword(password: string): Promise<PasswordRecord> {
  const saltHex = toHex(crypto.getRandomValues(new Uint8Array(SALT_BYTES)));
  const iterations = pbkdf2Iterations();
  const hashHex = await pbkdf2(password, saltHex, iterations);
  return { hash: `pbkdf2$${iterations}$${saltHex}$${hashHex}`, saltHex };
}

export interface VerifyResult {
  ok: boolean;
  /** True when the record verified but uses the weak legacy scheme and must be rehashed. */
  needsRehash: boolean;
}

/**
 * Verify a password against a stored record. Accepts both the modern
 * pbkdf2$ format and the legacy bare-hex scheme (verified against the
 * companion salt). Never throws on malformed input — returns ok:false.
 */
export async function verifyPasswordHash(password: string, storedHash: string, legacySaltHex: string): Promise<VerifyResult> {
  try {
    if (storedHash.startsWith("pbkdf2$")) {
      const [, iterStr, saltHex, hashHex] = storedHash.split("$");
      const iterations = Number(iterStr);
      if (!Number.isFinite(iterations) || !saltHex || !hashHex) return { ok: false, needsRehash: false };
      const candidate = await pbkdf2(password, saltHex, iterations);
      return { ok: constantTimeEqualHex(candidate, hashHex), needsRehash: false };
    }
    // Legacy: bare hex from sha256Hex(`${salt}:${password}`)
    const candidate = await sha256Hex(`${legacySaltHex}:${password}`);
    const ok = constantTimeEqualHex(candidate, storedHash);
    return { ok, needsRehash: ok };
  } catch {
    return { ok: false, needsRehash: false };
  }
}