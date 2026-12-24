# VYOM OS — Security Architecture

> Status: current as of the security audit (2026-08). This document supersedes
> and extends `docs/security-decisions.md` and `docs/threat-model.md`. It
> describes the **final** design: what exists, how the pieces verify each
> other, what was fixed in the audit, and what residual risk is accepted.

## 1. Trust boundaries

```
Browser (untrusted)                     Server (trusted)
┌────────────────────────────────┐      ┌──────────────────────────────┐
│ WebGL render loop              │      │ /api/auth/*     WebAuthn RP   │
│ Gesture worker (MediaPipe)     │      │ /api/ai/stream  Gemini proxy  │
│ Vault (WebCrypto, memory only) │ ───► │ /api/integrity   manifest HMAC│
│ IndexedDB (AES-256-GCM)        │      │ env secrets (never shipped)   │
│ Client audit log (vault-enc.)  │      │ .data/audit.ndjson (append)   │
└────────────────────────────────┘      └──────────────────────────────┘
         ▲ local-only, on-device
```

Hard rule: the server never sees the vault key, recovery secret, or any
plaintext vault record. Everything the server knows about the user is a
WebAuthn public key and a 15-minute session JWT.

## 2. WebAuthn authentication (`app/api/auth/*`, `app/api/_lib/*`)

- **Registration** (`register/route.ts`): server generates options
  (`attestationType: "none"`, userVerification preferred), stores the challenge
  in a signed JWT cookie (`vyom_challenge` / `__Host-vyom_challenge` in prod,
  5 min TTL, HttpOnly, SameSite=Strict). Verify binds: challenge type, RPID,
  origin, and — since the audit — **the username chosen at start** (a swap
  between start and verify is rejected).
- **Authentication** (`login/route.ts`): challenge-bound ceremony, then
  counter update (`updateCounter`), session issue, audit. The credential
  public key lives in `.data/credentials.json` (gitignored, server-side).
  Vault secrets never touch this file.
- **Session issue**: JWT (HS256, jose) with `sub`, `role: "user"`, least-
  privilege `scopes`. Since the audit, scope generation is a single `"session"`
  claim (previously an N-length duplicated array).
- **Rate limiting** (new in audit): sliding window, 10 attempts/min/client IP
  on both auth routes. The challenge cookie is single-use and cleared after
  every verified ceremony.
- **RP config**: `VYOM_RP_ID` / `VYOM_ORIGIN` env overrides; deployments behind
  proxies must pin these (Host-header-derived defaults are dev-only).

## 3. AES-GCM vault (`core/security/vault.ts`)

- Random 256-bit AES-GCM vault key encrypts every persistent record.
- The vault key is **wrapped** with a KEK derived via PBKDF2-SHA256
  (310,000 iterations) from the user recovery secret, and stored as
  `{ salt, iv, ciphertext }` in IndexedDB (`vyom-vault`).
- Plaintext key exists only inside a non-extractable `CryptoKey` object; never
  in the DOM, never transmitted, never in localStorage.
- Audit fixes:
  - **Wrap-IV bug (critical)**: `create()` previously generated a fresh IV for
    `wrapKey` and then stored a *different* random IV — every vault became
    permanently un-unlockable. The wrap IV is now stored verbatim
    (`core/security/vault.ts:87-96`).
  - **Record-key AAD binding**: `setRecord`/`getRecord` pass the record key as
    AES-GCM `additionalData`, so ciphertext cannot be swapped between record
    keys by a profile-level attacker (test: `tests/vault.test.ts`).
  - **Re-initialization guard**: `create()` throws
    `VaultError("already_initialized")` if a wrapped key exists, preventing
    accidental data-loss overwrites.
- Recovery secret policy (new): ≥ 10 characters and at least one non-letter.
  Enforced at creation in `use-vault.ts` with matching UI copy.
- `wipe()` clears key material and all records.

## 4. Session management (`app/api/_lib/session.ts`, `app/api/auth/session`)

- 15-minute JWT in an HttpOnly, SameSite=Strict cookie; silent refresh only
  inside a 5-minute slack window (`/api/auth/me` refreshes opportunistically;
  explicit refresh at `POST /api/auth/session`).
- Audit fixes:
  - **`__Host-` cookie prefix** in production (`__Host-vyom_session`,
    `__Host-vyom_challenge`) — immune to subdomain cookie shadowing.
  - **Secret strength is enforced**: `VYOM_SESSION_SECRET` must be ≥ 32
    characters or the server fails closed (same for `VYOM_INTEGRITY_KEY`,
    HMAC key ≥ 32 bytes).
  - **`clearSessionCookie` is awaited** — previously fire-and-forget
    (`void cookies().then(...)`), which raced response finalization and could
    leave the cookie behind after logout.
