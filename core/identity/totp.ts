/* RFC 6238 TOTP (time-based one-time passwords) — P3 remediation, §3.
   Real cryptographic MFA via WebCrypto HMAC-SHA-1 over a base32 secret,
   replacing the audit-flagged length-only check. Verification allows a
   ±1 step clock window and rejects replays of an already-used timestep
   (callers persist `lastUsedStep` per account). */

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const TOTP_STEP_SECONDS = 30;
export const TOTP_DIGITS = 6;
export const TOTP_WINDOW = 1;

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(encoded: string): Uint8Array {
  const clean = encoded.toUpperCase().replace(/=+$/, "").replace(/\s/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) throw new Error("invalid base32 character");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

/** Generate a fresh TOTP secret (160 bits, standard authenticator size). */
export function generateTotpSecret(): string {
  return base32Encode(crypto.getRandomValues(new Uint8Array(20)));
}

/** otpauth:// URI for QR provisioning into authenticator apps. */
export function otpauthUri(secret: string, accountLabel: string, issuer = "VYOM"): string {
  return (
    `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(accountLabel)}` +
    `?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_STEP_SECONDS}`
  );
}

async function hotp(secretBase32: string, counter: number): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    base32Decode(secretBase32) as unknown as ArrayBuffer,
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"]
  );
  const msg = new Uint8Array(8);
  // big-endian 64-bit counter (JS-safe up to 2^53)
  let c = counter;
  for (let i = 7; i >= 0; i--) {
    msg[i] = Number(c % 256);
    c = Math.floor(c / 256);
  }
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg as unknown as ArrayBuffer));
  const offset = mac[mac.length - 1] & 0x0f;
  const bin =
    ((mac[offset] & 0x7f) << 24) |
    (mac[offset + 1] << 16) |
    (mac[offset + 2] << 8) |
    mac[offset + 3];
  return String(bin % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, "0");
}

/** Compute the TOTP code for a given wall-clock time (ms). Exposed for tests. */
export async function totpCodeAt(secretBase32: string, timeMs: number = Date.now()): Promise<string> {
  return hotp(secretBase32, Math.floor(timeMs / 1000 / TOTP_STEP_SECONDS));
}

export interface TotpVerifyResult {
  ok: boolean;
  /** The matched timestep when ok (caller persists it for replay rejection). */
  step: number | null;
}

/**
 * Verify a 6-digit code against the secret with a ±window step tolerance.
 * `lastUsedStep` is the most recent accepted timestep for this account;
 * any timestep <= it is rejected as a replay.
 */
export async function verifyTotpCode(
  secretBase32: string,
  code: string,
  lastUsedStep: number | null,
  timeMs: number = Date.now()
): Promise<TotpVerifyResult> {
  if (!/^\d{6}$/.test(code)) return { ok: false, step: null };
  const current = Math.floor(timeMs / 1000 / TOTP_STEP_SECONDS);
  for (let drift = -TOTP_WINDOW; drift <= TOTP_WINDOW; drift++) {
    const step = current + drift;
    if (step < 0) continue;
    if (lastUsedStep !== null && step <= lastUsedStep) continue; // replay / old window
    const expected = await hotp(secretBase32, step);
    if (expected === code) return { ok: true, step };
  }
  return { ok: false, step: null };
}