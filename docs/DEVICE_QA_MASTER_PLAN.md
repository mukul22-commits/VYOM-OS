# VYOM-OS Device & Cross-Browser QA Master Plan

**Project:** VYOM-os (`vyom-os` v0.1.0)  
**Target Environment:** Next.js 15 App Router, React 19, Three.js / React Three Fiber, Rapier3D WASM, MediaPipe Tasks Vision, WebCrypto, SimpleWebAuthn  
**Verification Standard:** Evidence-based QA with strict status tagging (`PASS`, `FAIL`, `BLOCKED`, `NOT TESTED`, `NOT APPLICABLE`)

---

## 1. Objectives & Scope

This QA plan establishes cross-device, cross-browser, hardware, accessibility (WCAG 2.2 AA), 3D/GPU fallback, responsive layout, security, and performance verification criteria for VYOM-OS across its explicitly supported consumer desktop, laptop, tablet, and mobile platforms.

### In-Scope Targets
1. **Desktop Operating Systems:** Windows 10/11, macOS (Apple Silicon & Intel), ChromeOS.
2. **Mobile & Tablet Operating Systems:** Android 12–15 phones/tablets, iOS 16–18 (iPhone), iPadOS 16–18 (iPad).
3. **Browser Engines:** Blink (Chrome / Edge / Android Chrome / Samsung Internet), Gecko (Firefox Desktop/Android), WebKit (macOS Safari / iOS & iPadOS WebKit).
4. **Hardware Subsystems:** Camera (`getUserMedia` + MediaPipe hand-tracking worker), Microphone (`WebSpeech` + `MediaRecorder` -> `/api/voice/stt` relay + `/api/voice/tts`), WebGL / WebGL2 GPU pipelines & SwiftShader / 2D fallback (`SpatialFallbackDeck`).
5. **Authentication & Security:** WebAuthn passkey registration/login (`@simplewebauthn/browser` & `@simplewebauthn/server`), PBKDF2-wrapped AES-256-GCM local vault with forgotten-secret reset, CSRF same-origin enforcement, `HttpOnly` partitionable cookies, CSP, rate limiting.

---

## 2. Container Execution Environment & Known Verification Boundaries

| Verification Dimension | Method Available in Current Container | Boundary / Constraint |
|---|---|---|
| TypeScript & Static Analysis | `npm run typecheck` (`tsc --noEmit`), `npm run lint` (`next lint`) | Executed natively in container |
| Unit & Subsystem Suites | `npm test` (`vitest run`, 50 files / 496 tests) | Executed natively with Node + `fake-indexeddb` |
| Production Build Check | `npm run build` (`next build`) | Verified cleanly in container |
| Automated E2E + WCAG 2.2 AA | Playwright + `@axe-core/playwright` against live Next.js server on port `3000` | Bundled binary is Chromium headless (`chrome-headless-shell`) using SwiftShader software WebGL |
| Mobile/Tablet Responsive Testing | Playwright emulation profiles (`Pixel 5`, `iPhone 13` Chromium-backed, `768x1024` touch, `320x568`–`1920x1080`) | Viewport, DPR, touch & reduced-motion media tested; native Safari WebKit & Firefox engines unavailable (`BLOCKED`) |
| Physical Device & Sensor Hardware | Real iOS/Android/Windows/macOS/ChromeOS hardware, camera, microphone, platform biometric authenticators | Unavailable in headless Linux container (`BLOCKED` pending physical device lab sign-off) |

---

## 3. Release Quality Gates

1. **Zero TypeScript / ESLint Errors:** `npm run typecheck` and `npm run lint` must exit `0`.
2. **Unit & Integration Regression Pass:** 100% of Vitest suites (`tests/*.test.ts`) pass without skipped assertions.
3. **Browser E2E & Accessibility Gate:** Zero `serious` or `critical` `@axe-core/playwright` violations (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`), zero uncaught `pageerror` exceptions, zero horizontal overflow across `320px`–`1920px`, clean mic-denial and 401 session error recovery.
4. **Graceful Degradation:** Automatic or explicit (`?fallback2d=1`) activation of `SpatialFallbackDeck` on non-WebGL/context-loss environments; `RelaySTT` automatic failover when Web Speech API is absent or blocked; recovery-secret fallback when `PublicKeyCredential` or secure context is absent.
5. **Security Invariants:** No plaintext keys shipped to client, `HttpOnly` cookies, same-origin CSRF enforcement on mutations, rate limiting, and fail-closed verification on invalid passkeys/challenges.