- Stateless by design: logout clears the cookie; a stolen token is bounded by
  the 15-minute TTL. Server-side session revocation is a documented residual
  risk for a single-user local OS.

## 5. Permission matrix (`core/security/permissions.ts`, `core/ai/command-engine.ts`)

- Every module scope, command type, and gesture is registered in one
  capability registry. Commands carry a severity (`casual | confirm |
  reauthenticate`); `wipe` requires reauthentication; `export`, `settings`,
  `query` require confirmation.
- The **AI may only request** `open/rotate/expand/collapse/search/explain/query`
  (`AI_REQUESTABLE`). Destructive/vault/network commands are not in the AI
  surface at all. `validateAIRequest()` and `needsConfirmation()` are the
  enforcement points; no streamed `ACTION:` line is ever executed anywhere in
  the client (see §9).
- Unknown gestures are logged and never acted on.

## 6. Consent ledger (`core/security/consent.ts`)

- Camera/microphone are never requested at boot. First acquisition happens only
  via the explicit consent gate (hand-tracking opt-in), and every grant/denial
  is recorded in the vault (`consent.ledger`, encrypted, capped at 200 entries,
  revocable). MediaPipe inference runs on-device in a Web Worker over
  transferred `ImageBitmaps`; video never leaves the browser. The fist gesture
  blanks the feed, stops the session, and locks the vault.

## 7. Audit logging (`core/security/audit-log.ts`, `app/api/_lib/audit-file.ts`)

- Client: append-only log encrypted inside the vault; pre-unlock boot events
  queue in a sealed `vyom-boot-log` store and flush into the vault on unlock.
  Exportable, deletable, never transmitted.
- Server: `.data/audit.ndjson` append-only mirror for auth/AI/integrity events;
  logging never throws.
- Audit fixes:
  - **Flush actually persists**: `flushPendingAudit()` previously moved
    pre-auth entries into memory and deleted the store without writing to the
    vault — boot events were lost unless a later event triggered a write.
    It now persists immediately.
  - **Writes are serialized**: concurrent `audit()` calls used to interleave
    `getRecord`/`setRecord` and drop entries; a promise chain now serializes
    them (`auditSettled()` exposes quiescence for tests).

## 8. Integrity verification (`core/security/integrity.ts`, `app/api/integrity/route.ts`)

- Boot gate (application-level, per ADR-002 — not secure boot): client fetches
  `manifest.json`, `manifest.sig.json`, and the server-computed digest from
  `/api/integrity` (HMAC-SHA256 over the digest with `VYOM_INTEGRITY_KEY`),
  then SHA-256-samples up to 8 declared assets. Any mismatch refuses boot with
  the orange HUD warning.
- Audit fixes (all three would have failed every production boot):
  - **Asset hashes** were computed over the hex-encoded bytes instead of the
    raw bytes; hashing is now raw (`sha256Bytes`).
  - **Manifest digest** was computed over `JSON.stringify(parsed)` which is
    *not* canonical; the client now digests the raw manifest bytes exactly as
    the server does.
  - **Rate limiting** on the public `/api/integrity` endpoint; key-length
    enforcement for `VYOM_INTEGRITY_KEY`.
- Note: the returned HMAC `signature` is not verifiable in the browser (it is
  a symmetric-key MAC). The real binding is the server-computed digest; a full
  asymmetric signature (public key embedded in the client) is a Phase-5
  upgrade path.

## 9. CSP / security headers (`next.config.ts`)

Production CSP configured in `next.config.ts`: `default-src 'self'`;
`script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:` (Next.js inline
hydration scripts + MediaPipe WASM); `style-src 'self' 'unsafe-inline'`;
`object-src 'none'`; `base-uri 'self'`; `form-action 'self'`;
`img-src 'self' blob: data:`; `media-src 'self' blob:`;
`worker-src 'self' blob:`; `font-src 'self' data:`;
`connect-src 'self' https://generativelanguage.googleapis.com https://storage.googleapis.com https://cdn.jsdelivr.net`;
and `frame-ancestors` currently allows `'self'` plus AI Studio preview domains
(`https://aistudio.google.com`, `https://ai.studio`, `*.googleusercontent.com`,
`*.usercontent.goog`). For standalone public domains where iframe embedding is
unwanted, narrow `frame-ancestors` to `'none'` before launch.

