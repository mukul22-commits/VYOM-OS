# VYOM-OS Security QA Report

**Audit Method:** Code & configuration review (`next.config.ts`, `app/api/**`, `core/security/**`, `core/ai/**`), live Vitest security suites (`tests/vault.test.ts`, `tests/security-and-voice-fixes.test.ts`, `tests/relay-hardening.test.ts`, `tests/enterprise.test.ts`, `tests/totp-mfa.test.ts`, `tests/file-sandbox.test.ts`, `tests/net-security.test.ts`, `tests/integrity.test.ts`), `bun audit`, and Playwright security error-path verification.

---

## 1. Security Controls Verified (`PASS`)

| Domain | Control Verified | Evidence |
|---|---|---|
| **Client-Side Encryption (`core/security/vault.ts`)** | Random AES-256-GCM DEK wrapped via PBKDF2-SHA256 (310,000 iterations), AES-GCM AAD record-key binding (prevents record swapping), re-initialization guard (`already_initialized`), `wipeVault()` reset. | `tests/vault.test.ts` (7/7 passing) |
| **Session & Cookie Hardening (`app/api/_lib/session.ts`, `origin.ts`)** | Short-lived 15-min HS256 JWT (`jose`) stored in `HttpOnly` cookie (`__Host-vyom_session` with `SameSite=None; Secure; Partitioned` over HTTPS; `SameSite=Lax` on loopback HTTP). Ephemeral process-scoped 32-byte CSPRNG fallback only when `VYOM_SESSION_SECRET` unset in non-distributed dev. | Code audit + Playwright 401/session tests |
| **CSRF & Same-Origin Enforcement (`app/api/_lib/origin.ts`)** | `verifySameOrigin()` rejects `Sec-Fetch-Site: cross-site`, `Origin: null`, and cross-host `Origin` headers on mutating `/api/*` routes. | Code audit across auth, AI, voice, diag routes |
| **Security Headers & CSP (`next.config.ts`)** | Production headers set `Content-Security-Policy` (`script-src 'self' 'wasm-unsafe-eval' blob:`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `upgrade-insecure-requests`, strict `frame-ancestors`), HSTS, `X-Content-Type-Options: nosniff`, `Permissions-Policy` (geolocation/usb/bluetooth denied; camera/mic/webauthn `(self)`), `COOP: same-origin`, `COEP: require-corp`, `CORP: same-origin`. | `next.config.ts` audit |
| **AI Gateway & Prompt Injection Sandboxing (`app/api/ai/stream/route.ts`, `core/ai/*`)** | Server-only `GEMINI_API_KEY` via SDK/header (never exposed to browser), authenticated session required (`401` when missing), 8k prompt cap, untrusted data wrapped in `[UNTRUSTED CONTENT ...]` blocks, credential redaction on streamed output, UI human-confirmation gate for `ACTION:` commands (`AssistantPanel`). | `tests/ai-core.test.ts`, `tests/ai-privacy.test.ts`, Playwright 401 test |
| **File Sandbox & Integrity (`app/api/agents/files/route.ts`, `core/security/integrity.ts`)** | `realpath` confinement inside `VYOM_FILES_ROOT`; raw-byte SHA-256 asset hashing + canonical manifest digest checking. | `tests/file-sandbox.test.ts` (7/7), `tests/integrity.test.ts` (3/3) |

---

## 2. Active Security Findings & Remediation Items (Audited Before Cloud Release)

| ID | Severity | Finding | Status / Remediation Target |
|---|---|---|---|
| **SEC-QA-01** | **Critical** | `bun audit` reported **9 vulnerabilities in `next@15.5.23`** (3 Critical, 1 High, 5 Moderate — including RCE/Image Optimization/ISR cache poisoning/Server Actions DoS advisories fixed in `>=15.5.24` / `>=15.5.28`). | `FAIL` (open remediation; upgrade `next` + `eslint-config-next` in Master Task 3) |
| **SEC-QA-02** | **High** | `app/api/auth/vault-bootstrap/route.ts` allows minting a scoped session (`ai`, `voice`, `comms`, `files`) before any passkey is enrolled on non-loopback hosts (`!loopback && hasPasskey` only blocks *after* first passkey). First unauthenticated visitor on a public Internet URL before operator setup could bootstrap a session. | `FAIL` (must lock down production public hosts or require signed enrollment/auth token in Master Task 3) |
| **SEC-QA-03** | **High** | Ephemeral `VYOM_SESSION_SECRET` random fallback (`origin.ts`) and local `.data/credentials.json` + in-memory rate limits fail across restarts or multiple cloud instances. | `FAIL` for multi-instance production (fail-closed env validation + Cloud SQL persistence scheduled in Master Task 3) |
| **SEC-QA-04** | **Medium** | `COOP: same-origin` + `COEP: require-corp` in `next.config.ts` can block third-party OAuth/Firebase popup windows (`window.opener` communication) if sign-in relies on cross-origin popups; must verify `same-origin-allow-popups` vs worker requirements when integrating Workspace OAuth. | Documented for Master Task 2 Workspace OAuth integration |
