/* VYOM Voice OS manager — the wake/listen state machine.
     idle ──(mic button / wake word)──► listening ──► processing
       ▲                                   │             │
       │                                   ▼             ▼
       └────────────── speaking ◄─── awaiting-confirmation
   Responsibilities:
   - explicit mic permission (getUserMedia on user action, stream tracks stopped after probe)
   - automatic failover from browser WebSpeechSTT to RelaySTT (MediaRecorder -> /api/voice/stt)
   - visible listening state + actionable error display (drives voice store / HUD)
   - mute + privacy lock control
   - push-to-talk finish vs cancel ("stop"/"cancel", Escape, cancel button)
   - interruption/barge-in while the assistant is speaking
   - command intents → permission engine → OS command dispatch
   - queries → AI Core stream (server proxy) → streaming reply spoken aloud */

import { useVoiceStore } from "./store";
import { tts } from "./tts";
import { createFallbackSTTProvider, createSTTProvider } from "./providers";
import type { STTProvider } from "./providers/types";
import {
  CANCEL_WORDS,
  CONFIRM_WORDS,
  REJECT_WORDS,
  WAKE_PHRASE,
  type PendingConfirmation,
} from "./types";
import { parseVoiceCommand, needsConfirmation, type ParsedCommand } from "@/core/ai/command-engine";
import { extractActions } from "@/core/ai/tools";
import { MODULES } from "@/modules/registry";
import { useSceneStore } from "@/stores/scene";
import { useSessionStore } from "@/stores/session";
import { useShellStore } from "@/stores/shell";
import { useNotificationStore } from "@/stores/notifications";
import { audit } from "@/core/security/audit-log";
import { audio } from "@/core/audio/synth";
import { registerCapture, endCapture } from "@/core/vision/privacy";

/** Commands a voice turn may ever execute. Everything else is refused. */
const VOICE_EXECUTABLE: ParsedCommand["type"][] = [
  "open",
  "rotate",
  "expand",
  "collapse",
  "search",
  "explain",
  "query",
  "freeze",
  "lock",
  "launcher",
  "settings",
  "workspace-save",
  "workspace-load",
];

type ListenMode = "off" | "wake" | "listen";

