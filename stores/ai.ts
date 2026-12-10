/* Client AI status, provider preference, multi-conversation persistence,
   screen-understanding attachment, and interactive streaming chat state.
   The provider preference is a hint only — the server validates it against the
   allowlist and configured keys. Proposed ACTION lines are parsed client-side
   via core/ai/tools and require explicit operator confirmation before running. */

import { create } from "zustand";
import { extractActions, type ProposedAction } from "@/core/ai/tools";
import type { SandboxedContext } from "@/core/ai/types";

export type AiHealth = "unknown" | "ok" | "degraded" | "unavailable";

export interface PublicAiConfig {
  provider: "gemini" | "openai";
  providers: Record<"gemini" | "openai", { configured: boolean; model: string }>;
  limits: { maxTokens: number; timeoutMs: number; maxRetries: number };
  voice?: { id: string; ttsConfigured: boolean; ttsEngine: string; elevenLabsConfigured?: boolean };
}

export interface AssistantTurn {
  id: string;
  role: "user" | "assistant";
  content: string;
  ts: number;
  error?: boolean;
  provider?: string;
}

export interface PendingAssistantAction {
  id: string;
  turnId: string;
  action: ProposedAction;
  status: "pending" | "executed" | "dismissed";
}

export interface ConversationThread {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  turns: AssistantTurn[];
  pendingActions: PendingAssistantAction[];
  totalPromptTokens: number;
  totalCompletionTokens: number;
  lastLatencyMs: number | null;
}

export interface AttachedScreenContext {
  source: string;
  text: string;
  capturedAt: number;
}

interface AiState {
  config: PublicAiConfig | null;
  health: AiHealth;
  lastError: string | null;
  lastLatencyMs: number | null;
  lastRequestAt: number | null;
  preferredProvider: "gemini" | "openai" | null;

  // Interactive multi-conversation assistant state
  conversationId: string;
  turns: AssistantTurn[];
  conversations: ConversationThread[];
  totalPromptTokens: number;
  totalCompletionTokens: number;
  streaming: boolean;
  pendingActions: PendingAssistantAction[];
  screenContext: AttachedScreenContext | null;

  fetchConfig: (force?: boolean) => Promise<void>;
  setPreferredProvider: (p: "gemini" | "openai" | null) => void;
  reportRequest: (opts: { ok: boolean; latencyMs?: number; error?: string }) => void;
  resetHealth: () => void;

  setScreenContext: (ctx: { source: string; text: string; capturedAt?: number } | null) => void;
  newConversation: () => void;
  selectConversation: (id: string) => void;
  deleteConversation: (id: string) => void;

  sendPrompt: (
    prompt: string,
    opts?: { module?: string; sandboxedContext?: SandboxedContext[] }
  ) => Promise<void>;
  stopStreaming: () => void;
  clearConversation: () => void;
  resolveAction: (actionId: string, status: "executed" | "dismissed") => void;
}

const PREF_KEY = "vyom.ai.provider";
const THREADS_KEY = "vyom.ai.threads.v1";
const MAX_THREADS = 30;
const PROVIDERS = ["gemini", "openai"] as const;

let activeController: AbortController | null = null;
let configInFlight: Promise<void> | null = null;
let lastConfigAt = 0;
const CONFIG_TTL_MS = 15_000;

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.round(text.length / 4));
}

function deriveTitle(turns: AssistantTurn[]): string {
  const first = turns.find((t) => t.role === "user" && t.content.trim());
  if (!first) return "New conversation";
  const singleLine = first.content.replace(/\s+/g, " ").trim();
  return singleLine.length > 48 ? `${singleLine.slice(0, 45)}…` : singleLine;
}

function readThreads(): ConversationThread[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(THREADS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((t): t is ConversationThread => Boolean(t && typeof t.id === "string" && Array.isArray(t.turns)))
      .slice(0, MAX_THREADS)
      .map((t) => ({
        id: t.id,
        title: typeof t.title === "string" && t.title ? t.title : deriveTitle(t.turns),
        createdAt: typeof t.createdAt === "number" ? t.createdAt : Date.now(),
        updatedAt: typeof t.updatedAt === "number" ? t.updatedAt : Date.now(),
        turns: t.turns.slice(-60),
        pendingActions: Array.isArray(t.pendingActions) ? t.pendingActions.slice(-20) : [],
        totalPromptTokens: typeof t.totalPromptTokens === "number" ? t.totalPromptTokens : 0,
        totalCompletionTokens: typeof t.totalCompletionTokens === "number" ? t.totalCompletionTokens : 0,
        lastLatencyMs: typeof t.lastLatencyMs === "number" ? t.lastLatencyMs : null,
      }));
  } catch {
    return [];
  }
}

function writeThreads(threads: ConversationThread[]): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(THREADS_KEY, JSON.stringify(threads.slice(0, MAX_THREADS)));
  } catch {
    /* ignore storage quota failures */
  }
}

