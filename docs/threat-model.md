# VYOM OS — Threat Model

> Status: living document. Every phase must re-run this model and may not widen
> the attack surface without an accepted mitigation. Build order: Phase 0 →
> Phase 1 → Phase 2 → Phase 3 → Phase 4 → Phase 5.

## 1. Scope

VYOM is a client-heavy web application (Next.js 15 + WebGL/R3F) running in a
browser. It renders a spatial operating system over a camera feed and, from
Phase 2, streams AI responses through a server proxy. This model covers the
browser client, the server API surface, and the local IndexedDB vault.

## 2. Assets

| Asset | Where it lives | Protection |
| --- | --- | --- |
| Vault key (256-bit) | Browser memory (Web Crypto) | Never DOM, never transmitted |
| Vault data (calendar, portfolio, transcripts, config) | IndexedDB, AES-256-GCM | Encrypted at rest with random vault key |
| Recovery secret / PIN | Browser memory | PBKDF2-derived KEK (310k iterations) |
| WebAuthn credentials | Server `.data/credentials.json` | Passkey ceremony, server holds public key only |
| Session token (15 min) | HttpOnly, SameSite=Strict cookie | Short TTL, silent refresh, HS256 |
| Provider API key (Gemini) | Server env | Never shipped to client |
| OAuth connector tokens | Vault (Phase 3) | Per-module scopes, PKCE |

## 3. Threat inventory

### 3.1 Malicious prompts (prompt injection)
- **Scenario:** untrusted news/social content steers the AI to exfiltrate vault
  data or issue commands.
- **Mitigation:** untrusted content is wrapped in `[UNTRUSTED CONTENT]` blocks
  and declared as data in the system prompt; AI output can only *propose*
  allowlisted commands (`core/security/permissions.ts`); the command engine
  validates before any action; a jailbreak detector logs to the audit trail and
  dims the UI to warning orange.

### 3.2 XSS via AI-rendered content
- **Scenario:** a streamed answer containing HTML/script is injected into the
  holographic renderer.
- **Mitigation:** holographic text accepts a whitelisted rich-text grammar only
  (no raw HTML); output sanitization pipeline in the `/api/ai/stream` proxy
  redacts credential patterns; CSP blocks inline scripts in production.

### 3.3 Camera / microphone abuse
- **Scenario:** camera activates without user intent; frames leave the device.
- **Mitigation:** camera/mic are **never requested at boot**; first acquisition
  is gated on an intentional gesture through the consent ledger
  (`core/security/consent.ts`); MediaPipe inference runs in a Web Worker on
  transferred `ImageBitmap`s — video never leaves the browser; the fist gesture
  blanks the feed and locks the vault.

### 3.4 API-key exfiltration
- **Scenario:** an attacker extracts the Gemini key from the client bundle.
- **Mitigation:** no key ships to the client. All LLM traffic goes through the
  server proxy (`/api/ai/stream`) which holds keys in env vars, enforces rate
  limits, request-size limits, timeouts, and schema validation. Outbound calls
  are pinned to `*.googleapis.com` via CSP.

### 3.5 Session hijacking
- **Scenario:** a stolen token is replayed.
- **Mitigation:** HttpOnly + SameSite=Strict cookie, 15-minute TTL, HS256-signed
  with a server secret, silent refresh only within a slack window.

### 3.6 Supply-chain tampering
- **Scenario:** a malicious dependency is published.
- **Mitigation:** lockfiles committed; `npm audit` + `osv-scanner` gating CI;
  SBOM per release; Renovate with provenance verification (Phase 5 checklist).

### 3.7 Local data theft from the browser profile
- **Scenario:** a co-user copies the IndexedDB blob or devtools memory.
- **Mitigation:** all persistent data is AES-256-GCM encrypted with a random
  vault key that is never written to disk in plaintext; the key is wrapped by a
  PBKDF2-derived KEK and (Phase 0.5) recoverable via WebAuthn PRF.

## 4. Key trust boundaries

```
Browser (untrusted)                Server (trusted)
┌──────────────────────────────┐   ┌──────────────────────────────┐
│ WebGL render loop            │   │ /api/auth/*  WebAuthn RP      │
│ Gesture worker (MediaPipe)   │   │ /api/ai/stream  Gemini proxy  │
│ Vault (WebCrypto, memory)    │──►│ /api/integrity  manifest HMAC │
│ IndexedDB (encrypted)        │   │ env secrets (keys)            │
└──────────────────────────────┘   └──────────────────────────────┘
        ▲ only local, on-device
```

## 5. Per-phase deltas
- **Phase 1:** gesture commands validated against the whitelist; unknown
  gestures log, never act; fist = privacy lock; camera consent gate.
- **Phase 2:** prompt-injection sandboxing; action permission matrix; ephemeral
  transcripts; "VYOM, lock" kill phrase; rate-limited, audited AI proxy.
- **Phase 3:** OAuth/PKCE, per-module scopes, sanitized data adapters, system
  telemetry never auto-sent, data self-sovereignty.
- **Phase 4:** gesture lock pattern; permission-gated environment changes;
  emergency wipe with re-auth; trails are visual-only.
- **Phase 5:** Sentinel module, threat feed, proximity defense, signed
  manifests, zero-knowledge backup, scoped network diagnostics (never
  transmitted).

## 6. Assumptions & residual risk
- Browser-origin compromise (extension, debugger) defeats any web app control;
  the vault key lives in JS memory.
- WebAuthn PRF wrapping is not yet wired; recovery secret is the current
  unwrap path (documented in `security-decisions.md`).
- Signed-manifest verification is an application-level gate, not secure boot;
  real deployments also need HTTPS, immutable artifacts, and protected CI/CD.
