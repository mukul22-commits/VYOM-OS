/* VYOM Communication & AI Receptionist — encrypted-at-rest IndexedDB store.
   Sensitive message bodies and contact notes are AES-256-GCM encrypted with
   the vault cipher (bound via AAD) whenever the vault is unlocked. */

import { IdbStore } from "../storage/idb";
import { vault } from "../security/vault";
import { audit } from "../security/audit-log";
import type {
  CommMessage,
  Contact,
  ReceptionistEvent,
  ReceptionistPolicy,
} from "./types";

interface CipherBlob {
  iv: Uint8Array<ArrayBuffer>;
  ciphertext: Uint8Array<ArrayBuffer>;
}

interface EncryptedRecord {
  encrypted: boolean;
  cipher?: CipherBlob;
  plain?: string;
  aad?: string;
}

export const DEFAULT_RECEPTIONIST_POLICY: ReceptionistPolicy = {
  mode: "auto-draft",
  personaTone: "concise-executive",
  vipAlwaysEscalate: true,
  autoArchiveSpam: false,
  quietHoursEnabled: false,
  quietStartHour: 22,
  quietEndHour: 7,
  escalationKeywords: ["urgent", "incident", "breach", "invoice", "contract", "deadline"],
  updatedAt: 0,
};

type Stored = CommMessage | Contact | ReceptionistEvent;

class CommsStore {
  private readonly db = new IdbStore("vyom-comms", 1, ["data"]);

  private async write(key: string, value: string, sensitive: boolean): Promise<void> {
    const aad = key;
    if (sensitive && vault.isUnlocked) {
      const cipher = await vault.encrypt(value, aad);
      await this.db.put("data", key, { encrypted: true, cipher, aad } satisfies EncryptedRecord);
    } else {
      await this.db.put("data", key, { encrypted: false, plain: value } satisfies EncryptedRecord);
    }
  }

  private async readString(key: string): Promise<string | null> {
    const rec = await this.db.get<EncryptedRecord>("data", key);
    if (!rec) return null;
    if (rec.encrypted) {
      if (!rec.cipher) return null;
      return vault.decrypt(rec.cipher, rec.aad);
    }
    return rec.plain ?? null;
  }

  private async readAll<T extends Stored>(prefix: string): Promise<T[]> {
    const keys = (await this.db.keys("data")).filter((k) => k.startsWith(prefix));
    const out: T[] = [];
    for (const key of keys) {
      const raw = await this.readString(key);
      if (raw) {
        try {
          out.push(JSON.parse(raw) as T);
        } catch {
          audit("comms", "corrupt-record", { ok: false, detail: key });
        }
      }
    }
    return out;
  }

  // ---- messages ------------------------------------------------------------

  async saveMessage(msg: CommMessage): Promise<CommMessage> {
    const rec: CommMessage = { ...msg, encrypted: vault.isUnlocked };
    await this.write(`msg:${rec.id}`, JSON.stringify(rec), true);
    return rec;
  }

  async getMessage(id: string): Promise<CommMessage | null> {
    const raw = await this.readString(`msg:${id}`);
    return raw ? (JSON.parse(raw) as CommMessage) : null;
  }

  async listMessages(): Promise<CommMessage[]> {
    const list = await this.readAll<CommMessage>("msg:");
    return list.sort((a, b) => b.receivedAt - a.receivedAt);
  }

  async deleteMessage(id: string): Promise<void> {
    await this.db.delete("data", `msg:${id}`);
    audit("comms", "msg:delete", { ok: true, detail: id });
  }

  // ---- contacts ------------------------------------------------------------

  async saveContact(contact: Contact): Promise<void> {
    await this.write(`contact:${contact.id}`, JSON.stringify(contact), true);
    audit("comms", "contact:save", { ok: true, detail: `${contact.id}:${contact.tier}` });
  }

  async listContacts(): Promise<Contact[]> {
    const list = await this.readAll<Contact>("contact:");
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }

  async deleteContact(id: string): Promise<void> {
    await this.db.delete("data", `contact:${id}`);
    audit("comms", "contact:delete", { ok: true, detail: id });
  }

  // ---- receptionist policy -------------------------------------------------

  async getPolicy(): Promise<ReceptionistPolicy> {
    const raw = await this.readString("policy");
    if (!raw) return { ...DEFAULT_RECEPTIONIST_POLICY };
    return {
      ...DEFAULT_RECEPTIONIST_POLICY,
      ...(JSON.parse(raw) as Partial<ReceptionistPolicy>),
    };
  }

  async savePolicy(policy: ReceptionistPolicy): Promise<void> {
    await this.write("policy", JSON.stringify(policy), false);
    audit("comms", "policy:save", { ok: true, detail: policy.mode });
  }

  // ---- decision ledger -----------------------------------------------------

  async recordEvent(event: ReceptionistEvent): Promise<void> {
    await this.write(`event:${event.ts}:${event.id}`, JSON.stringify(event), true);
  }

  async listEvents(limit = 100): Promise<ReceptionistEvent[]> {
    const list = await this.readAll<ReceptionistEvent>("event:");
    return list.sort((a, b) => b.ts - a.ts).slice(0, limit);
  }

  // ---- wipe ----------------------------------------------------------------

  async clearAll(): Promise<void> {
    await this.db.clear("data");
    audit("comms", "clear-all", { ok: true });
  }
}

export const commsStore = new CommsStore();