function syncCurrentThread(state: Pick<
  AiState,
  | "conversationId"
  | "turns"
  | "conversations"
  | "pendingActions"
  | "totalPromptTokens"
  | "totalCompletionTokens"
  | "lastLatencyMs"
>): ConversationThread[] {
  if (state.turns.length === 0) return state.conversations;
  const existing = state.conversations.find((c) => c.id === state.conversationId);
  const updated: ConversationThread = {
    id: state.conversationId,
    title: deriveTitle(state.turns),
    createdAt: existing?.createdAt ?? state.turns[0]?.ts ?? Date.now(),
    updatedAt: Date.now(),
    turns: state.turns.slice(-60),
    pendingActions: state.pendingActions.slice(-20),
    totalPromptTokens: state.totalPromptTokens,
    totalCompletionTokens: state.totalCompletionTokens,
    lastLatencyMs: state.lastLatencyMs,
  };
  const next = [updated, ...state.conversations.filter((c) => c.id !== state.conversationId)].slice(0, MAX_THREADS);
  writeThreads(next);
  return next;
}

const initialThreads = readThreads();

export const useAiStore = create<AiState>((set, get) => ({
  config: null,
  health: "unknown",
  lastError: null,
  lastLatencyMs: null,
  lastRequestAt: null,
  preferredProvider: null,

  conversationId: uid("conv"),
  turns: [],
  conversations: initialThreads,
  totalPromptTokens: 0,
  totalCompletionTokens: 0,
  streaming: false,
  pendingActions: [],
  screenContext: null,

  fetchConfig: async (force = false) => {
    if (!force && get().config && Date.now() - lastConfigAt < CONFIG_TTL_MS) {
      return;
    }
    if (configInFlight) {
      return configInFlight;
    }
    configInFlight = (async () => {
      try {
        const res = await fetch("/api/ai/config", {
          cache: "no-store",
          credentials: "same-origin",
        });
        if (!res.ok) {
          set({ health: "unavailable", lastError: `config unavailable (${res.status})` });
          return;
        }
        const { config } = (await res.json()) as { config: PublicAiConfig };
        lastConfigAt = Date.now();
        const stored = typeof localStorage !== "undefined" ? localStorage.getItem(PREF_KEY) : null;
        const preferred =
          stored && (PROVIDERS as readonly string[]).includes(stored)
            ? (stored as "gemini" | "openai")
            : null;
        const active = config.providers[config.provider];
        set({
          config,
          preferredProvider: preferred,
          health: active.configured ? "ok" : "unavailable",
          lastError: active.configured ? null : "no provider configured on the server",
        });
      } catch (err) {
        set({ health: "unavailable", lastError: String(err) });
      } finally {
        configInFlight = null;
      }
    })();
    return configInFlight;
  },

  setPreferredProvider: (p) => {
    if (typeof localStorage !== "undefined") {
      if (p) localStorage.setItem(PREF_KEY, p);
      else localStorage.removeItem(PREF_KEY);
    }
    set({ preferredProvider: p });
  },

  reportRequest: ({ ok, latencyMs, error }) =>
    set({
      health: ok ? "ok" : "degraded",
      lastError: ok ? null : (error ?? "AI request failed"),
      lastLatencyMs: latencyMs ?? null,
      lastRequestAt: Date.now(),
    }),

  resetHealth: () => set({ health: "unknown", lastError: null }),

  setScreenContext: (ctx) =>
    set({
      screenContext: ctx
        ? {
            source: ctx.source,
            text: ctx.text.slice(0, 6000),
            capturedAt: ctx.capturedAt ?? Date.now(),
          }
        : null,
    }),

  newConversation: () => {
    activeController?.abort();
    activeController = null;
    const s = get();
    const conversations = syncCurrentThread(s);
    set({
      conversationId: uid("conv"),
      turns: [],
      pendingActions: [],
      totalPromptTokens: 0,
      totalCompletionTokens: 0,
      lastLatencyMs: null,
      streaming: false,
      conversations,
    });
  },

  selectConversation: (id) => {
    activeController?.abort();
    activeController = null;
    const s = get();
    const conversations = syncCurrentThread(s);
    const target = conversations.find((c) => c.id === id);
    if (!target) return;
    set({
      conversationId: target.id,
      turns: target.turns,
      pendingActions: target.pendingActions,
      totalPromptTokens: target.totalPromptTokens,
      totalCompletionTokens: target.totalCompletionTokens,
      lastLatencyMs: target.lastLatencyMs,
      streaming: false,
      conversations,
    });
  },

  deleteConversation: (id) => {
    const s = get();
    const next = s.conversations.filter((c) => c.id !== id);
    writeThreads(next);
    if (s.conversationId === id) {
      activeController?.abort();
      activeController = null;
      set({
        conversationId: uid("conv"),
        turns: [],
        pendingActions: [],
        totalPromptTokens: 0,
        totalCompletionTokens: 0,
        lastLatencyMs: null,
        streaming: false,
        conversations: next,
      });
    } else {
      set({ conversations: next });
    }
  },

  sendPrompt: async (prompt, opts) => {
    const trimmed = prompt.trim();
    if (!trimmed || get().streaming) return;

    if (/^(forget everything|clear context)$/i.test(trimmed)) {
      get().clearConversation();
      return;
    }

    const userTurn: AssistantTurn = {
      id: uid("u"),
      role: "user",
      content: trimmed,
      ts: Date.now(),
    };
    const assistantTurnId = uid("a");
    const assistantTurn: AssistantTurn = {
      id: assistantTurnId,
      role: "assistant",
      content: "",
      ts: Date.now(),
    };

    const priorHistory = get()
      .turns.filter((t) => !t.error && t.content.trim().length > 0)
      .slice(-16)
      .map((t) => ({ role: t.role, content: t.content }));

    const attachedScreen = get().screenContext;
    const mergedContext: SandboxedContext[] = [
      ...(attachedScreen
        ? [{ source: attachedScreen.source, untrusted: true, text: attachedScreen.text }]
        : []),
      ...(opts?.sandboxedContext ?? []),
    ].slice(0, 8);

    const promptTok = estimateTokens(
      [trimmed, ...priorHistory.map((h) => h.content), ...mergedContext.map((c) => c.text)].join("\n")
    );

    activeController?.abort();
    activeController = new AbortController();

    set((s) => ({
      turns: [...s.turns, userTurn, assistantTurn],
      totalPromptTokens: s.totalPromptTokens + promptTok,
      streaming: true,
    }));

    const started = Date.now();
    try {
      const res = await fetch("/api/ai/stream", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        signal: activeController.signal,
        body: JSON.stringify({
          prompt: trimmed,
          module: opts?.module,
          sandboxedContext: mergedContext.length > 0 ? mergedContext : undefined,
          history: priorHistory,
          conversationId: get().conversationId,
          provider: get().preferredProvider ?? undefined,
        }),
      });

      if (!res.ok || !res.body) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        const errMessage =
          res.status === 401
            ? "Authentication required: unlock via passkey or local session to query the AI backend."
            : res.status === 503
              ? "Server AI provider is not configured (GEMINI_API_KEY / OPENAI_API_KEY missing)."
              : body.error ?? `AI request failed (${res.status})`;
        get().reportRequest({ ok: false, error: errMessage });
        set((s) => {
          const turns = s.turns.map((t) =>
            t.id === assistantTurnId ? { ...t, content: errMessage, error: true } : t
          );
          const conversations = syncCurrentThread({ ...s, turns });
          return { streaming: false, turns, conversations };
        });
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let accumulated = "";

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        accumulated += decoder.decode(value, { stream: true });
        set((s) => ({
          turns: s.turns.map((t) =>
            t.id === assistantTurnId ? { ...t, content: accumulated } : t
          ),
        }));
      }
      accumulated += decoder.decode();

      const extracted = extractActions(accumulated)
        .filter((a) => a.verdict.allowed && a.parsed)
        .map((action) => ({
          id: uid("act"),
          turnId: assistantTurnId,
          action,
          status: "pending" as const,
        }));

      const latencyMs = Date.now() - started;
      const compTok = estimateTokens(accumulated);
      get().reportRequest({ ok: true, latencyMs });
      set((s) => {
        const turns = s.turns.map((t) =>
          t.id === assistantTurnId ? { ...t, content: accumulated || "(empty response)" } : t
        );
        const pendingActions = [...s.pendingActions, ...extracted];
        const totalCompletionTokens = s.totalCompletionTokens + compTok;
        const conversations = syncCurrentThread({
          ...s,
          turns,
          pendingActions,
          totalCompletionTokens,
          lastLatencyMs: latencyMs,
        });
        return {
          streaming: false,
          turns,
          pendingActions,
          totalCompletionTokens,
          lastLatencyMs: latencyMs,
          conversations,
        };
      });
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError") {
        set((s) => {
          const turns = s.turns.map((t) =>
            t.id === assistantTurnId && !t.content
              ? { ...t, content: "Generation stopped.", error: false }
              : t
          );
          const conversations = syncCurrentThread({ ...s, turns });
          return { streaming: false, turns, conversations };
        });
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      get().reportRequest({ ok: false, error: msg });
      set((s) => {
        const turns = s.turns.map((t) =>
          t.id === assistantTurnId ? { ...t, content: msg, error: true } : t
        );
        const conversations = syncCurrentThread({ ...s, turns });
        return { streaming: false, turns, conversations };
      });
    } finally {
      activeController = null;
    }
  },

  stopStreaming: () => {
    activeController?.abort();
    activeController = null;
    set({ streaming: false });
  },

  clearConversation: () => {
    activeController?.abort();
    activeController = null;
    const s = get();
    const conversations = s.conversations.filter((c) => c.id !== s.conversationId);
    writeThreads(conversations);
    set({
      conversationId: uid("conv"),
      turns: [],
      streaming: false,
      pendingActions: [],
      totalPromptTokens: 0,
      totalCompletionTokens: 0,
      lastLatencyMs: null,
      screenContext: null,
      conversations,
    });
  },

  resolveAction: (actionId, status) =>
    set((s) => {
      const pendingActions = s.pendingActions.map((a) =>
        a.id === actionId ? { ...a, status } : a
      );
      const conversations = syncCurrentThread({ ...s, pendingActions });
      return { pendingActions, conversations };
    }),
}));
