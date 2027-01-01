"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useVoiceStore } from "@/core/voice/store";
import { voiceManager } from "@/core/voice/manager";
import { tts } from "@/core/voice/tts";
import { agentOS } from "@/core/agents";
import { useAgentOSStore } from "@/core/agents/store";
import { useAiStore } from "@/stores/ai";
import { useSessionStore } from "@/stores/session";
import { useSettingsStore } from "@/stores/settings";
import { useShellStore } from "@/stores/shell";
import { deriveAssistantActivity, isActiveTask, isCurrentApproval, PHASE_LABELS } from "@/core/ai/activity";
import styles from "./assistant-control-dock.module.css";

/** Additive control surface. It deliberately delegates execution and approvals
 * to existing owners instead of introducing another agent or permission store. */
export function AssistantControlDock() {
  const stage = useSessionStore((s) => s.stage);
  const locked = useSessionStore((s) => s.privacyLocked);
  // Unmount sensitive content and subscriptions at lock/boot, not just CSS-hide.
  return stage === "ready" && !locked ? <ControlDock /> : null;
}

function CoreVisual() {
  return (
    <span className={styles.core} aria-hidden="true">
      <svg viewBox="0 0 64 64" fill="none">
        <circle cx="32" cy="32" r="26" stroke="currentColor" opacity=".2" />
        <g className={styles.ring}>
          <ellipse cx="32" cy="32" rx="27" ry="12" stroke="currentColor" opacity=".8" />
          <circle cx="59" cy="32" r="2" fill="currentColor" />
        </g>
        <g className={styles.inner}>
          <ellipse cx="32" cy="32" rx="11" ry="25" stroke="currentColor" opacity=".65" />
          <circle cx="32" cy="7" r="1.5" fill="currentColor" />
        </g>
        <circle className={styles.nucleus} cx="32" cy="32" r="8" fill="currentColor" />
        <circle cx="32" cy="32" r="15" stroke="currentColor" opacity=".25" />
      </svg>
    </span>
  );
}

