# VYOM-OS Accessibility Audit (WCAG 2.2 AA & Keyboard / Screen Reader / Reduced Motion)

**Standard:** WCAG 2.0/2.1/2.2 Levels A & AA (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`)  
**Tooling:** `@axe-core/playwright` v4.14.1 (`AxeBuilder`) + Keyboard/Focus/Reduced-Motion E2E verification (`e2e/vyom-qa.spec.ts`)

---

## 1. Accessibility Remediation & Hardening Implemented

| Area | Finding / Requirement | Implementation | Source |
|---|---|---|---|
| **HUD Dock Label-in-Name (WCAG 2.5.3)** | Axe `label-content-name-mismatch` detected that short visible button text (`COMMS`, `APPS`, `SET`, `MIC`) did not appear inside their `aria-label` attributes (`"Open Calls..."`, etc.), breaking speech-control activation. | Updated `Hud` dock buttons so every accessible name begins with the exact visible label (`"AI: ..."`, `"COMMS: ..."`, `"APPS: ..."`, `"DASHBOARD: ..."`, `"SET: ..."`, `"MIC: ..."`, `"LIVE: ..."`, `"MIC OFF: ..."`), plus `aria-pressed` toggle semantics. | `components/hud/hud.tsx` |
| **Modal Dialog Semantics (`role="dialog"`, `aria-modal`)** | Modal overlays (`VaultModal`, `ConsentGate`, `Launcher`, `DashboardPanel`, `SettingsPanel`, `AssistantPanel`, `CommsPanel`, `ModuleWorkspacePanel`) require explicit dialog semantics and accessible names. | Added `role="dialog"`, `aria-modal="true"`, and explicit `aria-label` attributes across overlays and launcher. | `components/boot/boot.tsx`, `components/launcher/launcher.tsx`, `components/settings/settings-panel.tsx` |
| **Keyboard Focus Entry & Restoration** | Opening/closing panels via dock buttons or `Escape` must move focus into interactive controls and restore focus cleanly to the invoking trigger on close. | `Overlays` captures `document.activeElement` before mount, moves focus to the first enabled interactive control inside `.modal-overlay`, traps `Escape` to close active panels/voice cancel, and restores trigger focus on close. | `components/shell/overlays.tsx`, `hooks/use-gestures.ts` |
| **2D Accessible Spatial Alternative (WebGL Bypass / Motor & Screen Reader Access)** | 3D `<Canvas>` carousel cards are opaque to screen readers and fail when WebGL is disabled or constrained. | `SpatialFallbackDeck` exposes all 16 glass cards as semantic `role="listbox"` / `role="option"` elements with `aria-selected`, Previous/Next buttons (`44x44px` minimum), and explicit `OPEN <MODULE>` action; also accessible on-demand via `?fallback2d=1` or WebGL fallback. | `core/rendering/scene.tsx` |
| **Reduced Motion (`prefers-reduced-motion: reduce`)** | Background video & CSS animations must respect OS-level reduced motion preferences. | `app/globals.css` enforces `@media (prefers-reduced-motion: reduce)` CSS transition/animation dampening; `readSettings()` initializes `motionEnabled = !prefersReducedMotion`; `OsPage` pauses `#dashboard-live` video when `!motionEnabled`. | `app/globals.css`, `core/settings/settings.ts`, `app/(os)/os/page.tsx` |
| **Touch Target Sizing (WCAG 2.5.8 / Mobile Usability)** | Mobile coarse-pointer controls need enlarged tap areas to prevent accidental activations. | `@media (pointer: coarse)` enforces `min-height: 40px` on action/glass/quality/env buttons and `36x36px` on dismiss buttons; `.spatial-nav-btn` enforces `44x44px`. | `app/globals.css` |

## 2. Live Browser Axe Scans Covered
Playwright + AxeBuilder audits are executed across:
1. Vault creation/unlock modal (`CREATE VAULT`)
2. Camera consent gate modal (`HAND TRACKING`)
3. Minimal Home HUD + 3D spatial shell (`Home HUD`)
4. Home Dashboard Checkboxes Customizer (`Dashboard Customizer`)
5. All Applications 16-card Launcher (`All Applications Launcher`)
6. Calls, Messages & AI Receptionist dialog (`Comms & Receptionist`)
7. Settings dialog (`Settings Dialog`)
8. 2D Spatial Card Deck (`2D Spatial Fallback Deck` via `?fallback2d=1`)

## 3. Manual Assistive Tech Gaps (Transparently Marked)
- Real **NVDA / JAWS (Windows)**, **VoiceOver (macOS / iOS)**, and **TalkBack (Android)** screen-reader auditory walkthroughs require physical OS runtimes and are currently marked `BLOCKED` pending physical device QA.
