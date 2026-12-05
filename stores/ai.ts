/* Client AI status, provider preference, and interactive streaming chat state.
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

interface AiState {
  config: PublicAiConfig | null;
  health: AiHealth;
  lastError: string | null;
  lastLatencyMs: number | null;
  lastRequestAt: number | null;
  preferredProvider: "gemini" | "openai" | null;

  // Interactive assistant conversation state
  conversationId: string;
  turns: AssistantTurn[];
  streaming: boolean;
  pendingActions: PendingAssistantAction[];

  fetchConfig: (force?: boolean) => Promise<void>;
  setPreferredProvider: (p: "gemini" | "openai" | null) => void;
  reportRequest: (opts: { ok: boolean; latencyMs?: number; error?: string }) => void;
  resetHealth: () => void;

  sendPrompt: (
    prompt: string,
    opts?: { module?: string; sandboxedContext?: SandboxedContext[] }
  ) => Promise<void>;
  stopStreaming: () => void;
  clearConversation: () => void;
  resolveAction: (actionId: string, status: "executed" | "dismissed") => void;
}

const PREF_KEY = "vyom.ai.provider";
const PROVIDERS = ["gemini", "openai"] as const;

let activeController: AbortController | null = null;
let configInFlight: Promise<void> | null = null;
let lastConfigAt = 0;
const CONFIG_TTL_MS = 15_000;

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export const useAiStore = create<AiState>((set, get) => ({
  config: null,
  health: "unknown",
  lastError: null,
  lastLatencyMs: null,
  lastRequestAt: null,
  preferredProvider: null,

  conversationId: uid("conv"),
  turns: [],
  streaming: false,
  pendingActions: [],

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

    activeController?.abort();
    activeController = new AbortController();

    set((s) => ({
      turns: [...s.turns, userTurn, assistantTurn],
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
          sandboxedContext: opts?.sandboxedContext,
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
        set((s) => ({
          streaming: false,
          turns: s.turns.map((t) =>
            t.id === assistantTurnId ? { ...t, content: errMessage, error: true } : t
          ),
        }));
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

      get().reportRequest({ ok: true, latencyMs: Date.now() - started });
      set((s) => ({
        streaming: false,
        turns: s.turns.map((t) =>
          t.id === assistantTurnId ? { ...t, content: accumulated || "(empty response)" } : t
        ),
        pendingActions: [...s.pendingActions, ...extracted],
      }));
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError") {
        set((s) => ({
          streaming: false,
          turns: s.turns.map((t) =>
            t.id === assistantTurnId && !t.content
              ? { ...t, content: "Generation stopped.", error: false }
              : t
          ),
        }));
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      get().reportRequest({ ok: false, error: msg });
      set((s) => ({
        streaming: false,
        turns: s.turns.map((t) =>
          t.id === assistantTurnId ? { ...t, content: msg, error: true } : t
        ),
      }));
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
    set({
      conversationId: uid("conv"),
      turns: [],
      streaming: false,
      pendingActions: [],
    });
  },

  resolveAction: (actionId, status) =>
    set((s) => ({
      pendingActions: s.pendingActions.map((a) =>
        a.id === actionId ? { ...a, status } : a
      ),
    })),
}));