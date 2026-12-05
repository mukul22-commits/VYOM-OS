/* Client store for VYOM Communication Hub & AI Receptionist.
   Wraps core/comms persistence, deterministic policy evaluation, and the
   server-side Gemini 4 Hydrogen triage route (/api/comms/receptionist). */

import { create } from "zustand";
import {
  commsStore,
  DEFAULT_RECEPTIONIST_POLICY,
  receiveMessage as receiveLocalMessage,
  applyTriageOutput,
  authorizeAndSendReply,
  dismissDraft as dismissLocalDraft,
  escalateMessage as escalateLocalMessage,
  archiveMessage as archiveLocalMessage,
  convertMessageToTask as convertLocalTask,
  upsertContact,
  type CommChannel,
  type CommMessage,
  type Contact,
  type ContactTier,
  type ReceptionistEvent,
  type ReceptionistPolicy,
  type ReceptionistTriageResult,
} from "@/core/comms";
import { usePersonalStore } from "./personal";

interface CommsState {
  messages: CommMessage[];
  contacts: Contact[];
  policy: ReceptionistPolicy;
  events: ReceptionistEvent[];
  selectedId: string | null;
  loading: boolean;
  triagingId: string | null;
  triageError: string | null;

  refresh: () => Promise<void>;
  selectMessage: (id: string | null) => void;
  receiveMessage: (input: {
    channel: CommChannel;
    senderName: string;
    senderHandle: string;
    subject: string;
    body: string;
    autoTriage?: boolean;
  }) => Promise<CommMessage>;
  runAiTriage: (messageId: string) => Promise<void>;
  authorizeSend: (messageId: string, replyBody: string) => Promise<void>;
  dismissDraft: (messageId: string) => Promise<void>;
  escalate: (messageId: string, reason: string) => Promise<void>;
  archive: (messageId: string) => Promise<void>;
  convertToTask: (messageId: string) => Promise<void>;
  saveContact: (input: {
    id?: string;
    name: string;
    handle: string;
    channel: CommChannel;
    tier: ContactTier;
    organization?: string;
    notes?: string;
  }) => Promise<void>;
  deleteContact: (id: string) => Promise<void>;
  savePolicy: (patch: Partial<ReceptionistPolicy>) => Promise<void>;
  clearError: () => void;
}

export const useCommsStore = create<CommsState>((set, get) => ({
  messages: [],
  contacts: [],
  policy: { ...DEFAULT_RECEPTIONIST_POLICY },
  events: [],
  selectedId: null,
  loading: false,
  triagingId: null,
  triageError: null,

  refresh: async () => {
    set({ loading: true });
    try {
      const [messages, contacts, policy, events] = await Promise.all([
        commsStore.listMessages(),
        commsStore.listContacts(),
        commsStore.getPolicy(),
        commsStore.listEvents(100),
      ]);
      const currentSelected = get().selectedId;
      const validSelected =
        currentSelected && messages.some((m) => m.id === currentSelected)
          ? currentSelected
          : (messages[0]?.id ?? null);
      set({ messages, contacts, policy, events, selectedId: validSelected });
    } finally {
      set({ loading: false });
    }
  },

  selectMessage: (id) => set({ selectedId: id, triageError: null }),

  receiveMessage: async (input) => {
    const { message, evaluation } = await receiveLocalMessage({
      channel: input.channel,
      senderName: input.senderName,
      senderHandle: input.senderHandle,
      subject: input.subject,
      body: input.body,
    });
    await get().refresh();
    set({ selectedId: message.id, triageError: null });
    if (input.autoTriage && evaluation.eligibleForAiDraft) {
      await get().runAiTriage(message.id);
    }
    return message;
  },

  runAiTriage: async (messageId) => {
    const msg = get().messages.find((m) => m.id === messageId) ?? (await commsStore.getMessage(messageId));
    if (!msg) return;
    const contact = get().contacts.find((c) => c.id === msg.contactId) ?? null;
    const policy = get().policy;

    set({ triagingId: messageId, triageError: null });
    try {
      const res = await fetch("/api/comms/receptionist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          senderName: msg.senderName,
          senderHandle: msg.senderHandle,
          channel: msg.channel,
          subject: msg.subject,
          body: msg.body,
          contactTier: contact?.tier ?? "unknown",
          personaTone: policy.personaTone,
          policyMode: policy.mode,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        triage?: ReceptionistTriageResult;
        error?: string;
      };
      if (!res.ok || !data.triage) {
        const msgText =
          res.status === 401
            ? "Session authentication required for server AI triage (unlock via passkey or local session)."
            : res.status === 503
              ? "Server Gemini API key is not configured for AI receptionist triage."
              : data.error ?? `AI receptionist triage failed (${res.status})`;
        set({ triageError: msgText });
        return;
      }
      await applyTriageOutput(messageId, data.triage);
      await get().refresh();
    } catch (err) {
      set({ triageError: err instanceof Error ? err.message : String(err) });
    } finally {
      set({ triagingId: null });
    }
  },

  authorizeSend: async (messageId, replyBody) => {
    await authorizeAndSendReply(messageId, replyBody);
    await get().refresh();
  },

  dismissDraft: async (messageId) => {
    await dismissLocalDraft(messageId);
    await get().refresh();
  },

  escalate: async (messageId, reason) => {
    await escalateLocalMessage(messageId, reason);
    await get().refresh();
  },

  archive: async (messageId) => {
    await archiveLocalMessage(messageId);
    await get().refresh();
  },

  convertToTask: async (messageId) => {
    await convertLocalTask(messageId);
    await Promise.all([get().refresh(), usePersonalStore.getState().refresh()]);
  },

  saveContact: async (input) => {
    await upsertContact(input);
    await get().refresh();
  },

  deleteContact: async (id) => {
    await commsStore.deleteContact(id);
    await get().refresh();
  },

  savePolicy: async (patch) => {
    const next: ReceptionistPolicy = {
      ...get().policy,
      ...patch,
      updatedAt: Date.now(),
    };
    await commsStore.savePolicy(next);
    set({ policy: next });
  },

  clearError: () => set({ triageError: null }),
}));
