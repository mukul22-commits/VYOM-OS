"use client";

/* VYOM Personal AI Assistant Workspace.
   Streams responses from /api/ai/stream using Gemini, supports fenced Personal
   OS & Calls/Messages context, AI Voice readout (Voice ID ibbx9zDYGvLgtYzRbqqG),
   and explicit operator confirmation gates for any AI-proposed ACTION commands. */

import { useEffect, useRef, useState } from "react";
import {
  Bot,
  Check,
  Copy,
  Database,
  History,
  MapPin,
  PhoneCall,
  Plus,
  RotateCcw,
  Send,
  ShieldCheck,
  Square,
  Trash2,
  Volume2,
  X,
} from "lucide-react";
import { useAiStore, type PendingAssistantAction } from "@/stores/ai";
import { useShellStore } from "@/stores/shell";
import { useSceneStore } from "@/stores/scene";
import { useSessionStore } from "@/stores/session";
import { useSettingsStore } from "@/stores/settings";
import { useLocationStore } from "@/stores/location";
import { buildUnifiedAppContext } from "@/core/personal/bridge";
import { MODULES, MODULE_INDEX } from "@/modules/registry";
import { audit } from "@/core/security/audit-log";
import { tts } from "@/core/voice/tts";
import type { SandboxedContext } from "@/core/ai/types";

const QUICK_PROMPTS = [
  "Summarize my open tasks, missed calls, and urgent messages",
  "Draft polite replies for my escalated calls and messages",
  "Plan today's schedule, callbacks, and top priorities",
];

function executeAuthorizedAction(item: PendingAssistantAction): string {
  const cmd = item.action.parsed;
  if (!cmd) return "Invalid command payload";

  const scene = useSceneStore.getState();
  const shell = useShellStore.getState();

  if (cmd.type === "open" || cmd.type === "expand") {
    if (
      cmd.module === "comms" ||
      cmd.module === "personal" ||
      cmd.module === "memory" ||
      cmd.module === "cyber" ||
      cmd.module === "agents" ||
      cmd.module === "apps" ||
      cmd.module === "vision" ||
      cmd.module === "security" ||
      cmd.module === "developer" ||
      cmd.module === "workspaces" ||
      cmd.module === "phone"
    ) {
      shell.openPanel(cmd.module);
      audit("ai", `action-executed:${cmd.type}:${cmd.module}`, { ok: true });
      return `Opened ${cmd.module} workspace`;
    }
    const idx = cmd.module ? MODULE_INDEX.get(cmd.module) : scene.selectedCard;
    if (idx !== undefined && idx !== null && idx >= 0 && idx < MODULES.length) {
      const mod = MODULES[idx];
      if (mod.panel === "module-app") {
        shell.openModuleApp(mod.id);
      } else if (mod.panel !== "none") {
        shell.openPanel(mod.panel);
      } else {
        scene.openModule(idx);
      }
      audit("ai", `action-executed:${cmd.type}:${mod.id}`, { ok: true });
      return `Opened ${mod.name} app`;
    }
    return "No matching module found";
  }

  if (cmd.type === "collapse") {
    scene.collapseModule();
    audit("ai", "action-executed:collapse", { ok: true });
    return "Collapsed focused module";
  }

  if (cmd.type === "rotate") {
    const dir = cmd.payload?.direction === "left" ? -1 : 1;
    scene.swipe(dir * (Math.PI / 5), dir * 2);
    audit("ai", "action-executed:rotate", { ok: true });
    return "Rotated spatial carousel";
  }

  if (cmd.type === "search" || cmd.type === "explain" || cmd.type === "query") {
    if (cmd.module && MODULE_INDEX.has(cmd.module)) {
      const idx = MODULE_INDEX.get(cmd.module)!;
      scene.openModule(idx);
    }
    audit("ai", `action-executed:${cmd.type}`, { ok: true, detail: cmd.module ?? "general" });
    return `Routed ${cmd.type}${cmd.module ? ` (${cmd.module})` : ""}`;
  }

  return `Command '${cmd.type}' acknowledged`;
}

