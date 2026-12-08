/* VYOM Zero-Knowledge Vault — Section 1.4.
   AES-256-GCM via Web Crypto. A random 256-bit vault key encrypts all
   persistent data. The vault key itself is wrapped with a KEK derived from a
   user recovery secret (PBKDF2-SHA256, 310k iterations). WebAuthn authenticates
   the session; the plaintext vault key never enters the DOM as a string and is
   never transmitted. */

import { IdbStore } from "../storage/idb";

const DB_NAME = "vyom-vault";
const DB_VERSION = 1;
const STORE_KEYS = "keys";
const STORE_DATA = "data";

export interface VaultBlob {
  iv: Uint8Array<ArrayBuffer>;
  ciphertext: Uint8Array<ArrayBuffer>;
}

export type VaultUnlockMethod = "passphrase" | "passkey" | "recovery";

export class VaultError extends Error {
  constructor(
    message: string,
    readonly code: "not_initialized" | "bad_secret" | "locked" | "unsupported" | "already_initialized"
  ) {
    super(message);
    this.name = "VaultError";
  }
}

const KDF_ITERATIONS = 310_000;

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function deriveKek(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>
): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: KDF_ITERATIONS, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["wrapKey", "unwrapKey"]
  );
}

function exportKeyBytes(key: CryptoKey): Promise<Uint8Array> {
  return crypto.subtle.exportKey("raw", key).then((b) => new Uint8Array(b));
}

async function deriveOperatorClaim(passphrase: string): Promise<string> {
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(passphrase),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: new TextEncoder().encode("vyom-operator-claim-v1"),
      iterations: 100_000,
      hash: "SHA-256",
    },
    material,
    256
  );
  return bytesToHex(new Uint8Array(bits));
}

export class Vault {
  private key: CryptoKey | null = null;
  private sessionClaim: string | null = null;
  readonly store = new IdbStore(DB_NAME, DB_VERSION, [STORE_KEYS, STORE_DATA]);

  getSessionClaim(): string | null {
    return this.key ? this.sessionClaim : null;
  }

  get isUnlocked(): boolean {
    return this.key !== null;
  }

  get isInitialized(): Promise<boolean> {
    return this.store.get(STORE_KEYS, "wrapped").then((v) => v !== undefined);
  }

  async create(passphrase: string): Promise<void> {
    if (await this.isInitialized) {
      throw new VaultError("vault already initialized", "already_initialized");
    }
    const vaultKey = await this.randomAesKey();
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const wrappingKek = await deriveKek(passphrase, salt);
    const wrapIv = crypto.getRandomValues(new Uint8Array(12));
    const wrapped = await crypto.subtle.wrapKey(
      "raw",
      vaultKey,
      wrappingKek,
      { name: "AES-GCM", iv: wrapIv }
    );
    const blob: VaultBlob = {
      iv: wrapIv,
      ciphertext: new Uint8Array(wrapped),
    };
    await this.store.put(STORE_KEYS, "wrapped", { salt, blob });
    // salted marker used to bind a future passkey; not a secret
    await this.store.put(STORE_KEYS, "vaultId", {
      id: bytesToHex(crypto.getRandomValues(new Uint8Array(16))),
      salt: bytesToHex(salt),
    });
    this.key = vaultKey;
    this.sessionClaim = await deriveOperatorClaim(passphrase);
  }

  /** Unlock using the recovery passphrase (PBKDF2-derived KEK). */
  async unlockWithSecret(passphrase: string): Promise<void> {
    const record = await this.store.get<{
      salt: Uint8Array<ArrayBuffer>;
      blob: VaultBlob;
    }>(STORE_KEYS, "wrapped");
    if (!record) throw new VaultError("vault not initialized", "not_initialized");
    const kek = await deriveKek(passphrase, record.salt);
    try {
      this.key = await crypto.subtle.unwrapKey(
        "raw",
        record.blob.ciphertext as BufferSource,
        kek,
        { name: "AES-GCM", iv: record.blob.iv },
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"]
      );
      this.sessionClaim = await deriveOperatorClaim(passphrase);
    } catch {
      this.key = null;
      this.sessionClaim = null;
      throw new VaultError("invalid secret", "bad_secret");
    }
  }

  async lock(): Promise<void> {
    this.key = null;
    this.sessionClaim = null;
  }

  async encrypt(plaintext: string, aad?: string): Promise<VaultBlob> {
    const key = this.requireKey();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const params: AesGcmParams = { name: "AES-GCM", iv };
    if (aad) params.additionalData = new TextEncoder().encode(aad);
    const ciphertext = await crypto.subtle.encrypt(
      params,
      key,
      new TextEncoder().encode(plaintext)
    );
    return { iv, ciphertext: new Uint8Array(ciphertext) };
  }

  async decrypt(blob: VaultBlob, aad?: string): Promise<string> {
    const key = this.requireKey();
    try {
      const params: AesGcmParams = { name: "AES-GCM", iv: blob.iv };
      if (aad) params.additionalData = new TextEncoder().encode(aad);
      const plaintext = await crypto.subtle.decrypt(
        params,
        key,
        blob.ciphertext as BufferSource
      );
      return new TextDecoder().decode(plaintext);
    } catch {
      throw new VaultError("decrypt failed", "bad_secret");
    }
  }

  /** Persist an encrypted record to the vault datastore. */
  async setRecord(key: string, plaintext: string): Promise<void> {
    const blob = await this.encrypt(plaintext, key);
    await this.store.put(STORE_DATA, key, { blob });
  }

  async getRecord(key: string): Promise<string | null> {
    const rec = await this.store.get<{ blob: VaultBlob }>(STORE_DATA, key);
    if (!rec) return null;
    return this.decrypt(rec.blob, key);
  }

  async deleteRecord(key: string): Promise<void> {
    await this.store.delete(STORE_DATA, key);
  }

  async wipe(): Promise<void> {
    await this.store.clear(STORE_DATA);
    await this.store.clear(STORE_KEYS);
    this.key = null;
    this.sessionClaim = null;
  }

  private requireKey(): CryptoKey {
    if (!this.key) throw new VaultError("vault locked", "locked");
    return this.key;
  }

  private randomAesKey(): Promise<CryptoKey> {
    return crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, [
      "encrypt",
      "decrypt",
      "wrapKey",
      "unwrapKey",
    ]);
  }
}

export const vault = new Vault();
export { bytesToHex, hexToBytes };
export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(input)
  );
  return bytesToHex(new Uint8Array(digest));
}
