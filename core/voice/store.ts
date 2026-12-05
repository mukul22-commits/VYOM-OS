/* VYOM Voice OS store — visible state for the HUD/voice bar. Purely local; the
   manager drives it. `status` is the single source of truth for the listening
   indicator and the mute button reflects micMuted. */

import { create } from "zustand";
import type { PendingConfirmation, VoiceAvailability, VoiceStatus } from "./types";

interface VoiceState {
  status: VoiceStatus;
  micMuted: boolean;
  micPermitted: boolean;
  wakeEnabled: boolean;
  providerId: string;
  availability: VoiceAvailability;
  transcript: string;
  interimTranscript: string;
  error: string | null;
  pendingConfirmation: PendingConfirmation | null;
  lastCommand: string | null;
  lastReply: string | null;
  conversationId: string;

  setStatus: (s: VoiceStatus) => void;
  setMicMuted: (v: boolean) => void;
  setMicPermitted: (v: boolean) => void;
  setWakeEnabled: (v: boolean) => void;
  setProviderId: (id: string) => void;
  setAvailability: (a: VoiceAvailability) => void;
  setTranscript: (t: string) => void;
  setInterimTranscript: (t: string) => void;
  setError: (e: string | null) => void;
  setPendingConfirmation: (p: PendingConfirmation | null) => void;
  setLastCommand: (c: string | null) => void;
  setLastReply: (r: string | null) => void;
}

export const useVoiceStore = create<VoiceState>((set) => ({
  status: "off",
  micMuted: false,
  micPermitted: false,
  wakeEnabled: false,
  providerId: "none",
  availability: { stt: false, tts: false },
  transcript: "",
  interimTranscript: "",
  error: null,
  pendingConfirmation: null,
  lastCommand: null,
  lastReply: null,
  conversationId:
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `conv-${Date.now()}`,

  setStatus: (status) => set({ status }),
  setMicMuted: (micMuted) => set({ micMuted }),
  setMicPermitted: (micPermitted) => set({ micPermitted }),
  setWakeEnabled: (wakeEnabled) => set({ wakeEnabled }),
  setProviderId: (providerId) => set({ providerId }),
  setAvailability: (availability) => set({ availability }),
  setTranscript: (transcript) => set({ transcript }),
  setInterimTranscript: (interimTranscript) => set({ interimTranscript }),
  setError: (error) => set({ error }),
  setPendingConfirmation: (pendingConfirmation) => set({ pendingConfirmation }),
  setLastCommand: (lastCommand) => set({ lastCommand }),
  setLastReply: (lastReply) => set({ lastReply }),
}));