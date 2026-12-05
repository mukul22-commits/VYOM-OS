/* Camera & microphone consent ledger — Section 1.5.
   Camera/mic are NEVER requested at boot. They are only requested on the first
   intentional gesture (hand tracking) or first wake word, and each grant is
   recorded in the vault. Camera acquisition itself happens in the tracking
   session; this module records intent/permission state. */

import { vault } from "./vault";
import { audit } from "./audit-log";

export type ConsentKind = "camera" | "microphone" | "screen";

export interface ConsentRecord {
  kind: ConsentKind;
  grantedAt: number;
  requestedFor: string;
  granted: boolean;
}

const CONSENT_KEY = "consent.ledger";

export async function requestConsent(
  kind: ConsentKind,
  requestedFor: string
): Promise<ConsentRecord> {
  let denied = false;
  try {
    if (typeof navigator !== "undefined" && "permissions" in navigator) {
      const name =
        kind === "camera"
          ? ("camera" as PermissionName)
          : kind === "microphone"
            ? ("microphone" as PermissionName)
            : ("display-capture" as PermissionName);
      const status = await navigator.permissions.query({ name });
      denied = status.state === "denied";
    }
  } catch {
    // permission API unavailable (or screen capture not supported) — will fail on acquire
  }
  const record: ConsentRecord = {
    kind,
    grantedAt: Date.now(),
    requestedFor,
    granted: !denied,
  };
  await recordConsent(record);
  if (denied) {
    audit("consent", `${kind}-denied`, { ok: false, detail: requestedFor });
    throw new Error(`${kind} permission is denied`);
  }
  audit("consent", `${kind}-requested`, { ok: true, detail: requestedFor });
  return record;
}

async function recordConsent(record: ConsentRecord): Promise<void> {
  if (!vault.isUnlocked) return;
  const existing = await vault.getRecord(CONSENT_KEY);
  const ledger: ConsentRecord[] = existing ? JSON.parse(existing) : [];
  ledger.push(record);
  await vault.setRecord(CONSENT_KEY, JSON.stringify(ledger.slice(-200)));
}

export async function consentLedger(): Promise<ConsentRecord[]> {
  if (!vault.isUnlocked) return [];
  const raw = await vault.getRecord(CONSENT_KEY);
  return raw ? (JSON.parse(raw) as ConsentRecord[]) : [];
}

export async function revokeConsent(kind: ConsentKind): Promise<void> {
  const raw = await vault.getRecord(CONSENT_KEY);
  if (!raw) return;
  const ledger: ConsentRecord[] = JSON.parse(raw);
  await vault.setRecord(
    CONSENT_KEY,
    JSON.stringify(ledger.filter((r) => r.kind !== kind))
  );
  audit("consent", `${kind}-revoked`, { ok: true });
}
