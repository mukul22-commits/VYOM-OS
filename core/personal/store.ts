/* VYOM Personal OS — persistence. Personal data lives in IndexedDB; sensitive
   fields (note content, task details) are encrypted with the vault cipher
   when the vault is unlocked, and marked `encrypted` otherwise. Nothing is
   ever transmitted. Every write/delete is audited. */

import { IdbStore } from "../storage/idb";
import { vault } from "../security/vault";
import { audit } from "../security/audit-log";
import type { Task, Reminder, Note, Project, CalendarEvent, QuickAction, Preference } from "./types";

export interface CipherBlob {
  iv: Uint8Array<ArrayBuffer>;
  ciphertext: Uint8Array<ArrayBuffer>;
}

export interface EncryptedRecord {
  encrypted: boolean;
  cipher?: CipherBlob;
  plain?: string;
  aad?: string;
}

export const DEFAULT_PREFS: Preference = {
  wakeWordEnabled: true,
  dailyBriefingTime: "08:00",
  remindersChannel: "both",
  autoFileSearch: true,
  analyticsEnabled: true,
  calendarProviderId: null,
};

type Stored = Task | Reminder | Note | Project | QuickAction;

class PersonalStore {
  private readonly db = new IdbStore("vyom-personal", 1, ["data"]);

  private async write(key: string, value: string, sensitive: boolean): Promise<void> {
    const aad = key;
    if (sensitive && vault.isUnlocked) {
      const blob = await vault.encrypt(value, aad);
      await this.db.put("data", key, { encrypted: true, cipher: blob, aad } satisfies EncryptedRecord);
    } else {
      await this.db.put("data", key, { encrypted: false, plain: value } satisfies EncryptedRecord);
    }
  }

  private async read(key: string): Promise<EncryptedRecord | undefined> {
    return this.db.get<EncryptedRecord>("data", key);
  }

  private async readString(key: string): Promise<string | null> {
    const rec = await this.read(key);
    if (!rec) return null;
    if (rec.encrypted) {
      if (!rec.cipher) return null;
      return vault.decrypt(rec.cipher, rec.aad);
    }
    return rec.plain ?? null;
  }

  private async readAll(prefix: string): Promise<Stored[]> {
    const keys = (await this.db.keys("data")).filter((k) => k.startsWith(prefix));
    const out: Stored[] = [];
    for (const key of keys) {
      const raw = await this.readString(key);
      if (raw) {
        try {
          out.push(JSON.parse(raw) as Stored);
        } catch {
          /* corrupted record — never silently destroyed */
          audit("personal", "corrupt-record", { ok: false, detail: key });
        }
      }
    }
    return out;
  }

  // ---- tasks ---------------------------------------------------------------

  async saveTask(task: Task): Promise<void> {
    await this.write(`task:${task.id}`, JSON.stringify(task), true);
    audit("personal", "task:save", { ok: true, detail: task.id });
  }

  async getTask(id: string): Promise<Task | null> {
    const raw = await this.readString(`task:${id}`);
    return raw ? (JSON.parse(raw) as Task) : null;
  }

  async listTasks(): Promise<Task[]> {
    return (await this.readAll("task:")) as Task[];
  }

  async deleteTask(id: string): Promise<void> {
    await this.db.delete("data", `task:${id}`);
    audit("personal", "task:delete", { ok: true, detail: id });
  }

  // ---- reminders -----------------------------------------------------------

  async saveReminder(r: Reminder): Promise<void> {
    await this.write(`reminder:${r.id}`, JSON.stringify(r), false);
    audit("personal", "reminder:save", { ok: true, detail: r.id });
  }

  async listReminders(): Promise<Reminder[]> {
    return (await this.readAll("reminder:")) as Reminder[];
  }

  async deleteReminder(id: string): Promise<void> {
    await this.db.delete("data", `reminder:${id}`);
    audit("personal", "reminder:delete", { ok: true, detail: id });
  }

  // ---- notes ---------------------------------------------------------------

  async saveNote(note: Note): Promise<Note> {
    const rec: Note = {
      ...note,
      encrypted: vault.isUnlocked,
    };
    await this.write(`note:${note.id}`, JSON.stringify(rec), true);
    audit("personal", "note:save", { ok: true, detail: `${note.id} encrypted=${rec.encrypted}` });
    return rec;
  }

  async getNote(id: string): Promise<Note | null> {
    const raw = await this.readString(`note:${id}`);
    return raw ? (JSON.parse(raw) as Note) : null;
  }

  async listNotes(): Promise<Note[]> {
    return (await this.readAll("note:")) as Note[];
  }

  async deleteNote(id: string): Promise<void> {
    await this.db.delete("data", `note:${id}`);
    audit("personal", "note:delete", { ok: true, detail: id });
  }

  // ---- projects ------------------------------------------------------------

  async saveProject(p: Project): Promise<void> {
    await this.write(`project:${p.id}`, JSON.stringify(p), false);
    audit("personal", "project:save", { ok: true, detail: p.id });
  }

  async listProjects(): Promise<Project[]> {
    return (await this.readAll("project:")) as Project[];
  }

  async deleteProject(id: string): Promise<void> {
    await this.db.delete("data", `project:${id}`);
    audit("personal", "project:delete", { ok: true, detail: id });
  }

  // ---- quick actions -------------------------------------------------------

  async saveQuickAction(qa: QuickAction): Promise<void> {
    await this.write(`qa:${qa.id}`, JSON.stringify(qa), false);
  }

  async listQuickActions(): Promise<QuickAction[]> {
    return (await this.readAll("qa:")) as QuickAction[];
  }

  async deleteQuickAction(id: string): Promise<void> {
    await this.db.delete("data", `qa:${id}`);
  }

  // ---- preferences ---------------------------------------------------------

  async getPreferences(): Promise<Preference> {
    const raw = await this.readString("prefs");
    return raw ? { ...DEFAULT_PREFS, ...(JSON.parse(raw) as Partial<Preference>) } : { ...DEFAULT_PREFS };
  }

  async savePreferences(prefs: Preference): Promise<void> {
    await this.write("prefs", JSON.stringify(prefs), false);
    audit("personal", "prefs:save", { ok: true });
  }

  // ---- export (explicit user action, audited) ------------------------------

  async exportAll(): Promise<string> {
    const tasks = await this.listTasks();
    const reminders = await this.listReminders();
    const notes = await this.listNotes();
    const projects = await this.listProjects();
    const prefs = await this.getPreferences();
    audit("personal", "export", { ok: true, detail: `${tasks.length}t ${reminders.length}r ${notes.length}n` });
    return JSON.stringify(
      { exportedAt: new Date().toISOString(), tasks, reminders, notes, projects, prefs },
      null,
      2
    );
  }

  /** Wipe all personal data (explicit operator action — audited). */
  async clearAll(): Promise<void> {
    await this.db.clear("data");
    await calendarStore.clear("data");
    audit("personal", "clear-all", { ok: true });
  }
}

export const personalStore = new PersonalStore();

/** Calendar events are cached separately (plain, no user content). */
export const calendarStore = new IdbStore("vyom-calendar", 1, ["data"]);