/* Minimal promisified IndexedDB helper. Everything persistent in VYOM lives
   here (encrypted at rest) or in memory. No localStorage for secrets. */

export class IdbStore {
  private static instances = new Set<IdbStore>();
  private dbPromise: Promise<IDBDatabase> | null = null;
  private openDb: IDBDatabase | null = null;

  constructor(
    private readonly name: string,
    private readonly version: number,
    private readonly stores: string[]
  ) {
    IdbStore.instances.add(this);
  }

  static async closeByName(name: string): Promise<void> {
    const tasks: Promise<void>[] = [];
    for (const inst of IdbStore.instances) {
      if (inst.name === name) tasks.push(inst.close());
    }
    await Promise.all(tasks);
  }

  async close(): Promise<void> {
    const existing = this.dbPromise;
    this.dbPromise = null;
    if (this.openDb) {
      try {
        this.openDb.close();
      } catch {
        /* ignore */
      }
      this.openDb = null;
      return;
    }
    if (existing) {
      try {
        const db = await existing;
        db.close();
      } catch {
        /* ignore */
      }
    }
  }

  private db(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(this.name, this.version);
        req.onupgradeneeded = () => {
          const db = req.result;
          for (const store of this.stores) {
            if (!db.objectStoreNames.contains(store)) {
              db.createObjectStore(store);
            }
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          this.openDb = db;
          db.onversionchange = () => {
            try {
              db.close();
            } catch {
              /* ignore */
            }
            if (this.openDb === db) this.openDb = null;
            this.dbPromise = null;
          };
          resolve(db);
        };
        req.onerror = () => {
          this.dbPromise = null;
          reject(req.error);
        };
      });
    }
    return this.dbPromise;
  }

  async get<T>(store: string, key: string): Promise<T | undefined> {
    const db = await this.db();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, "readonly");
      const req = tx.objectStore(store).get(key);
      req.onsuccess = () => resolve(req.result as T | undefined);
      req.onerror = () => reject(req.error);
    });
  }

  async put(store: string, key: string, value: unknown): Promise<void> {
    const db = await this.db();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, "readwrite");
      tx.objectStore(store).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async delete(store: string, key: string): Promise<void> {
    const db = await this.db();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, "readwrite");
      tx.objectStore(store).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async keys(store: string): Promise<string[]> {
    const db = await this.db();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, "readonly");
      const req = tx.objectStore(store).getAllKeys();
      req.onsuccess = () => resolve(req.result as string[]);
      req.onerror = () => reject(req.error);
    });
  }

  async clear(store: string): Promise<void> {
    const db = await this.db();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, "readwrite");
      tx.objectStore(store).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
}
