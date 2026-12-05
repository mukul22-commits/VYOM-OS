# VYOM-OS Performance & Scalability QA Audit

**Scope:** Bundle structure, 3D WebGL frame-time adaptation, background video playback, WASM overhead, and server rate-limit/persistence bottlenecks.

---

## 1. Client & 3D Rendering Performance Controls Verified

| Area | Implemented Behavior | Source File | Status |
|---|---|---|---|
| **DPR Clamping** | `<Canvas dpr={lowQuality ? [0.5, 1] : [0.6, 1.6]}>` caps pixel fillrate on Retina (`2x`/`3x`) displays to prevent GPU thermal throttling. | `core/rendering/scene.tsx` | `PASS` (code + Chromium headless) |
| **Software GPU & Low-Spec Detection** | `probeWebGL()` identifies `SwiftShader`, `llvmpipe`, `Basic Render`, `WARP`, and `Mesa Offscreen`. `detectGpu()` automatically drops quality to `low`, applies `.vyom-lowfx`, cuts particle count (`3000 -> 700`), reduces `<Environment>` resolution (`128 -> 64`), and disables Bloom `<Fx />`. | `core/platform/capabilities.ts`, `core/rendering/scene.tsx`, `app/(os)/os/page.tsx` | `PASS` |
| **Adaptive Frame-Time Controller** | `<AdaptiveQuality>` samples active R3F frame timings and adjusts `effectiveQuality` between `high`, `medium`, and `low` (particles `3000 -> 1800 -> 700`). | `core/rendering/adaptive.tsx`, `core/rendering/scene.tsx` | `PASS` |
| **Background Wallpaper Pacing** | Dashboard wallpaper `<video>` automatically pauses while `stage === "vault"` or when `motionEnabled === false`, saving decoder CPU/battery during auth and reduced-motion sessions. | `app/(os)/os/page.tsx` | `PASS` |
| **ObjectURL Lifecycle** | Server TTS audio ObjectURLs (`tts.ts`) and Blob uploads revoke immediately on playback end, error, or barge-in abort to avoid memory bloat across extended sessions. | `core/voice/tts.ts`, `core/voice/providers/relay-stt.ts` | `PASS` |

## 2. Bottlenecks & Scalability Risks Found During Audit

| # | Severity | Finding | Current State / Mitigation Plan |
|---|---|---|---|
| P-01 | High | **PBKDF2 310,000-iteration unlock on slow mobile CPUs** (`core/security/vault.ts`) adds ~1.5–3s latency during cold unlock and vault reset in single-threaded JS/WASM environments. | Preserved at 310k iterations in production for cryptographic margin (`VYOM_PBKDF2_ITERATIONS` override supported for test/tuned profiles); documented for WebAuthn PRF fast-unlock upgrade path. |
| P-02 | Critical | **In-memory rate limiting & local disk persistence** (`app/api/_lib/rate-limit.ts`, `core/ai/rate-limit.ts`, `app/api/_lib/credentials.ts`, `.data/audit.ndjson`) are process-local. Multi-instance autoscaling splits rate-limit counters and drops passkey/audit consistency across pods. | Identified as release blocker for horizontally scaled cloud deployments; targeted for remediation via PostgreSQL (Cloud SQL) / shared store in Master Task 3. |
| P-03 | Medium | **Hardware FPS benchmarking** (60 FPS target on desktop iGPU/dGPU, 30–60 FPS on mid-tier Android/iOS) cannot be measured accurately under container SwiftShader CPU rasterization. | Marked `BLOCKED` until physical hardware GPU benchmark pass; Playwright verified functional non-crashing rendering under worst-case SwiftShader emulation. |
