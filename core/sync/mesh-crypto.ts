/* Mesh crypto — REAL cross-device envelope encryption. Each device's vault
   key is independent and random, so vault-sealed payloads could never be
   opened by another device. Instead, every device derives the SAME AES-256
  -GCM sync key from the shared pairing secret via PBKDF2 (the secret itself
   is never transmitted or stored). Envelopes sealed with this key can be
   opened by any device that was paired with the same secret — and by nobody
   else. This is the honest foundation for multi-device sync. */

import { sha256Hex } from "../security/vault";

export const MESH_KDF_SALT = "vyom-mesh-kdf-v1";
export const MESH_KDF_ITERATIONS = 120_000;

/** Derive the shared mesh sync key from the pairing secret (AES-GCM 256).
    Extractable so devices can fingerprint it (never transmitted). */
export async function deriveMeshKey(pairingSecret: string): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(pairingSecret), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: new TextEncoder().encode(MESH_KDF_SALT), iterations: MESH_KDF_ITERATIONS, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"]
  );
}

/**
 * Fingerprint of the derived key — lets two devices verify they hold the same
 * mesh key WITHOUT transmitting the secret or the key itself.
 */
export async function meshKeyFingerprint(pairingSecret: string): Promise<string> {
  const key = await deriveMeshKey(pairingSecret);
  const raw = await crypto.subtle.exportKey("raw", key);
  return sha256Hex(Array.from(new Uint8Array(raw), (b) => b.toString(16).padStart(2, "0")).join(""));
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(hex.length / 2) as Uint8Array<ArrayBuffer>;
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** Seal a payload for mesh transport using the pairing-derived key. */
export async function sealForMesh(plaintext: string, pairingSecret: string, aad: string): Promise<{ payload: string; nonce: string }> {
  if (!pairingSecret) throw new Error("mesh sealing refused: pairing secret required");
  const key = await deriveMeshKey(pairingSecret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(aad) }, key, new TextEncoder().encode(plaintext));
  return { payload: toHex(new Uint8Array(ciphertext)), nonce: toHex(iv) };
}

/** Open a mesh payload. Fails closed on wrong secret, tampering, or AAD mismatch. */
export async function openForMesh(payload: string, nonce: string, pairingSecret: string, aad: string): Promise<string> {
  if (!pairingSecret) throw new Error("mesh opening refused: pairing secret required");
  if (!/^[0-9a-f]+$/.test(payload) || !/^[0-9a-f]+$/.test(nonce)) throw new Error("mesh open failed: malformed envelope");
  const key = await deriveMeshKey(pairingSecret);
  try {
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromHex(nonce), additionalData: new TextEncoder().encode(aad) },
      key,
      fromHex(payload)
    );
    return new TextDecoder().decode(plaintext);
  } catch {
    throw new Error("mesh open failed: wrong pairing secret or tampered envelope");
  }
}