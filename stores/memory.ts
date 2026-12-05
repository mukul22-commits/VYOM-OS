"use client";

/* Memory inspection UI state — thin bridge to core/memory. Every destructive
   or sensitive action stays explicit in the panel (confirm clicks). */

import { create } from "zustand";
import { memoryOS } from "@/core/memory";
import type { MemoryEntry, MemorySettings } from "@/core/memory/types";

interface MemoryState {
  entries: MemoryEntry[];
  settings: MemorySettings | null;
  loading: boolean;
  refresh(): Promise<void>;
  approve(id: string, approved: boolean): Promise<void>;
  deleteEntry(id: string): Promise<void>;
  setEnabled(enabled: boolean): Promise<void>;
  saveSettings(settings: MemorySettings): Promise<void>;
}

export const useMemoryStore = create<MemoryState>((set, get) => ({
  entries: [],
  settings: null,
  loading: false,

  refresh: async () => {
    set({ loading: true });
    try {
      const [entries, settings] = await Promise.all([memoryOS.list(), memoryOS.settings.get()]);
      set({ entries, settings, loading: false });
    } catch {
      set({ loading: false });
    }
  },

  approve: async (id, approved) => {
    await memoryOS.approve(id, approved);
    await get().refresh();
  },

  deleteEntry: async (id) => {
    await memoryOS.delete(id);
    await get().refresh();
  },

  setEnabled: async (enabled) => {
    await memoryOS.settings.setEnabled(enabled);
    await get().refresh();
  },

  saveSettings: async (settings) => {
    await memoryOS.settings.save(settings);
    await get().refresh();
  },
}));