"use client";

/* Floating Companion Dock — compact, non-intrusive expandable quick-action
   control for instant AI prompts, voice push-to-talk/mute, active agent
   status with Emergency Stop, and privacy lock readout. */

import { useState } from "react";
import { Bot, Lock, Mic, MicOff, Send, ShieldAlert, X } from "lucide-react";
import { useShellStore } from "@/stores/shell";
import { useAiStore } from "@/stores/ai";
import { useVoiceStore } from "@/core/voice/store";
import { voiceManager } from "@/core/voice/manager";
import { useAgentOSStore } from "@/core/agents/store";
import { agentOS } from "@/core/agents";
import { useSessionStore } from "@/stores/session";

export function FloatingCompanion() {
  const [open, setOpen] = useState(false);
  const [quickPrompt, setQuickPrompt] = useState("");
  const openPanel = useShellStore((s) => s.openPanel);
  const voiceStatus = useVoiceStore((s) => s.status);
  const micMuted = useVoiceStore((s) => s.micMuted);
  const privacyLocked = useSessionStore((s) => s.privacyLocked);
  const activeAgents = useAgentOSStore((s) =>
    Object.values(s.sessions).filter(
      (x) =>
        x.status === "queued" ||
        x.status === "planning" ||
        x.status === "running" ||
        x.status.startsWith("awaiting")
    ).length
  );

  const submitQuick = () => {
    const trimmed = quickPrompt.trim();
    if (!trimmed) return;
    setQuickPrompt("");
    setOpen(false);
    openPanel("assistant");
    void useAiStore.getState().sendPrompt(trimmed);
  };

  return (
    <div className="companion-dock" aria-label="VYOM Quick Companion">
      {open && (
        <div className="companion-popover" role="region" aria-label="Quick Companion Controls">
          <div className="companion-head">
            <span>QUICK COMPANION</span>
            <button
              type="button"
              className="modal-close"
              aria-label="Close companion"
              onClick={() => setOpen(false)}
            >
              <X size={12} />
            </button>
          </div>
          <div className="companion-row">
            <input
              type="text"
              className="personal-input"
              placeholder="Ask VYOM…"
              aria-label="Quick AI prompt"
              value={quickPrompt}
              onChange={(e) => setQuickPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") submitQuick();
              }}
            />
            <button
              type="button"
              className="action-btn tiny"
              disabled={!quickPrompt.trim()}
              aria-label="Send quick prompt"
              onClick={submitQuick}
            >
              <Send size={12} />
            </button>
          </div>
          <div className="companion-actions">
            <button
              type="button"
              className={`action-btn tiny ${voiceStatus === "listening" ? "selected" : ""}`}
              onClick={() => void voiceManager.toggleMic()}
            >
              <Mic size={12} /> {voiceStatus === "listening" ? "STOP MIC" : "PTT"}
            </button>
            <button
              type="button"
              className="action-btn tiny"
              onClick={() => voiceManager.setMicMuted(!micMuted)}
            >
              {micMuted ? <MicOff size={12} /> : <Mic size={12} />} {micMuted ? "UNMUTE" : "MUTE"}
            </button>
            <button
              type="button"
              className="action-btn tiny"
              onClick={() => {
                setOpen(false);
                openPanel("assistant");
              }}
            >
              <Bot size={12} /> AI
            </button>
            {activeAgents > 0 && (
              <button
                type="button"
                className="approval-deny"
                onClick={() => agentOS.cancelAllTasks()}
              >
                <ShieldAlert size={12} /> STOP ({activeAgents})
              </button>
            )}
          </div>
          <div className="companion-foot">
            <Lock size={11} /> {privacyLocked ? "Privacy locked" : "Local-first · consent-gated"}
            {activeAgents > 0 ? ` · ${activeAgents} agent(s) active` : ""}
          </div>
        </div>
      )}
      <button
        type="button"
        className={`hud-chip hud-chip-btn companion-trigger ${activeAgents > 0 ? "tone-warn" : ""}`}
        aria-expanded={open}
        aria-label="Toggle quick companion dock"
        onClick={() => setOpen((v) => !v)}
      >
        <Bot size={13} />
        <span className="hud-chip-value">
          {activeAgents > 0 ? `${activeAgents} ACT` : "COMPANION"}
        </span>
      </button>
    </div>
  );
}