function ControlDock() {
  const [expanded, setExpanded] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [visible, setVisible] = useState(true);
  const [notice, setNotice] = useState("");
  const toggleRef = useRef<HTMLButtonElement>(null);
  const voiceStatus = useVoiceStore((s) => s.status);
  const voiceError = useVoiceStore((s) => s.error);
  const micMuted = useVoiceStore((s) => s.micMuted);
  const wakeEnabled = useVoiceStore((s) => s.wakeEnabled);
  const providerId = useVoiceStore((s) => s.providerId);
  const availability = useVoiceStore((s) => s.availability);
  const interim = useVoiceStore((s) => s.interimTranscript);
  const transcript = useVoiceStore((s) => s.transcript);
  const voicePending = useVoiceStore((s) => s.pendingConfirmation);
  const streaming = useAiStore((s) => s.streaming);
  const chatError = useAiStore((s) => s.lastError);
  const pendingActions = useAiStore((s) => s.pendingActions);
  const config = useAiStore((s) => s.config);
  const sessions = useAgentOSStore((s) => s.sessions);
  const approvals = useAgentOSStore((s) => s.approvals);
  const history = useAgentOSStore((s) => s.history);
  const motionSetting = useSettingsStore((s) => s.motionEnabled);
  const sessionMotion = useSessionStore((s) => s.motionEnabled);
  const openPanel = useShellStore((s) => s.openPanel);
  const playback = useSyncExternalStore(tts.subscribe, tts.getPlaybackState, tts.getServerPlaybackState);
  const chatPending = pendingActions.filter((a) => a?.status === "pending");
  const activity = deriveAssistantActivity({
    voiceStatus, voiceError, voicePending: !!voicePending,
    chatStreaming: streaming, chatError, chatPendingCount: chatPending.length,
    playback, sessions, approvals, history, now,
  });
  const active = Object.values(sessions).filter((s) => isActiveTask(s.status))
    .sort((a, b) => b.startedAt - a.startedAt);
  const recent = [...history].sort((a, b) => b.endedAt - a.endedAt).slice(0, 3);
  const voiceBusy = ["listening", "processing", "speaking", "awaiting-confirmation"].includes(voiceStatus);
  const recognition = providerId === "relay" ? "Server transcription"
    : providerId === "web-speech" ? "Browser speech service; may use cloud"
      : "Speech recognition unavailable";

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const sync = () => {
      if (timer !== undefined) clearInterval(timer);
      const activePage = !document.hidden;
      setVisible(activePage);
      setNow(Date.now());
      if (activePage) timer = setInterval(() => setNow(Date.now()), 1000);
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      if (timer !== undefined) clearInterval(timer);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);

  const close = () => { setExpanded(false); toggleRef.current?.focus(); };
  const denyApproval = (taskId: string, id: string) => {
    // Re-read at click time; a render-time countdown is not an authorization check.
    const current = useAgentOSStore.getState();
    const approval = current.approvals.find((a) => a.id === id && a.taskId === taskId);
    if (!approval || !isCurrentApproval(approval, current.sessions, Date.now())) {
      setNotice("That approval expired or was already resolved.");
      return;
    }
    const resolved = agentOS.resolveApproval(taskId, id, false);
    setNotice(resolved ? "Approval denied." : "The executor no longer accepts that approval.");
  };

  return (
    <aside className={styles.dock} aria-label="VYOM assistant controls"
      data-phase={activity.phase} data-motion={motionSetting && sessionMotion ? "on" : "off"}
      data-visible={visible ? "true" : "false"}
      onKeyDown={(event) => {
        if (event.key === "Escape" && expanded) {
          event.preventDefault(); event.stopPropagation(); close();
        }
      }}>
      <button ref={toggleRef} type="button" className={styles.toggle}
        data-vyom-core-toggle="" aria-expanded={expanded} aria-controls="vyom-assistant-control-panel"
        onClick={() => setExpanded((value) => !value)}>
        <CoreVisual />
        <span className={styles.toggleText}>
          <span className={styles.eyebrow}>VYOM CORE</span>
          <span className={styles.status} aria-live="polite" aria-atomic="true">{PHASE_LABELS[activity.phase]}</span>
          <span className={styles.count}>{activity.activeTasks} active tasks / {activity.reviewCount} to review</span>
        </span>
      </button>
      {expanded && (
        <section id="vyom-assistant-control-panel" className={styles.panel} aria-label="Assistant control center">
          <header className={styles.heading}>
            <div><span className={styles.eyebrow}>YOUR ASSISTANT, YOUR CONTROL</span><h2>Activity &amp; controls</h2></div>
            <button type="button" className={styles.close} onClick={close} aria-label="Collapse assistant controls">X</button>
          </header>
          <div className={styles.badges}>
            <span className={styles.badge}>{micMuted ? "Mic muted" : voiceStatus === "listening" ? "Mic listening" : "No active voice input"}</span>
            <span className={styles.badge}>Speech: {playback}</span>
            {wakeEnabled && <span className={styles.badge}>Wake word enabled</span>}
          </div>
          <p className={styles.note}>{recognition}. Model configuration: {config ? config.provider : "not checked"}.
            {wakeEnabled ? " Wake recognition may remain active between turns." : ""}</p>
          <div className={styles.buttons}>
            <button type="button" className={`${styles.button} ${styles.primary}`} onClick={() => openPanel("assistant")}>Open chat</button>
            <button type="button" className={styles.button} disabled={voiceBusy || !availability.stt}
              onClick={() => { setNotice(""); void voiceManager.toggleMic().catch(() => setNotice("Microphone could not start. Use Open chat instead.")); }}>Talk</button>
            <button type="button" className={styles.button} disabled={playback === "idle"} onClick={() => tts.cancel()}>Stop speech</button>
            {streaming && <button type="button" className={styles.button} onClick={() => {
              useAiStore.getState().stopStreaming(); setNotice("Reply cancellation requested.");
            }}>Cancel reply</button>}
            {voiceBusy && <button type="button" className={styles.button} onClick={() => {
              voiceManager.cancel(); setNotice("Voice turn cancellation requested.");
            }}>Cancel voice turn</button>}
          </div>
          <p className={styles.note}>Stop speech affects audio only. Cancelling tasks does not undo completed actions.</p>
          {notice && <p className={styles.note} role="status">{notice}</p>}
          {(voiceError || chatError) && <p className={styles.error} role="status">{voiceError || chatError}</p>}
          {(interim || transcript) && <div className={styles.section}>
            <h3>{voiceStatus === "listening" ? "Live transcript" : "Last transcript"}</h3>
            <p className={styles.transcript}>{interim || transcript}</p>
          </div>}
          {(approvals.length > 0 || chatPending.length > 0 || voicePending) && <div className={styles.section}>
            <h3>Approvals</h3>
            <p className={styles.note}>Review requests in their original workspace. No new permissions are granted here.</p>
            <ul className={styles.list}>
              {approvals.slice(0, 5).map((approval) => {
                const current = isCurrentApproval(approval, sessions, now);
                return <li key={approval.id} className={styles.card}>
                  <div className={styles.cardHead}><strong>{approval.agentName}</strong>
                    <span className={styles.warning}>{current ? `${Math.ceil((approval.expiresAt - now) / 1000)}s remaining` : "Expired or inactive"}</span></div>
                  <p className={styles.goal}>{approval.label}</p>
                  <div className={styles.meta}>{approval.reason} / {approval.toolId ?? "Plan review"}</div>
                  <div className={styles.buttons}>
                    <button type="button" className={styles.button} onClick={() => openPanel("agents")}>Review in AgentOS</button>
                    <button type="button" className={`${styles.button} ${styles.danger}`} disabled={!current}
                      onClick={() => denyApproval(approval.taskId, approval.id)}>Deny</button>
                  </div>
                </li>;
              })}
              {approvals.length > 5 && <li className={styles.note}>{approvals.length - 5} more approvals in AgentOS.</li>}
              {chatPending.length > 0 && <li><button type="button" className={styles.button} onClick={() => openPanel("assistant")}>
                Review {chatPending.length} chat actions</button></li>}
              {voicePending && <li className={styles.warning}>Use the existing voice-confirmation dialog to review this command.</li>}
            </ul>
          </div>}
          <div className={styles.section}>
            <div className={styles.cardHead}><h3>Live tasks</h3><button type="button" className={styles.button} onClick={() => openPanel("agents")}>AgentOS</button></div>
            {active.length === 0 ? <p className={styles.note}>No active agent tasks.</p> : <>
              <ul className={styles.list}>{active.slice(0, 5).map((session) => <li key={session.taskId} className={styles.card}>
                <div className={styles.cardHead}><strong>{session.agentName}</strong><span className={styles.state}>{session.status}</span></div>
                <p className={styles.goal}>{session.goal}</p>
                <button type="button" className={styles.button} onClick={() => {
                  agentOS.cancelTask(session.taskId); setNotice("Task cancellation requested; awaiting executor status.");
                }}>Cancel task</button>
              </li>)}</ul>
              {active.length > 5 && <p className={styles.note}>{active.length - 5} more tasks in AgentOS.</p>}
              <button type="button" className={`${styles.button} ${styles.danger}`} onClick={() => {
                agentOS.cancelAllTasks(); setNotice("Cancellation requested for all agent tasks.");
              }}>Stop all agent tasks</button>
            </>}
            <p className={styles.note}>Statuses come from AgentOS. Step results appear after a task finishes; no progress percentage is estimated.</p>
          </div>
          <div className={styles.section}>
            <h3>Recorded task results</h3>
            {recent.length === 0 ? <p className={styles.note}>No recorded results in this session.</p> : <ul className={styles.list}>
              {recent.map((result) => <li key={result.taskId} className={styles.card}>
                <div className={styles.cardHead}><strong>{result.agentName}</strong><span className={styles.state}>{result.status}</span></div>
                <p className={styles.goal}>{result.goal}</p>
                {result.error && <p className={styles.error}>{result.error}</p>}
                {result.steps.length > 0 && <details><summary>{result.steps.length} recorded steps</summary>
                  <ol className={styles.steps}>{result.steps.map((step, index) => <li key={`${step.id}-${index}`}>
                    <strong>{step.toolId}</strong>: {step.ok ? "Succeeded" : "Failed"} ({Math.round(step.durationMs)} ms)
                    <div className={styles.meta}>{step.detail}</div>
                  </li>)}</ol></details>}
              </li>)}
            </ul>}
          </div>
        </section>
      )}
    </aside>
  );
}
