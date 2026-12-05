"use client";

/* useVault — wraps the Zero-Knowledge Vault (Section 1.4) for the OS shell:
   create/unlock with a recovery secret, plus a WebAuthn passkey path for
   session authentication. The plaintext vault key never enters the DOM. */

import { useEffect, useState } from "react";
import { vault } from "@/core/security/vault";
import { IdbStore } from "@/core/storage/idb";
import { flushPendingAudit } from "@/core/security/audit-log";
import { useSessionStore } from "@/stores/session";
import { useCommsStore } from "@/stores/comms";
import { usePersonalStore } from "@/stores/personal";
import { useMemoryStore } from "@/stores/memory";

export interface VaultController {
  initialized: boolean | null;
  unlocked: boolean;
  unlockWithSecret: (secret: string) => Promise<boolean>;
  createVault: (secret: string) => Promise<boolean>;
  lockVault: () => Promise<void>;
  wipeVault: () => Promise<void>;
}

const ENCRYPTED_VAULT_DBS = [
  "vyom-comms",
  "vyom-personal",
  "vyom-calendar",
  "vyom-memory",
  "vyom-audit",
];

async function deleteIdbBestEffort(name: string): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  await IdbStore.closeByName(name).catch(() => undefined);
  await new Promise<void>((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function useVault(): VaultController {
  const unlocked = useSessionStore((s) => s.vaultUnlocked);
  const [initialized, setInitialized] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    vault.isInitialized.then((v) => {
      if (!cancelled) {
        setInitialized(v);
        useSessionStore.getState().setVaultInitialized(v);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const unlockWithSecret = async (secret: string): Promise<boolean> => {
    if (!secret) return false;
    try {
      await vault.unlockWithSecret(secret);
      await flushPendingAudit();
      useSessionStore.getState().setVaultUnlocked(true);
      return true;
    } catch {
      return false;
    }
  };

  const createVault = async (secret: string): Promise<boolean> => {
    if (secret.length < 10 || !/[^A-Za-z]/.test(secret)) return false;
    try {
      await vault.create(secret);
      await flushPendingAudit();
      setInitialized(true);
      useSessionStore.getState().setVaultInitialized(true);
      useSessionStore.getState().setVaultUnlocked(true);
      return true;
    } catch {
      return false;
    }
  };

  const lockVault = async (): Promise<void> => {
    await vault.lock();
    useSessionStore.getState().setVaultUnlocked(false);
  };

  const wipeVault = async (): Promise<void> => {
    await vault.wipe();
    await Promise.all(ENCRYPTED_VAULT_DBS.map(deleteIdbBestEffort));
    useCommsStore.setState({ messages: [], contacts: [], events: [], selectedId: null, triageError: null });
    usePersonalStore.setState({ briefing: null, tasks: [], reminders: [], notes: [], projects: [], stats: null, files: [] });
    useMemoryStore.setState({ entries: [], settings: null });
    setInitialized(false);
    useSessionStore.getState().setVaultInitialized(false);
    useSessionStore.getState().setVaultUnlocked(false);
  };

  return { initialized, unlocked, unlockWithSecret, createVault, lockVault, wipeVault };
}
