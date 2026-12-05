# VYOM-OS Hardware QA Report (Camera, Microphone, Audio, GPU & Sensors)

## 1. Microphone & Speech-to-Text (`core/voice/manager.ts`, `core/voice/providers/relay-stt.ts`, `/app/api/voice/stt`)

| Hardware Scenario | Implemented Handling & Recovery | Automated Evidence | Physical Hardware Status |
|---|---|---|---|
| **Explicit Permission Prompt (Deferred)** | Mic is never requested at boot (`OsPage` boot stages only request nothing; mic starts only on explicit `MIC` button tap). | Code audit + `e2e/vyom-qa.spec.ts` | `PASS` |
| **Permission Denied / Blocked (`NotAllowedError` / iframe)** | `voiceManager.toggleMic()` & `RelaySTT.start()` catch `NotAllowedError`/`PermissionDeniedError`, set human-readable alert (`VoiceBar` `role="alert"`), and reset status cleanly to `idle` without crashing. | Playwright E2E stub (`NotAllowedError`) | `PASS` |
| **No Mic Hardware (`NotFoundError`) / Mic Busy (`NotReadableError`)** | Normalized into actionable messages (`"No microphone device found."`, `"Microphone is busy or unavailable in another app/tab."`) in `relay-stt.ts`. | Code audit | `PASS` (static logic) / `BLOCKED` (physical unplug/busy test) |
| **Insecure HTTP Context (`!window.isSecureContext`)** | Explicitly rejected before calling `getUserMedia` with `"Microphone requires HTTPS or localhost."` | `tests/platform-capabilities.test.ts` + code audit | `PASS` |
| **WebSpeech Failure / Safari / Firefox (`RelaySTT` Auto-Failover)** | `pickSupportedAudioMime()` negotiates Opus WebM -> MP4 AAC -> Ogg Opus -> AAC, uploads to `/api/voice/stt` (max `8 MB`, Gemini/Whisper server relay), and automatically retries once via `/api/auth/vault-bootstrap` if `401`. | Code audit + Vitest capability tests | `PASS` (logic) / `BLOCKED` (live acoustic capture in container) |

## 2. AI Voice Output / TTS (`core/voice/tts.ts`, `/app/api/voice/tts`)
- Voice ID `ibbx9zDYGvLgtYzRbqqG` is wired server-side (`/api/voice/tts` -> ElevenLabs when `ELEVENLABS_API_KEY` set, otherwise Gemini 3.8 TTS `v1beta` mapping to `Kore`).
- Audio plays via CSP-safe Blob `ObjectURL` (`media-src 'self' blob:`) and revokes ObjectURLs immediately on completion/abort/error to avoid memory leaks.
- Browser autoplay block (`NotAllowedError`) falls back cleanly to `WebSpeechTTS` (`speechSynthesis`), with immediate barge-in cancellation on `Escape` or pressing `MIC`.
- **Live Acoustic Verification:** `BLOCKED` in headless Linux container (`--mute-audio`, no speaker hardware).

## 3. Camera & Hand Tracking (`hooks/use-hand-tracking.ts`, `core/vision/privacy.ts`)
- Camera is strictly opt-in via the post-vault `ConsentGate` (`ENABLE` vs `SKIP — USE MOUSE`), never touched at boot.
- Consent grants/revocations write to encrypted `consent.ledger` in IndexedDB and surface in `PrivacyIndicator` (`cam` / `mic` / `screen` pills).
- Hand tracking runs inside a Web Worker over transferred `ImageBitmap` frames (no video leaves the device).
- Physical webcam stream testing & MediaPipe landmark tracking latency across physical webcams: `BLOCKED` (no physical webcam attached to Linux container).

## 4. 3D Rendering, GPU Tiers & Fallback (`core/rendering/scene.tsx`, `core/rendering/adaptive.tsx`)
- `probeWebGL()` detects WebGL2/WebGL1 renderer strings via `WEBGL_debug_renderer_info` and flags software/emulated GPUs (`swiftshader`, `llvmpipe`, `basic render`, `warp`, `mesa offscreen`).
- On software/low-end hardware, `detectGpu()` automatically selects `quality = "low"`, disables expensive post-processing bloom (`<Fx />`), sets `.vyom-lowfx`, and lowers canvas DPR (`[0.5, 1]`).
- When WebGL is absent, context is lost (`webglcontextlost`), React catches a rendering error (`SceneErrorBoundary`), or `?fallback2d=1` is passed, `SpatialFallbackDeck` renders a keyboard- and touch-accessible 2D glassmorphic deck covering all 16 `MODULES`.
- **Automated Verification:** Playwright verified both SwiftShader WebGL scene rendering AND `?fallback2d=1` 2D deck across viewports (`PASS`).
