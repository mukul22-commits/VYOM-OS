# VYOM Vision & Multimodal Intelligence

Phase 12 adds a vision layer (`core/vision/`), a multimodal context engine
(`core/multimodal/`), and a privacy surface (indicators + capture policy). It
preserves and wraps the existing hand-tracking (`core/gesture-engine/bus.ts`)
and voice (`core/voice/`) pipelines instead of replacing them.

## Model

| Concept | Detail |
| --- | --- |
| Vision provider | `VisionProvider` abstraction (OCR / document / objects / screen capabilities). Production default: **no provider attached** — analysis returns a typed `not-available` error. |
| Fixture provider | `fixtureVisionProvider` — deterministic canned outputs, **explicitly labeled LAB**, attach-only by operator decision, audited. Never the default; never presented as live vision. |
| Typed failures | `VisionError` kinds: `not-available`, `permission-denied`, `camera-unavailable`, `screen-unavailable`, `processing-failed`. |
| Camera session | `CameraSession` — consent via `requestConsent("camera", …)` (vault-ledgered), `getUserMedia` with explicit stop; policy-gated. |
| Screen session | `ScreenCaptureSession` — `requestConsent("screen", …)` (new consent kind), `getDisplayMedia` with explicit stop. |
| Capture policy | `continuousCapturePolicy` defaults to **never**. Session-scoped captures always allowed; continuous capture requires an explicit, audited policy change (`setContinuousCapturePolicy`). |
| Active captures | Registry backing the HUD privacy indicator (`stores/privacy.ts` + `components/privacy/privacy-indicator.tsx`): CAM / MIC / SCREEN badges appear only for registered live captures. The voice manager registers a MIC capture while listening and ends it on stop. |
| Gestures | `core/vision/gestures.ts` describes the existing hand-tracking state (off/searching/tracking/fallback + last gesture) for the multimodal context; it never fabricates a gesture. |
| Context engine | `buildContext` merges voice/text/document/screen/gesture/spatial into one multimodal context. |
| Redaction | Applied at the context boundary: emails, phone numbers, IPv4/IPv6, and file paths become `[redacted-…]` before any text reaches the AI layer. |
| Intent resolver | Deterministic parser for the example intents: `document-read`, `screen-explain`, `extract-key-info`, `open-investigation`. Each intent declares required modalities; `resolveIntent` reports missing modalities and refuses to plan execution without them. |

## Example intents

| Utterance | Intent | Requires |
| --- | --- | --- |
| "VYOM, read this document" | `document-read` | document |
| "VYOM, explain this error on screen" | `screen-explain` | screen |
| "VYOM, identify the important information here" | `extract-key-info` | document, screen |
| "VYOM, open the relevant investigation" | `open-investigation` | screen |

Intents are resolved against the current redacted context; a missing modality
blocks execution with an explicit reason instead of guessing.

## Privacy

- Camera and screen permissions are **never requested at boot**; both go
  through the consent ledger (`core/security/consent.ts`).
- No continuous capture: the default policy is `never`. Capture sessions are
  explicit, operator-started, and stopped on demand.
- The privacy indicator strip (CAM / MIC / SCREEN / NO CAPTURE) in the HUD
  reflects the actual capture registry — it cannot show a badge for a capture
  that was not started.
- All extracted text is redacted before context exposure; sensitive visual
  information is never transmitted unredacted.

## Access

- HUD: `VISION` button; privacy indicator chips rendered in the bottom-right
  HUD cluster.
- Tests: `tests/vision.test.ts` covers provider availability, permission
  denial, camera/screen unavailability, OCR/model failures, policy gates,
  redaction, and the intent resolver.

## Honesty notes

- There is no bundled production vision model. Real providers can be attached
  via `attachVisionProvider(provider, caller)` (audited); until then the UI
  reports "not-available" rather than pretending to see.
- Fixture outputs are labeled LAB and surfaced with a provenance badge in the
  panel; the gesture status is derived from the real gesture engine.

## Browser live provider (real hardware)

`core/vision/browser-provider.ts` adds a REAL provider that analyzes live
frames from the active camera/screen session (`getUserMedia`/`getDisplayMedia`
→ canvas pixel grab). Its analysis is honest heuristic pixel math — brightness
(Rec. 709 luma), warm/cool tone balance, motion (frame differencing), and
detail density — with exact numbers in the output text and provenance **LIVE**.

It deliberately declares only the `objects` and `screen` modalities: there is
no OCR model bundled, so OCR/document remain unavailable under this provider
rather than being faked. In the panel: ATTACH BROWSER (LIVE), start a capture
session, then run OBJECTS or SCREEN to analyze a real frame. Tests:
`tests/browser-vision.test.ts` exercises the real statistics on synthetic
frames plus the capability boundaries.