Headers also include `Permissions-Policy` (`camera=(self)`,
`microphone=(self)`, `publickey-credentials-*`, `geolocation=(self)`,
`clipboard-write=(self)`, `usb=()`), HSTS, `X-Content-Type-Options: nosniff`,
`Referrer-Policy: strict-origin-when-cross-origin`,
`Cross-Origin-Opener-Policy: same-origin`,
`Cross-Origin-Embedder-Policy: require-corp` (required for MediaPipe
`SharedArrayBuffer`), and `Cross-Origin-Resource-Policy: cross-origin`.
The relaxed dev CSP (adds `'unsafe-eval'`) is dev-only and never shipped.

## 10. AI security boundaries (`app/api/ai/stream/route.ts`)

- **No client-side AI UI is wired yet** (Phase 2); the proxy is the only AI
  surface. It requires a valid session, enforces a 30 req/min sliding window,
  8k prompt / 12k context caps, a 60s timeout, and schema validation.
- **Prompt-injection sandbox**: untrusted context is wrapped in
  `[UNTRUSTED CONTENT #N source=…]` blocks and declared as data in the system
  prompt; output passes through a credential redactor (API keys, AWS
  access ids, PEM private keys, card numbers, bearer tokens) that also audits
  every redaction.
- Audit fix: the Gemini API key moved from the URL query string (where it
  lands in access logs) to the `x-goog-api-key` header.
- **Client-side trust note**: the server cannot distinguish which module's
  data a client sends to the model; sandboxing is advisory. Data custody is
  client-side by design, and the AI has no execution path: `ACTION:` lines in
  output are never parsed or executed. Any future client that interprets them
  must pass through `validateAIRequest` + the confirmation gesture gate.
- Server does not log prompts; only module/status metadata.

## 11. What the audit found and fixed (summary)

| # | Severity | Finding | Fix |
|---|----------|---------|-----|
| 1 | critical | Vault wrap-IV mismatch → vault permanently un-unlockable | store the wrap IV (`vault.ts`) |
| 2 | critical | Integrity asset hash over hex-text → boot always fails | raw-byte hashing (`integrity.ts`) |
| 3 | critical | Manifest digest over non-canonical re-serialization → boot always fails | digest raw manifest bytes |
| 4 | high | `flushPendingAudit` never wrote to vault → boot events lost | persist on flush |
| 5 | high | Concurrent `audit()` writes could drop entries | serialized persist chain |
| 6 | high | Logout cookie clear was fire-and-forget → logout could fail | awaited clear |
| 7 | high | Gemini API key in URL query string → log leakage | `x-goog-api-key` header |
| 8 | medium | CSP allowed bare `wss:` connect-src | pinned connect-src |
| 9 | medium | No rate limits on auth/integrity routes | sliding window per client IP |
| 10 | medium | Session/challenge cookies lacked `__Host-` prefix | prefix in production |
| 11 | medium | Weak secret defaults accepted (sessions, challenge, integrity key) | ≥ 32 chars, fail closed |
| 12 | medium | Vault records not bound to their record key (swap risk) | AES-GCM AAD |
| 13 | medium | `vault.create()` could overwrite an existing vault | re-init guard |
| 14 | medium | Recovery secret policy weak (8 chars) | ≥ 10 chars + non-letter |
| 15 | low | Registration username not bound to ceremony | challenge-bound username |
| 16 | low | Session scopes claim duplicated `"session"` N times | single claim |

## 12. Verification

- `npm run typecheck` — clean
- `npm run lint` — no warnings or errors (eslint flat config, next/core-web-vitals)
- `npm test` — 18/18 passing (vault lifecycle + wrap-IV regression + AAD swap
  guard, integrity raw-byte + canonical-digest regression, command-engine
  gates, audit-log flush + serialization)
- `npm run build` — production build succeeds, all routes compiled

## 13. Residual risk (accepted, documented)

- Browser-origin compromise (extension/debugger) defeats any web-app control;
  the vault key lives in JS memory (ADR-001).
- Registration is open on the host — anyone who can reach it can register a
  passkey. Acceptable for a single-user personal OS; mitigated by rate limits.
  Multi-user isolation would require a bootstrap/admin role (not in scope).
- Stateless JWTs cannot be server-revoked; 15-min TTL bounds exposure.
- `/api/integrity` HMAC signature is decorative client-side; see §8.
- AI output redaction may false-positive on long digit runs (e.g., epoch ms);
  accepted trade-off.
- `credentials.json` read-modify-write is not locked (single-writer, low risk).
- WebAuthn PRF vault-key wrapping (authenticator-derived KEK) remains a
  Phase-5 upgrade (ADR-001 follow-up).