# VYOM Voice OS

Voice is a first-class subsystem of VYOM. It is opt-in, on-device by default,
and every security property of the OS (permissions, audit, confirmation gates,
no client-side keys) applies to speech exactly as it does to gestures and
keyboard input.

## Architecture

```
Microphone (explicit permission)
   │
   ▼
Wake / Listening Manager  (core/voice/manager.ts)
   │  STT provider abstraction (core/voice/providers/)
   │    - web-speech (default, on-device, no keys)
   │    - relay (optional cloud STT via /api/voice/stt; keys stay server-side)
   ▼
Transcript
   │
   ▼
Intent Parser  (core/ai/command-engine.ts — parseVoiceCommand)
   │  ├─ command intent ─► Permission engine ─► OS command dispatch
   │  │                     (requiresUnlock + confirmation gate for privileged)
   │  └─ question / query ─► VYOM AI Core proxy (/api/ai/stream)
   │                          ├─ streaming reply ─► spoken via TTS provider
   │                          └─ ACTION lines ─► tool layer (validated)
   ▼
Text-to-Speech  (core/voice/tts.ts — speechSynthesis, sentence chunking)
```

## Non-negotiables

- **No client-side API keys.** The client only calls the server proxy
  (`/api/ai/stream`) and the optional STT relay (`/api/voice/stt`). Provider
  keys live in server env vars (`GEMINI_API_KEY`, `OPENAI_API_KEY`).
- **Microphone permission is explicit.** The mic never opens until the user
  clicks the mic button (a user gesture) and grants the browser permission.
  `voiceManager.ensureMicPermission()` performs the `getUserMedia({ audio })`
  request and records the grant in the audit log.
- **Visible listening state.** `useVoiceStore.status` is the single source of
  truth and drives the Voice bar (`VOICE` chip + live transcript) and the mic
  button. Every transition is shown: `idle / listening / processing /
  awaiting-confirmation / speaking / unavailable / muted`.
- **Mute + privacy control.** The mic button and `voiceManager.setMicMuted()`
  stop recognition immediately, drop pending audio, and cancel any in-flight
  turn. Privacy lock (`fist` gesture, `lock` command) force-silences voice.
- **Cancellation.** Say "stop" / "cancel" / "never mind", press `Esc`, the
  voice-bar ✕, or tap the mic again. Cancelling aborts the in-flight AI request
  (AbortController), stops TTS, and returns to idle without an error surface.
- **Interruption / barge-in.** With wake enabled (default), recognition stays
  armed while the assistant speaks. Saying *"hey vyom"* (or tapping the mic)
  cancels TTS and starts listening immediately. Logged as `barge-in`.
- **Security-relevant voice actions are audited** through the central audit
  log (`audit("voice", ...)`) — mic permission, mute, listening start/stop,
  wake, barge-in, cancelled turns, command dispatch, confirmation outcomes,
  rejected actions, provider/AI fallbacks.
- **Privileged commands require confirmation.** State-changing commands
  (`settings`, `workspace-save`, `workspace-load`, `lock`) show a spoken +
  on-screen confirmation gate; the user says "yes" / "confirm" or clicks
  CONFIRM. Read-only asks (`query`, `explain`) the user just initiated skip the
  gate by design (they are the ask). `wipe` / `export` / `unlock` are **not**
  voice-executable at all.
- **AI output never executes directly.** The model only returns text. Any
  `ACTION: {…}` line it proposes is parsed by the tool layer
  (`core/ai/tools.ts`), validated against the permission matrix
  (`AI_REQUESTABLE` only), audited, and then executed through the same OS
  command dispatch used by gestures — never by the model itself.

## Provider abstraction

`core/voice/providers/types.ts` defines `STTProvider` and `TTSProvider`.
Swapping providers is a registry change (`core/voice/providers/index.ts`) plus
a server registry for cloud STT (`core/voice/server/`). New providers never
touch the manager.

| Concern | Default | Alternative |
| --- | --- | --- |
| STT | Web Speech API (on-device) | Server relay → `VOICE_SERVER_STT_PROVIDER=openai-whisper` (keys server-side) |
| TTS | speechSynthesis (on-device) | any `TTSProvider` implementation |

## Graceful fallback

- No `SpeechRecognition` → `status: "unavailable"`, Voice bar explains why,
  keyboard/gesture input is unaffected.
- No `speechSynthesis` → assistant replies appear as notifications instead of
  audio.
- AI provider not configured → `/api/ai/stream` returns `503
  ai_provider_not_configured`; the manager speaks "The knowledge engine isn't
  configured. Direct commands still work." Direct (non-query) voice commands
  never depend on the AI provider.
- STT relay configured but the provider is down → `stt_provider_error` → the
  manager logs it and returns to idle.

## Configuration

| Env var | Purpose |
| --- | --- |
| `NEXT_PUBLIC_VOICE_STT_PROVIDER` | `web-speech` (default) or `relay` |
| `VOICE_SERVER_STT_PROVIDER` | `openai-whisper` (server relay) |
| `VOICE_SERVER_STT_MODEL` | whisper model (default `whisper-1`) |
| `OPENAI_API_KEY` / `GEMINI_API_KEY` | cloud keys, server-side only |

Wake word: "hey vyom" / "ok vyom". To disable wake listening, set
`voiceManager.setWakeEnabled(false)`.