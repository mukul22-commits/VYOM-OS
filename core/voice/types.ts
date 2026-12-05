/* VYOM Voice OS — shared types (client + server). Pure types. */

import type { ParsedCommand } from "@/core/ai/command-engine";

export type VoiceStatus =
  | "off" // not initialized or disabled
  | "unavailable" // browser lacks speech support / services down
  | "idle" // armed, waiting for push-to-talk or wake word
  | "listening" // microphone live, hearing speech
  | "processing" // transcript received, parsing / acting
  | "awaiting-confirmation" // privileged command needs explicit confirmation
  | "speaking"; // assistant responding aloud

export interface VoiceAvailability {
  stt: boolean;
  tts: boolean;
  reason?: string;
}

export interface PendingConfirmation {
  command: ParsedCommand;
  text: string;
}

/** Words that cancel the current turn (processing, confirmation, speech). */
export const CANCEL_WORDS = /^(stop|cancel|never ?mind|forget it|cancel that|abort)$/i;

/** Words that confirm a pending privileged command. */
export const CONFIRM_WORDS = /^(yes|confirm|go ahead|do it|proceed|yep|yeah|ok(ay)?)$/i;

/** Words that reject a pending privileged command. */
export const REJECT_WORDS = /^(no|nope|don'?t|cancel|never ?mind|back)$/i;

/** Wake phrases for hands-free activation. */
export const WAKE_PHRASE = /^(hey vyom|ok vyom|vyom)(\s|,|$)/i;