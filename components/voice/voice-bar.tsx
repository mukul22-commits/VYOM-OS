"use client";

/* Voice OS bar — the visible listening state: live transcript, processing /
   speaking indicators, push-to-talk Send button, error feedback, cancel, mute,
   and privileged-command confirmation gate. */

import { useEffect, useState } from "react";
import { useVoiceStore } from "@/core/voice/store";
import { voiceManager } from "@/core/voice/manager";
import { useShellStore } from "@/stores/shell";

function StatusLabel({ status }: { status: string }) {
  const map: Record<string, string> = {
    listening: "LISTENING",
    processing: "PROCESSING",
    "awaiting-confirmation": "CONFIRM",
    speaking: "SPEAKING",
  };
  return <span className="voice-status">{map[status] ?? status.toUpperCase()}</span>;
}

export function VoiceBar() {
  const status = useVoiceStore((s) => s.status);
  const micMuted = useVoiceStore((s) => s.micMuted);
  const providerId = useVoiceStore((s) => s.providerId);
  const interim = useVoiceStore((s) => s.interimTranscript);
  const transcript = useVoiceStore((s) => s.transcript);
  const error = useVoiceStore((s) => s.error);
  const setError = useVoiceStore((s) => s.setError);
  const pending = useVoiceStore((s) => s.pendingConfirmation);
  const availability = useVoiceStore((s) => s.availability);
  const lastReply = useVoiceStore((s) => s.lastReply);
  const [inFrame, setInFrame] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined") {
      try {
        setInFrame(window.self !== window.top);
      } catch {
        setInFrame(true);
      }
    }
  }, []);

  const active =
    status === "listening" ||
    status === "processing" ||
    status === "awaiting-confirmation" ||
    status === "speaking";

  return (
    <>
      {pending && (
        <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) voiceManager.confirmPending(false); }}>
          <div className="modal voice-confirm">
            <div className="modal-title">CONFIRM VOICE COMMAND</div>
            <div className="modal-sub">
              “{pending.text}” — this command needs your explicit confirmation.
            </div>
            <div className="voice-confirm-cmd">{pending.command.type.toUpperCase()}</div>
            <div className="modal-actions">
              <button
                type="button"
                className="glass-btn primary"
                onClick={() => voiceManager.confirmPending(true)}
              >
                CONFIRM
              </button>
              <button
                type="button"
                className="glass-btn"
                onClick={() => voiceManager.confirmPending(false)}
              >
                CANCEL
              </button>
            </div>
          </div>
        </div>
      )}

      {!active && error && (
        <div className="voice-bar voice-unavailable" role="alert">
          <span className="voice-status">VOICE</span>
          <span className="voice-error" style={{ maxWidth: "360px" }}>{error}</span>
          <button
            type="button"
            className="action-btn tiny selected"
            onClick={() => {
              setError(null);
              useShellStore.getState().openPanel("assistant");
            }}
          >
            OPEN AI CHAT
          </button>
          {inFrame && (
            <a
              className="action-btn tiny"
              href="/os"
              target="_blank"
              rel="noopener noreferrer"
              title="Open in a standalone browser tab for direct microphone hardware access"
            >
              OPEN TAB
            </a>
          )}
          <button
            type="button"
            className="voice-cancel"
            onClick={() => setError(null)}
            title="Dismiss voice notice"
            aria-label="Dismiss voice notice"
          >
            ✕
          </button>
        </div>
      )}

      {!active && !error && status !== "unavailable" && lastReply && (
        <div className="voice-bar voice-reply" role="status" aria-live="polite">
          <span className="voice-status">VYOM</span>
          <div className="voice-text">{lastReply}</div>
          <button
            type="button"
            className="voice-cancel"
            onClick={() => useVoiceStore.getState().setLastReply(null)}
            title="Dismiss reply"
            aria-label="Dismiss voice reply"
          >
            ✕
          </button>
        </div>
      )}

      {!active && !error && status === "unavailable" && (
        <div className="voice-bar voice-unavailable" role="status">
          <span>VOICE UNAVAILABLE</span>
          <span className="voice-detail">{availability.reason ?? "Speech services not supported"}</span>
        </div>
      )}

      {active && (
        <div className={`voice-bar voice-${status}`} role="status" aria-live="polite">
          <StatusLabel status={status} />
          <div className="voice-text">
            {status === "listening"
              ? interim || "Listening…"
              : status === "speaking"
                ? "Speaking…"
                : interim || transcript || "…"}
          </div>
          {micMuted && <span className="voice-muted">MUTED</span>}
          {error && status !== "listening" && <span className="voice-error">{error}</span>}
          {status === "listening" && providerId === "relay" && (
            <button
              type="button"
              className="glass-btn primary"
              style={{ padding: "4px 10px", fontSize: "10px" }}
              onClick={() => voiceManager.finishListening()}
              title="Finish recording and transcribe"
              aria-label="Finish recording and transcribe"
            >
              SEND
            </button>
          )}
          <button
            type="button"
            className="voice-cancel"
            onClick={() => voiceManager.cancel()}
            title="Cancel (stop / cancel)"
            aria-label="Cancel voice session"
          >
            ✕
          </button>
        </div>
      )}
    </>
  );
}