/** Strip model artifacts (code fences, ACTION lines, markdown) for UI display. */
function cleanForDisplay(raw: string): string {
  const cleaned = raw
    .replace(/```[\s\S]*?```/g, "")
    .replace(/^ACTION:\s*\{.*\}$/gm, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[#*`_>~|]/g, "")
    .replace(/^\s*[-•]\s+/gm, "• ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return cleaned || raw.trim().split("\n")[0] || "Done.";
}

/** What TTS should say: display-clean plus no URLs/bullets/line noise. */
function spokenText(raw: string): string {
  return cleanForDisplay(raw)
    .replace(/https?:\/\/\S+/g, "link")
    .replace(/•/g, ",")
    .replace(/\n+/g, ". ")
    .slice(0, 600);
}

function isMicPolicyBlocked(): boolean {
  if (typeof document === "undefined") return false;
  const doc = document as Document & {
    featurePolicy?: { allowsFeature?: (f: string) => boolean };
    permissionsPolicy?: { allowsFeature?: (f: string) => boolean };
  };
  try {
    if (doc.permissionsPolicy?.allowsFeature?.("microphone") === false) return true;
    if (doc.featurePolicy?.allowsFeature?.("microphone") === false) return true;
  } catch {
    /* ignore */
  }
  return false;
}

class VoiceManager {
  private stt: STTProvider | null = null;
  private mode: ListenMode = "off";
  private resumeListenAfterSpeak = false;
  private aiAbort: AbortController | null = null;
  private history: { role: "user" | "assistant"; content: string }[] = [];
  private privacyUnsub: (() => void) | null = null;
  private micCaptureId: string | null = null;

  init(): void {
    if (typeof window === "undefined") return;
    const store = useVoiceStore.getState();

    this.privacyUnsub?.();
    this.privacyUnsub = null;

    const primary = createSTTProvider();
    const fallback = primary.available() ? primary : createFallbackSTTProvider();
    this.stt = fallback && fallback.available() ? fallback : null;
    const ttsAvailable = tts.available;

    store.setProviderId(this.stt?.id ?? "none");
    store.setAvailability({
      stt: this.stt !== null,
      tts: ttsAvailable,
      reason: this.stt ? undefined : "Microphone capture & speech recognition are not available in this browser.",
    });

    if (!this.stt) {
      store.setStatus("unavailable");
      audit("voice", "stt-unavailable", { ok: false });
      return;
    }

    store.setStatus("idle");
    if (store.wakeEnabled && store.micPermitted && this.stt.id !== "relay") {
      this.startWakeListening();
    }

    this.privacyUnsub = useSessionStore.subscribe((s, prev) => {
      if (s.privacyLocked && !prev.privacyLocked) this.forceSilence("privacy-lock");
    });
  }

  dispose(): void {
    this.privacyUnsub?.();
    this.privacyUnsub = null;
    this.forceSilence("dispose");
    this.releaseCaptureBadge();
    this.stt?.cancel?.();
    this.stt = null;
    this.mode = "off";
  }

  isRelayActive(): boolean {
    return this.stt?.id === "relay";
  }

  // ---- explicit mic permission + push-to-talk ------------------------------
  async toggleMic(): Promise<void> {
    const store = useVoiceStore.getState();
    if (store.micMuted) {
      store.setMicMuted(false);
      audit("voice", "mic-unmuted", { ok: true });
    }

    if (store.status === "listening") {
      if (this.stt?.id === "relay") {
        this.finishListening();
      } else {
        this.cancel();
      }
      return;
    }

    if (store.status === "processing" || store.status === "speaking") {
      this.cancel();
      return;
    }

    if (tts.speaking) {
      tts.cancel();
      audit("voice", "barge-in", { ok: true, detail: "mic-button" });
    }

    if (!this.stt) {
      this.init();
      if (!this.stt) {
        store.setError("Microphone speech input is unavailable in this browser.");
        return;
      }
    }

    if (this.stt.id === "relay") {
      if (typeof window !== "undefined" && !window.isSecureContext) {
        const reason = "Microphone requires HTTPS or localhost.";
        audit("voice", "mic-insecure-context", { ok: false });
        store.setStatus("idle");
        store.setError(reason);
        return;
      }
      if (isMicPolicyBlocked()) {
        const reason = "Microphone permission blocked by embedded frame policy.";
        audit("voice", "mic-frame-policy-blocked", { ok: false });
        store.setMicPermitted(false);
        store.setStatus("idle");
        store.setError(reason);
        return;
      }
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
        const reason = "Browser mediaDevices.getUserMedia API is unavailable.";
        audit("voice", "mic-api-unavailable", { ok: false });
        store.setStatus("idle");
        store.setError(reason);
        return;
      }
      this.startListening();
      return;
    }

    const perm = await this.ensureMicPermission();
    if (!perm.ok) {
      store.setStatus("idle");
      store.setError(perm.reason ?? "Microphone permission was denied.");
      return;
    }
    this.startListening();
  }

  finishListening(): void {
    const store = useVoiceStore.getState();
    if (store.status !== "listening" || !this.stt) return;
    if (this.stt.id === "relay") {
      store.setInterimTranscript("Transcribing speech…");
      store.setStatus("processing");
      this.releaseCaptureBadge();
      this.stt.stop();
    } else {
      this.cancel();
    }
  }

  async ensureMicPermission(): Promise<{ ok: boolean; reason?: string }> {
    const store = useVoiceStore.getState();
    if (isMicPolicyBlocked()) {
      store.setMicPermitted(false);
      const reason = "Microphone permission blocked by embedded frame policy.";
      audit("voice", "mic-frame-policy-blocked", { ok: false });
      return { ok: false, reason };
    }
    if (store.micPermitted) return { ok: true };
    if (typeof window !== "undefined" && !window.isSecureContext) {
      const reason = "Microphone requires HTTPS or localhost.";
      audit("voice", "mic-insecure-context", { ok: false });
      return { ok: false, reason };
    }
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      const reason = "Browser mediaDevices.getUserMedia API is unavailable.";
      audit("voice", "mic-api-unavailable", { ok: false });
      return { ok: false, reason };
    }
    try {
      const probeStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      probeStream.getTracks().forEach((track) => track.stop());
      store.setMicPermitted(true);
      store.setError(null);
      audit("voice", "mic-permission-granted", { ok: true });
      return { ok: true };
    } catch (err) {
      store.setMicPermitted(false);
      const name = err instanceof DOMException || err instanceof Error ? err.name : "";
      const reason =
        name === "NotFoundError" || name === "DevicesNotFoundError"
          ? "No microphone device found."
          : name === "NotAllowedError" || name === "PermissionDeniedError"
            ? "Microphone permission blocked by browser or frame policy."
            : name === "NotReadableError" || name === "TrackStartError"
              ? "Microphone is busy or unavailable in another app/tab."
              : "Unable to access microphone.";
      audit("voice", "mic-permission-denied", { ok: false, detail: name || reason });
      return { ok: false, reason };
    }
  }

  setMicMuted(muted: boolean): void {
    useVoiceStore.getState().setMicMuted(muted);
    if (muted) {
      this.forceSilence("mute");
      audit("voice", "mic-muted", { ok: true });
    } else {
      audit("voice", "mic-unmuted", { ok: true });
    }
  }

  private releaseCaptureBadge(): void {
    if (this.micCaptureId) {
      endCapture(this.micCaptureId);
      this.micCaptureId = null;
    }
  }

  // ---- listening -------------------------------------------------------------
  private startListening(): void {
    const store = useVoiceStore.getState();
    if (!this.stt || store.micMuted) return;
    if (useSessionStore.getState().privacyLocked) {
      audit("voice", "listening-denied", { ok: false, detail: "privacy-lock" });
      return;
    }
    this.mode = "listen";
    store.setStatus("listening");
    store.setError(null);
    store.setInterimTranscript("");
    this.releaseCaptureBadge();
    this.micCaptureId = registerCapture("microphone", "voice");
    void this.stt.start(this.callbacks);
    audit("voice", "listening-started", { ok: true, detail: this.stt.id });
  }

  private startWakeListening(): void {
    if (!this.stt || this.stt.id === "relay" || this.mode !== "off") return;
    if (useVoiceStore.getState().micMuted || !useVoiceStore.getState().micPermitted) return;
    if (useSessionStore.getState().privacyLocked) return;
    this.mode = "wake";
    void this.stt.start(this.callbacks);
  }

  private stopSTT(abort = false): void {
    if (abort && this.stt?.cancel) {
      this.stt.cancel();
    } else {
      this.stt?.stop();
    }
    this.mode = "off";
    this.releaseCaptureBadge();
  }

  private callbacks = {
    onReady: () => {
      const store = useVoiceStore.getState();
      store.setMicPermitted(true);
      store.setError(null);
    },
    onInterim: (text: string) => {
      useVoiceStore.getState().setInterimTranscript(text);
      if (this.mode === "wake" && WAKE_PHRASE.test(text)) {
        this.handleWake();
      }
    },
    onFinal: (text: string) => {
      useVoiceStore.getState().setInterimTranscript("");
      if (this.mode === "wake") return;
      this.handleFinal(text);
    },
    onError: (err: unknown) => {
      const store = useVoiceStore.getState();
      const rawMsg = err instanceof Error ? err.message : String(err);
      const wasListening = this.mode === "listen" || store.status === "listening";
      this.releaseCaptureBadge();

      // Seamless failover: if browser Web Speech fails in an iframe, offline,
      // or restricted recognition environment (even when mic hardware itself is permitted),
      // switch automatically to MediaRecorder -> /api/voice/stt.
      const webSpeechServiceError =
        /network|service-not-allowed|language-not-supported|speech-start-failed|audio-capture/i.test(rawMsg) ||
        (store.micPermitted && /not-allowed/i.test(rawMsg));

      if (this.stt?.id === "web-speech" && webSpeechServiceError) {
        const fallback = createFallbackSTTProvider();
        if (fallback) {
          this.stt.cancel?.();
          this.stt = fallback;
          store.setProviderId(fallback.id);
          this.mode = "off";
          audit("voice", "stt-failover", { ok: true, detail: `${rawMsg} -> relay` });
          if (wasListening) {
            this.startListening();
          } else {
            store.setStatus("idle");
          }
          return;
        }
      }

      if (/not-allowed|permission|blocked|PermissionDeniedError|NotAllowedError/i.test(rawMsg)) {
        store.setMicPermitted(false);
      }

      const friendly =
        rawMsg === "not-allowed" || rawMsg === "PermissionDeniedError" || rawMsg === "NotAllowedError"
          ? "Microphone permission blocked by browser or frame policy."
          : rawMsg || "Voice input failed.";
      store.setError(friendly);
      store.setInterimTranscript("");
      store.setStatus("idle");
      this.mode = "off";
      audit("voice", "stt-error", { ok: false, detail: rawMsg });
    },
  };

  /** Wake word heard — barge in over any speech and start listening. */
  private handleWake(): void {
    if (tts.speaking) {
      tts.cancel();
      audit("voice", "barge-in", { ok: true, detail: "wake-word" });
    }
    useVoiceStore.getState().setInterimTranscript("");
    this.startListening();
  }

  // ---- turn handling ---------------------------------------------------------
  private handleFinal(text: string): void {
    const store = useVoiceStore.getState();
    store.setTranscript(text);
    store.setError(null);
    audio.gestureChime();

    if (CANCEL_WORDS.test(text.trim())) {
      this.cancel();
      audit("voice", "cancelled", { ok: true, detail: "spoken" });
      return;
    }

    if (store.pendingConfirmation) {
      if (CONFIRM_WORDS.test(text.trim())) {
        this.confirmPending(true);
      } else if (REJECT_WORDS.test(text.trim())) {
        this.confirmPending(false);
      } else {
        this.confirmPending(false);
        this.handleFinal(text);
      }
      return;
    }

    this.parseAndRun(text);
  }

  private parseAndRun(text: string): void {
    const store = useVoiceStore.getState();
    this.resumeListenAfterSpeak = this.mode === "listen" && this.stt?.id !== "relay";
    if (this.stt?.id === "relay") {
      this.mode = "off";
      this.releaseCaptureBadge();
    } else {
      this.stopSTT();
    }
    store.setStatus("processing");

    const cmd = parseVoiceCommand(text);

    if (!cmd || (cmd.type === "query" && !cmd.module)) {
      void this.runQuery(text);
      return;
    }

    if (!VOICE_EXECUTABLE.includes(cmd.type)) {
      store.setStatus("idle");
      audit("voice", "command-refused", { ok: false, detail: cmd.type });
      tts.speak("That command isn't available by voice.");
      return;
    }

    if (useSessionStore.getState().privacyLocked) {
      store.setStatus("idle");
      audit("voice", "command-denied", { ok: false, detail: "privacy-lock" });
      return;
    }

    const privileged = needsConfirmation(cmd.type) && !["query", "explain"].includes(cmd.type);
    if (privileged) {
      const pending: PendingConfirmation = { command: cmd, text };
      store.setPendingConfirmation(pending);
      store.setStatus("awaiting-confirmation");
      audit("voice", "confirmation-requested", { ok: true, detail: cmd.type });
      tts.speak("Say confirm to proceed, or cancel.");
      return;
    }

    this.executeCommand(cmd);
  }

  confirmPending(ok: boolean): void {
    const store = useVoiceStore.getState();
    const pending = store.pendingConfirmation;
    store.setPendingConfirmation(null);
    if (!pending) return;
    if (ok) {
      audit("voice", "confirmation-granted", { ok: true, detail: pending.command.type });
      this.executeCommand(pending.command);
    } else {
      audit("voice", "confirmation-rejected", { ok: false, detail: pending.command.type });
      store.setStatus("idle");
      tts.speak("Cancelled.");
      this.settleToWake();
    }
  }

  // ---- OS command dispatch --------------------------------------------------
  private executeCommand(cmd: ParsedCommand): void {
    const store = useVoiceStore.getState();
    const scene = useSceneStore.getState();
    const session = useSessionStore.getState();

    switch (cmd.type) {
      case "open": {
        const index = cmd.module ? MODULES.findIndex((m) => m.id === cmd.module) : -1;
        if (index >= 0) {
          scene.openModule(index);
          store.setLastCommand(`open:${cmd.module}`);
        } else if (cmd.module) {
          tts.speak(`I don't have a module called ${cmd.module}. You can open: ${MODULES.map((m) => m.id).join(", ")}.`);
          store.setLastCommand("open:unknown");
        }
        break;
      }
      case "rotate":
        scene.swipe((cmd.payload?.direction === "left" ? 1 : -1) * (Math.PI / 4), 2);
        break;
      case "expand": {
        const sel = scene.selectedCard;
        if (sel !== null) scene.expandModuleByIndex(sel);
        break;
      }
      case "collapse":
        scene.collapseModule();
        break;
      case "freeze": {
        const next = !session.frozen;
        session.setFrozen(next);
        store.setLastCommand(`freeze:${next}`);
        break;
      }
      case "lock":
        session.setPrivacyLocked(true);
        session.setVaultUnlocked(false);
        void import("@/core/security/vault").then(({ vault }) => vault.lock());
        audio.warningPulse();
        break;
      case "launcher":
        useShellStore.getState().openPanel("launcher");
        break;
      case "settings":
        useShellStore.getState().openPanel("settings");
        break;
      case "workspace-save":
      case "workspace-load":
        useShellStore.getState().openPanel("workspaces");
        break;
      case "search":
      case "explain":
      case "query":
        void this.runQuery(cmd.payload?.term ? String(cmd.payload.term) : cmd.module ?? "");
        return;
      default:
        audit("voice", "command-unsupported", { ok: false, detail: cmd.type });
        return;
    }

    store.setStatus("idle");
    store.setLastCommand(cmd.type);
    audit("voice", `command:${cmd.type}`, { ok: true, detail: cmd.module ?? "" });
    this.settleToWake();
  }

  // ---- AI assistant query (streaming, spoken aloud) -------------------------
  private async runQuery(text: string): Promise<void> {
    const store = useVoiceStore.getState();
    if (!text.trim()) {
      store.setStatus("idle");
      this.settleToWake();
      return;
    }

    this.aiAbort?.abort();
    const controller = new AbortController();
    this.aiAbort = controller;
    store.setStatus("processing");
    store.setLastReply(null);

    try {
      const res = await fetch("/api/ai/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: text,
          conversationId: store.conversationId,
          history: this.history.slice(-8),
        }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        const fallback =
          res.status === 503
            ? "The knowledge engine isn't configured. Direct commands still work."
            : res.status === 401
              ? "Voice session expired — re-unlock your vault to continue."
              : "I couldn't reach the knowledge engine right now.";
        audit("voice", "ai-fallback", { ok: false, detail: `${res.status}` });
        throw new Error(fallback);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let reply = "";
      while (true) {
        if (controller.signal.aborted) break;
        const { done, value } = await reader.read();
        if (done) break;
        reply += decoder.decode(value, { stream: true });
      }
      reader.releaseLock();

      if (controller.signal.aborted) {
        store.setStatus("idle");
        this.settleToWake();
        return;
      }

      if (!reply.trim()) {
        throw new Error("The assistant returned nothing.");
      }

      this.history.push({ role: "user", content: text.slice(0, 800) });
      this.history.push({ role: "assistant", content: reply.slice(0, 2000) });
      if (this.history.length > 16) this.history.splice(0, this.history.length - 16);

      for (const action of extractActions(reply)) {
        if (action.verdict.allowed && action.parsed) {
          audit("voice", "ai-action", { ok: true, detail: action.parsed.type });
          this.executeCommand(action.parsed);
        } else {
          audit("voice", "ai-action-rejected", { ok: false, detail: action.verdict.reason ?? "rejected" });
        }
      }

      useNotificationStore.getState().push("info", "VYOM", cleanForDisplay(reply).slice(0, 120));
      store.setLastReply(cleanForDisplay(reply));
      if (tts.available) {
        store.setStatus("speaking");
        tts.speak(spokenText(reply), {
          onend: () => {
            if (useVoiceStore.getState().status === "speaking") useVoiceStore.getState().setStatus("idle");
            this.settleToWake();
          },
        });
      } else {
        store.setStatus("idle");
        this.settleToWake();
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "Voice services unavailable.";
      store.setError(message);
      store.setStatus("idle");
      if (tts.available) tts.speak(message);
      audit("voice", "ai-query-failed", { ok: false, detail: message.slice(0, 120) });
      this.settleToWake();
    } finally {
      this.aiAbort = null;
    }
  }

  // ---- cancellation & silence --------------------------------------------------
  cancel(): void {
    this.aiAbort?.abort();
    this.aiAbort = null;
    tts.cancel();
    this.resumeListenAfterSpeak = false;
    this.stopSTT(true);
    useVoiceStore.getState().setPendingConfirmation(null);
    useVoiceStore.getState().setInterimTranscript("");
    useVoiceStore.getState().setStatus("idle");
    this.settleToWake();
  }

  private forceSilence(reason: string): void {
    this.aiAbort?.abort();
    this.aiAbort = null;
    tts.cancel();
    this.stopSTT(true);
    useVoiceStore.getState().setPendingConfirmation(null);
    useVoiceStore.getState().setInterimTranscript("");
    useVoiceStore.getState().setStatus("idle");
    audit("voice", "silenced", { ok: true, detail: reason });
  }

  private settleToWake(): void {
    const store = useVoiceStore.getState();
    if (store.micMuted || useSessionStore.getState().privacyLocked) {
      this.resumeListenAfterSpeak = false;
      return;
    }
    if (this.resumeListenAfterSpeak && !tts.speaking) {
      this.resumeListenAfterSpeak = false;
      this.startListening();
      return;
    }
    if (store.wakeEnabled && store.micPermitted && this.stt?.id !== "relay") {
      this.startWakeListening();
    }
  }

  // ---- settings ------------------------------------------------------------------
  setWakeEnabled(enabled: boolean): void {
    useVoiceStore.getState().setWakeEnabled(enabled);
    if (enabled) {
      this.settleToWake();
      audit("voice", "wake-enabled", { ok: true });
    } else {
      if (this.mode === "wake") this.stopSTT(true);
      audit("voice", "wake-disabled", { ok: true });
    }
  }
}

export const voiceManager = new VoiceManager();