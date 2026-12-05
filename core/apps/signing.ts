/* Manifest signing — real ECDSA P-256 signatures over a canonical manifest
   serialization, using WebCrypto. The operator's signing keypair is generated
   once and stored encrypted in the vault. Verification is mandatory before an
   app can be marked "verified"; tampered manifests or signatures fail closed.
   This is the foundation of the app trust model — there is no marketplace
   yet, so signatures are operator-issued. */

import { audit } from "../security/audit-log";
import { sha256Hex, bytesToHex, vault } from "../security/vault";
import type { AppManifest } from "./types";

export const SIGNING_ALGORITHM = "ECDSA-P256-SHA256";

export interface SigningKeyPair {
  algorithm: typeof SIGNING_ALGORITHM;
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
  keyId: string;
}

/** Deterministic JSON: sorted keys at every level, no whitespace. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

function bytesToHexLocal(buf: ArrayBuffer): string {
  return bytesToHex(new Uint8Array(buf));
}

async function importPrivateJwk(jwk: JsonWebKey): Promise<CryptoKey> {
  return crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
}

async function importPublicJwk(jwk: JsonWebKey): Promise<CryptoKey> {
  return crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
}

/** Generate a new ECDSA P-256 keypair; keyId is the SHA-256 of the public JWK. */
export async function generateSigningKeyPair(): Promise<SigningKeyPair> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const publicKeyJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const privateKeyJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const keyId = await sha256Hex(canonicalJson(publicKeyJwk));
  return { algorithm: SIGNING_ALGORITHM, publicKeyJwk, privateKeyJwk, keyId };
}

/** Sign arbitrary data — hex-encoded ECDSA signature over its canonical form. */
export async function signData(data: unknown, privateKeyJwk: JsonWebKey): Promise<string> {
  const key = await importPrivateJwk(privateKeyJwk);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(canonicalJson(data)));
  return bytesToHexLocal(sig);
}

/** Verify arbitrary data signatures. Fails CLOSED: any error → false. */
export async function verifyData(data: unknown, publicKeyJwk: JsonWebKey, signatureHex: string): Promise<boolean> {
  try {
    if (!/^[0-9a-f]+$/.test(signatureHex) || signatureHex.length % 2 !== 0) return false;
    const key = await importPublicJwk(publicKeyJwk);
    const sigBytes = new Uint8Array(signatureHex.length / 2);
    for (let i = 0; i < sigBytes.length; i++) sigBytes[i] = parseInt(signatureHex.slice(i * 2, i * 2 + 2), 16);
    return await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, sigBytes, new TextEncoder().encode(canonicalJson(data)));
  } catch {
    return false;
  }
}

/** Sign a manifest — convenience wrapper over signData. */
export async function signManifest(manifest: AppManifest, privateKeyJwk: JsonWebKey): Promise<string> {
  return signData(manifest, privateKeyJwk);
}

/** Verify a manifest signature. Fails CLOSED: any error → false. */
export async function verifyManifest(manifest: AppManifest, publicKeyJwk: JsonWebKey, signatureHex: string): Promise<boolean> {
  return verifyData(manifest, publicKeyJwk, signatureHex);
}

// ---- operator keypair (vault-persisted) --------------------------------------

const OPERATOR_KEY_RECORD = "apps.signing.operator";
let cachedPair: SigningKeyPair | null = null;

/** Load (or lazily create) the operator signing keypair. Requires unlocked vault. */
export async function ensureOperatorSigningKey(): Promise<SigningKeyPair> {
  if (cachedPair) return cachedPair;
  const stored = await vault.getRecord(OPERATOR_KEY_RECORD);
  if (stored) {
    cachedPair = JSON.parse(stored) as SigningKeyPair;
    return cachedPair;
  }
  const pair = await generateSigningKeyPair();
  await vault.setRecord(OPERATOR_KEY_RECORD, JSON.stringify(pair));
  cachedPair = pair;
  audit("apps", "signing:key-generated", { ok: true, detail: `keyId=${pair.keyId.slice(0, 16)}…` });
  return pair;
}

export function operatorKeyId(): string | null {
  return cachedPair?.keyId ?? null;
}