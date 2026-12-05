/* Voice provider registry (client-side). Uses RelaySTT when requested OR when
   running without Web Speech API (or inside cross-origin iframes where Web
   Speech network recognition is blocked). */

import type { STTProvider, TTSProvider } from "./types";
import { WebSpeechSTT, WebSpeechTTS } from "./web-speech";
import { RelaySTT } from "./relay-stt";

export function createSTTProvider(): STTProvider {
  if (process.env.NEXT_PUBLIC_VOICE_STT_PROVIDER === "relay") {
    return new RelaySTT();
  }
  const web = new WebSpeechSTT();
  if (web.available()) return web;
  const relay = new RelaySTT();
  if (relay.available()) return relay;
  return web;
}

export function createFallbackSTTProvider(): STTProvider | null {
  const relay = new RelaySTT();
  return relay.available() ? relay : null;
}

export function createTTSProvider(): TTSProvider {
  return new WebSpeechTTS();
}

export { WebSpeechSTT, WebSpeechTTS } from "./web-speech";
export { RelaySTT } from "./relay-stt";