export function AssistantPanel() {
  const closePanel = useShellStore((s) => s.closePanel);
  const openPanel = useShellStore((s) => s.openPanel);
  const activeModule = useSessionStore((s) => s.activeModule);

  const config = useAiStore((s) => s.config);
  const health = useAiStore((s) => s.health);
  const preferredProvider = useAiStore((s) => s.preferredProvider);
  const setPreferredProvider = useAiStore((s) => s.setPreferredProvider);
  const fetchConfig = useAiStore((s) => s.fetchConfig);
  const conversationId = useAiStore((s) => s.conversationId);
  const conversations = useAiStore((s) => s.conversations);
  const totalPromptTokens = useAiStore((s) => s.totalPromptTokens);
  const totalCompletionTokens = useAiStore((s) => s.totalCompletionTokens);
  const lastLatencyMs = useAiStore((s) => s.lastLatencyMs);
  const screenContext = useAiStore((s) => s.screenContext);
  const setScreenContext = useAiStore((s) => s.setScreenContext);
  const newConversation = useAiStore((s) => s.newConversation);
  const selectConversation = useAiStore((s) => s.selectConversation);
  const deleteConversation = useAiStore((s) => s.deleteConversation);
  const turns = useAiStore((s) => s.turns);
  const streaming = useAiStore((s) => s.streaming);
  const pendingActions = useAiStore((s) => s.pendingActions);
  const sendPrompt = useAiStore((s) => s.sendPrompt);
  const stopStreaming = useAiStore((s) => s.stopStreaming);
  const clearConversation = useAiStore((s) => s.clearConversation);
  const resolveAction = useAiStore((s) => s.resolveAction);

  const [input, setInput] = useState("");
  const [attachContext, setAttachContext] = useState(true);
  const [autoSpeak, setAutoSpeak] = useState(false);
  const [showThreads, setShowThreads] = useState(false);
  const [threadSearch, setThreadSearch] = useState("");
  const [confirmDeleteThreadId, setConfirmDeleteThreadId] = useState<string | null>(null);
  const [actionNote, setActionNote] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastSpokenIdRef = useRef<string | null>(null);

  const geoEnabled = useSettingsStore((s) => s.geolocationEnabled);
  const locationCoords = useLocationStore((s) => s.coords);
  const locationStatus = useLocationStore((s) => s.status);

  useEffect(() => {
    void fetchConfig();
  }, [fetchConfig]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [turns, streaming]);

  useEffect(() => {
    if (!autoSpeak || streaming) return;
    const last = [...turns].reverse().find((t) => t.role === "assistant" && !t.error && t.content.trim());
    if (last && last.id !== lastSpokenIdRef.current) {
      lastSpokenIdRef.current = last.id;
      tts.speak(last.content, { voiceId: config?.voice?.id ?? "ibbx9zDYGvLgtYzRbqqG" });
    }
  }, [autoSpeak, streaming, turns, config?.voice?.id]);

  const buildContextBlocks = (): SandboxedContext[] => {
    if (!attachContext) return [];
    return buildUnifiedAppContext();
  };

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || streaming) return;
    if (!overrideText) setInput("");
    setActionNote(null);
    if (attachContext && geoEnabled && !useLocationStore.getState().coords && locationStatus === "idle") {
      await useLocationStore.getState().requestLocation();
    }
    await sendPrompt(text, {
      module: activeModule ?? undefined,
      sandboxedContext: buildContextBlocks(),
    });
  };

  const copyTurn = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1600);
    } catch {
      /* clipboard permission denied */
    }
  };

  const retryFromTurn = (idx: number) => {
    for (let i = idx - 1; i >= 0; i--) {
      if (turns[i].role === "user" && turns[i].content.trim()) {
        void handleSend(turns[i].content);
        break;
      }
    }
  };

  const activeVoiceId = config?.voice?.id ?? "ibbx9zDYGvLgtYzRbqqG";
  const activeProviderLabel = config
    ? `${(preferredProvider ?? config.provider).toUpperCase()} · Voice ${activeVoiceId.slice(0, 8)}…`
    : "AI ASSISTANT";

  const openPending = pendingActions.filter((a) => a.status === "pending");
  const totalTokens = totalPromptTokens + totalCompletionTokens;
  const filteredThreads = conversations.filter((c) => {
    const q = threadSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      c.title.toLowerCase().includes(q) ||
      c.turns.some((t) => t.content.toLowerCase().includes(q))
    );
  });

  return (
    <div
      className="modal settings-modal vyom-wide-modal"
      onClick={(e) => e.stopPropagation()}
      role="dialog"
      aria-modal="true"
      aria-label="VYOM Personal AI Assistant"
    >
      <div className="modal-title">
        <Bot size={16} />
        <span>PERSONAL AI ASSISTANT</span>
        <span className="vyom-meta-inline tabular-nums">
          {activeProviderLabel} · {health.toUpperCase()}
          {totalTokens > 0 ? ` · ~${totalTokens} tok` : ""}
          {lastLatencyMs !== null ? ` · ${lastLatencyMs}ms` : ""}
        </span>
        <button type="button" className="modal-close" onClick={closePanel} aria-label="Close">
          <X size={14} />
        </button>
      </div>

      <div className="vyom-toolbar">
        <div className="vyom-btn-row">
          <button
            type="button"
            className={`action-btn tiny ${showThreads ? "selected" : ""}`}
            onClick={() => setShowThreads((v) => !v)}
          >
            <History size={12} /> THREADS ({conversations.length})
          </button>
          <button
            type="button"
            className="action-btn tiny"
            onClick={() => {
              newConversation();
              setActionNote(null);
            }}
          >
            <Plus size={12} /> NEW CHAT
          </button>
          <label className="vyom-check-label">
            <input
              type="checkbox"
              checked={attachContext}
              onChange={(e) => setAttachContext(e.target.checked)}
            />
            <Database size={13} />
            <span>Sync all apps, tasks, calls &amp; notes</span>
          </label>
          <label className="vyom-check-label">
            <input
              type="checkbox"
              checked={autoSpeak}
              onChange={(e) => setAutoSpeak(e.target.checked)}
            />
            <Volume2 size={13} />
            <span>Auto-speak replies</span>
          </label>
        </div>

        <div className="vyom-toolbar-right">
          <button
            type="button"
            className={`action-btn tiny ${geoEnabled ? "selected" : ""}`}
            onClick={() => openPanel("settings")}
            title="Configure secure geolocation access in System Settings"
          >
            <MapPin size={12} />{" "}
            {geoEnabled
              ? locationCoords
                ? `${locationCoords.latitude}, ${locationCoords.longitude}`
                : "GEO ON"
              : "GEO OFF"}
          </button>
          <button
            type="button"
            className="action-btn tiny"
            onClick={() => openPanel("comms")}
            title="Open Calls, SMS & Message Replies"
          >
            <PhoneCall size={12} /> CALLS &amp; REPLIES
          </button>
          <select
            className="vyom-select"
            aria-label="AI provider preference"
            value={preferredProvider ?? ""}
            onChange={(e) => {
              const v = e.target.value;
              setPreferredProvider(v === "gemini" || v === "openai" ? v : null);
            }}
          >
            <option value="">Auto provider</option>
            <option value="gemini">Gemini</option>
            <option value="openai">OpenAI</option>
          </select>
          <button
            type="button"
            className="action-btn tiny"
            onClick={() => {
              tts.cancel();
              clearConversation();
              setActionNote(null);
              audit("ai", "conversation-cleared", { ok: true });
            }}
            disabled={turns.length === 0 && !streaming}
            title="Clear conversation context"
          >
            <Trash2 size={12} />
            <span>CLEAR</span>
          </button>
        </div>
      </div>

      {showThreads && (
        <div className="personal-card" style={{ marginBottom: 8 }}>
          <div className="personal-input-row" style={{ marginBottom: 6 }}>
            <input
              type="search"
              className="personal-input"
              placeholder="Search saved conversations…"
              aria-label="Search saved conversations"
              value={threadSearch}
              onChange={(e) => setThreadSearch(e.target.value)}
            />
          </div>
          {filteredThreads.length === 0 ? (
            <div className="settings-hint">No saved conversations match.</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 4, maxHeight: 160, overflowY: "auto" }}>
              {filteredThreads.map((t) => (
                <div
                  key={t.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    padding: "4px 6px",
                    borderRadius: 6,
                    background: t.id === conversationId ? "rgba(58,128,255,0.16)" : "transparent",
                  }}
                >
                  <button
                    type="button"
                    className="action-btn tiny"
                    style={{ flex: 1, justifyContent: "space-between", textAlign: "left" }}
                    onClick={() => {
                      selectConversation(t.id);
                      setShowThreads(false);
                    }}
                  >
                    <span>{t.title}</span>
                    <span className="settings-hint tabular-nums">{t.turns.length} msg</span>
                  </button>
                  {confirmDeleteThreadId === t.id ? (
                    <>
                      <button
                        type="button"
                        className="action-btn tiny"
                        onClick={() => setConfirmDeleteThreadId(null)}
                      >
                        KEEP
                      </button>
                      <button
                        type="button"
                        className="approval-deny"
                        onClick={() => {
                          deleteConversation(t.id);
                          setConfirmDeleteThreadId(null);
                        }}
                      >
                        DELETE
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="action-btn tiny"
                      aria-label={`Delete conversation ${t.title}`}
                      onClick={() => setConfirmDeleteThreadId(t.id)}
                    >
                      <Trash2 size={11} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {screenContext && (
        <div className="personal-card" style={{ marginBottom: 8, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <div className="settings-hint" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            Attached screen context ({screenContext.source}): {screenContext.text.slice(0, 120)}
          </div>
          <button type="button" className="action-btn tiny" onClick={() => setScreenContext(null)}>
            <X size={11} /> REMOVE
          </button>
        </div>
      )}

      <div className="vyom-chat-scroll" ref={scrollRef} tabIndex={0} role="log" aria-live="polite" aria-label="Assistant messages">
        {turns.length === 0 ? (
          <div className="vyom-empty-state">
            <div className="vyom-empty-title">Personal AI Assistant for calls, message replies, tasks &amp; apps.</div>
            <div className="vyom-empty-sub">
              Voice replies use configured AI Voice ID ({activeVoiceId}) through the authenticated server gateway.
            </div>
            <div className="vyom-quick-prompts">
              {QUICK_PROMPTS.map((qp) => (
                <button
                  key={qp}
                  type="button"
                  className="vyom-quick-btn"
                  onClick={() => void handleSend(qp)}
                >
                  {qp}
                </button>
              ))}
            </div>
          </div>
        ) : (
          turns.map((turn, idx) => (
            <div
              key={turn.id}
              className={`vyom-turn ${turn.role === "user" ? "user" : "assistant"} ${turn.error ? "err" : ""}`}
            >
              <div className="vyom-turn-head">
                <span>{turn.role === "user" ? "YOU" : "VYOM"}</span>
                <span className="vyom-btn-row">
                  {turn.role === "assistant" && turn.error && !streaming && (
                    <button
                      type="button"
                      className="action-btn tiny"
                      onClick={() => retryFromTurn(idx)}
                      title="Retry prompt"
                    >
                      <RotateCcw size={11} /> RETRY
                    </button>
                  )}
                  {turn.role === "assistant" && !turn.error && turn.content.trim() && (
                    <>
                      <button
                        type="button"
                        className="action-btn tiny"
                        onClick={() => void copyTurn(turn.id, turn.content)}
                        title="Copy reply"
                      >
                        {copiedId === turn.id ? <Check size={11} /> : <Copy size={11} />}
                        {copiedId === turn.id ? "COPIED" : "COPY"}
                      </button>
                      <button
                        type="button"
                        className="action-btn tiny"
                        onClick={() => tts.speak(turn.content, { voiceId: activeVoiceId })}
                        title={`Speak reply using AI Voice ${activeVoiceId}`}
                      >
                        <Volume2 size={11} /> SPEAK
                      </button>
                    </>
                  )}
                  <span className="tabular-nums">{new Date(turn.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                </span>
              </div>
              <div className="vyom-turn-body">
                {turn.content || (streaming && turn.role === "assistant" ? "Streaming response…" : "")}
              </div>
            </div>
          ))
        )}
      </div>

      {openPending.length > 0 && (
        <div className="vyom-action-gate">
          <div className="vyom-gate-title">
            <ShieldCheck size={14} />
            <span>PROPOSED OS ACTIONS (REQUIRES AUTHORIZATION)</span>
          </div>
          {openPending.map((item) => (
            <div key={item.id} className="vyom-gate-row">
              <div className="vyom-gate-cmd">
                {item.action.parsed?.type.toUpperCase()}
                {item.action.parsed?.module ? ` · ${item.action.parsed.module}` : ""}
              </div>
              <div className="vyom-gate-btns">
                <button
                  type="button"
                  className="approval-deny"
                  onClick={() => {
                    resolveAction(item.id, "dismissed");
                    audit("ai", "action-dismissed", { ok: false, detail: item.action.parsed?.type });
                  }}
                >
                  <X size={12} /> DISMISS
                </button>
                <button
                  type="button"
                  className="approval-grant"
                  onClick={() => {
                    const summary = executeAuthorizedAction(item);
                    resolveAction(item.id, "executed");
                    setActionNote(summary);
                  }}
                >
                  <Check size={12} /> AUTHORIZE
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {actionNote && <div className="vyom-status-note">{actionNote}</div>}

      <div className="vyom-composer">
        <input
          className="personal-input"
          aria-label="Prompt VYOM Assistant"
          placeholder="Ask VYOM to screen calls, draft message replies, or open any app…"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void handleSend();
            }
          }}
        />
        {streaming ? (
          <button type="button" className="glass-btn danger" onClick={stopStreaming}>
            <Square size={13} /> STOP
          </button>
        ) : (
          <button
            type="button"
            className="agent-run"
            disabled={!input.trim()}
            onClick={() => void handleSend()}
          >
            <Send size={13} /> SEND
          </button>
        )}
      </div>
    </div>
  );
}
