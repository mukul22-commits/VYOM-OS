# VYOM-OS Design System & UI/UX Audit

## 1. Visual Architecture & Aesthetic Direction

- **Surface Model**: Spatial glassmorphic command deck over a deep obsidian/midnight canvas (`#04081a`), using directional radial ambient contrast rather than flat heavy drop shadows.
- **Typographic System**:
  - Primary sans stack: `--vyom-sans: "Plus Jakarta Sans", "Avenir Next", "Segoe UI", system-ui, -apple-system, sans-serif` (antialiased, hermetic build with zero blocking runtime font requests).
  - Telemetry & numeric discipline: `.tabular-nums` applied on live HUD clocks, network latency breakdowns, diagnostics metrics, fallback card counters, and message timestamps.
- **Architectural Shape Language (Zero-Pill Discipline)**:
  - Interactive status indicators (`.hud-chip`, `.spatial-fallback-badge`, `.focus-chip`, `.armed-chip`, `.voice-muted`) use refined `8px–10px` rectangular glass radii with crisp `1px` borders rather than generic `999px` pills.

---

## 2. Spatial Canvas & Resilient Compatibility Deck

- **3D Scene (`core/rendering/scene.tsx`, `core/rendering/card.tsx`)**:
  - Translucent crystal glass cards with double-sided typography planes (`LabelPlane`), spring physics (`SpringVector3`), and drag-to-orbit handoffs.
  - **Reduced Motion Compliance**: `Card` (`useFrame`) suspends continuous sinusoidal float oscillation when `motionEnabled` is disabled, and `GlyphAssembly` (`components/boot/boot.tsx`) renders static assembled geometry under `prefers-reduced-motion: reduce`.
- **2D Fallback & Chunk Resilience (`app/(os)/os/page.tsx`, `core/rendering/fallback-deck.tsx`)**:
  - Both dynamic imports (`SpatialScene` and `Overlays`) run through `loadChunkWithRetry` (exponential retry + 30s-guarded auto-refresh on stale chunk URLs) and wrap inside `ChunkBoundary`.
  - When WebGL is unavailable or a transient `ChunkLoadError` occurs, `SpatialFallbackDeck` renders immediately with `ArrowLeft`/`ArrowRight` keyboard navigation, card index counter (`N/14`), and a **RETRY 3D ENGINE** CTA.

---

## 3. Navigation, Modals, AI & Voice Ergonomics

- **Modal Focus Architecture (`components/shell/overlays.tsx`)**:
  - `Overlays` restores trigger element focus upon panel close, binds `Escape` to close any open modal/drawer, and traps `Tab` / `Shift+Tab` keyboard cycling within visible modal controls.
- **HUD Telemetry & Network Speed Popover (`components/hud/hud.tsx`)**:
  - Compact essential HUD (`SYS`, `NET`, clock/date, bottom dock) stays uncluttered by default while toggling granular telemetry live from Dashboard checkboxes.
  - `NET` latency popover now dismisses smoothly via `Escape` or outside pointer interaction.
- **AI Assistant & Voice Feedback (`components/ai/assistant-panel.tsx`, `components/voice/voice-bar.tsx`)**:
  - Live `role="log" aria-live="polite"` chat stream, one-click **COPY** button with visual `COPIED` confirmation on assistant responses, **RETRY** CTA on errored assistant turns, and explicit operator authorization gates (`DISMISS` / `AUTHORIZE`) before any AI-proposed OS action runs.
  - Voice bar displays discrete listening/processing/speaking states cleanly and labels every interactive button for screen readers.
- **Accessible Tab Semantics (`modules/comms/comms-panel.tsx`, `modules/personal/personal-panel.tsx`, `modules/cyber/cyber-panel.tsx`)**:
  - Tab strips expose `role="tablist"`, `role="tab"`, `aria-selected`, and explicit `type="button"` across controls to prevent unintended form submissions.

---

## 4. Responsive Breakpoints & WCAG 2.2 AA Baseline

- **Breakpoints**: Desktop (`>=1024px`), tablet (`<=768px`), compact mobile (`<=480px`), and short viewports (`max-height: 600px`) adjust dock wrapping, split grids, chat height, and full-width composers without clipping.
- **Coarse-Pointer Touch Targets**: Minimum `44px` button heights (`@media (pointer: coarse)`) on touch devices with clear `:focus-visible` `2px` cyan focus rings across keyboard interactions.
