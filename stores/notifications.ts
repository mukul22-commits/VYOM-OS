/* Spatial notifications — transient toasts. Auto-dismiss, capped queue,
   kinds map to the HUD palette. Purely local; nothing is transmitted. */

import { create } from "zustand";

export type NotificationKind = "info" | "success" | "warn" | "critical";

export interface Notification {
  id: number;
  kind: NotificationKind;
  title: string;
  message?: string;
  at: number;
}

interface NotificationState {
  items: Notification[];
  enabled: boolean;
  push: (kind: NotificationKind, title: string, message?: string) => void;
  dismiss: (id: number) => void;
  setEnabled: (v: boolean) => void;
}

let nextId = 1;

export const useNotificationStore = create<NotificationState>((set, get) => ({
  items: [],
  enabled: true,

  push: (kind, title, message) => {
    if (!get().enabled) return;
    const id = nextId++;
    const item: Notification = { id, kind, title, message, at: Date.now() };
    set((s) => ({ items: [...s.items.slice(-3), item] }));
    const ttl = kind === "critical" ? 8000 : kind === "warn" ? 6500 : 4500;
    setTimeout(() => get().dismiss(id), ttl);
  },

  dismiss: (id) => set((s) => ({ items: s.items.filter((n) => n.id !== id) })),

  setEnabled: (enabled) => set({ enabled }),
}));