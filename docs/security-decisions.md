# VYOM OS — Security Decisions (ADRs)

## ADR-001: WebAuthn authenticates; it does not encrypt
**Status:** Accepted
**Context:** Spec 7.1 requires separating authentication from data encryption.
**Decision:** Passkeys authenticate the session (`/api/auth/*`, SimpleWebAuthn,
RP "VYOM OS"). Vault encryption uses a **random 256-bit AES-GCM key** wrapped
with a KEK derived from a user recovery secret (PBKDF2-SHA256, 310k
iterations). The plaintext vault key exists only inside Web Crypto key objects.
**Follow-up (Phase 5):** WebAuthn PRF extension to wrap the vault key with an
authenticator-derived key, keeping the recovery secret as fallback.

## ADR-002: Integrity is an application gate, not secure boot
**Status:** Accepted
**Context:** Web apps cannot do hardware-style secure boot.
**Decision:** `manifest.sig.json` carries the digest of `manifest.json`; the
client cross-checks it against the server-computed HMAC digest from
`/api/integrity`, then samples assets by SHA-256. Failure = orange HUD chip and
boot refusal. In development the gate reports "dev build" to keep iteration
fast.
**Follow-up:** CI regenerates the manifest and HMAC on every release with a
protected `VYOM_INTEGRITY_KEY`.

## ADR-003: Keys never ship to the browser
**Status:** Accepted
**Decision:** All provider API traffic flows through the Next.js server proxy
(`/api/ai/stream`) holding keys in env vars, with schema validation, rate
limits, request-size limits, timeouts, and structured audit events. CSP pins
outbound connections to `*.googleapis.com`. No third-party telemetry.

## ADR-004: Camera and mic are consent-gated and local-only
**Status:** Accepted
**Decision:** Media streams are never requested at boot. First acquisition is
triggered by explicit user intent and recorded in the vault consent ledger.
MediaPipe inference runs on-device in a Web Worker over transferred
`ImageBitmap`s. The fist gesture blanks the feed and locks the vault.

## ADR-005: AI output is never executable
**Status:** Accepted
**Decision:** The command engine accepts only typed, allowlisted commands
(`core/security/permissions.ts`). AI may request only `open/rotate/expand/
collapse/search/explain/query`; vault/network/system operations require a
second confirmation gesture. Jailbreak attempts trip the orange warning and the
audit log.

## ADR-006: Per-module least-privilege scopes
**Status:** Accepted
**Decision:** Each module has an isolated capability scope; connector tokens
(Phase 3) use OAuth/PKCE, live encrypted in the vault, and are never shared
across modules. The scene-graph capability registry enforces reads.

## ADR-007: All springs, no linear easing
**Status:** Accepted
**Decision:** Every state transition is spring-based (`core/animation/
springs.ts`). CSS animates only boot fade; render-loop motion is mass-
spring-damper. Camera drift is a Lissajous path, paused by the freeze gesture.

## ADR-008: Server audit log is append-only, local
**Status:** Accepted
**Decision:** Client audit events encrypt into the vault; pre-unlock events
queue in a sealed boot-log store and flush on unlock. Server auth/AI events
append to `.data/audit.ndjson`. Exportable, deletable, never silently
transmitted.
