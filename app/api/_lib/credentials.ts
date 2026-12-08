/* WebAuthn credential store — server-side only.
   Registered passkeys live in .data/credentials.json (gitignored). Credential
   public keys are stored here; vault secrets never touch this file. */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

interface StoredCredential {
  id: string;
  publicKey: Uint8Array<ArrayBuffer>;
  counter: number;
  transports: AuthenticatorTransport[];
  userId: string;
  username: string;
  registeredAt: string;
}

const FILE = join(process.cwd(), ".data", "credentials.json");

export type { StoredCredential };

function readAll(): Record<string, StoredCredential> {
  try {
    return JSON.parse(readFileSync(FILE, "utf8"));
  } catch {
    return {};
  }
}

function writeAll(data: Record<string, StoredCredential>): void {
  mkdirSync(join(process.cwd(), ".data"), { recursive: true, mode: 0o700 });
  writeFileSync(FILE, JSON.stringify(data, null, 2), { mode: 0o600 });
}

export function listCredentials(userId: string): StoredCredential[] {
  return Object.values(readAll()).filter((c) => c.userId === userId);
}

export function allCredentials(): StoredCredential[] {
  return Object.values(readAll());
}

export function getCredential(id: string): StoredCredential | undefined {
  return readAll()[id];
}

export function saveCredential(
  id: string,
  cred: Omit<StoredCredential, "registeredAt">
): void {
  const all = readAll();
  all[id] = { ...cred, registeredAt: new Date().toISOString() };
  writeAll(all);
}

export function updateCounter(id: string, counter: number): void {
  const all = readAll();
  if (all[id]) {
    all[id].counter = counter;
    writeAll(all);
  }
}
