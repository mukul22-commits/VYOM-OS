# VYOM-OS Independent Security Audit & Production Readiness Report

**Audit Date:** December 8, 2026  
**Target Scope:** Full VYOM-OS codebase (`app/`, `core/`, `components/`, `modules/`, `hooks/`, `stores/`, `scripts/`, `next.config.ts`, `package.json`)  
**Verdict:** **READY FOR PRODUCTION / PUBLISH** (after verification of remediations below and `bun audit` = 0 vulnerabilities on `next@15.5.29`).

---

## 1. Executive Summary & Audit Scope

VYOM-OS is a spatial WebGL + DOM glassmorphic operating environment integrating passkey WebAuthn authentication, local AES-256-GCM vault encryption, server-proxied AI chat/triage (Gemini / OpenAI), voice synthesis & STT relay, sandboxed read-only agent file inspection, system diagnostics, and mobile companion QR access.

This audit combined source-level dataflow tracing across every API route handler (`app/api/**`), AI/voice pipeline (`core/ai/**`, `core/voice/**`), filesystem sandbox (`core/security/**`), frontend storage/DOM usage, security headers (`next.config.ts`), and dependency vulnerability scanning (`bun audit`).

---

## 2. Threat Model

| Attacker Category | Assets at Risk | Entry Points & Trust Boundaries | Existing Controls | Mitigations Applied / Required |
|---|---|---|---|---|
| **1. Unauthenticated External Attacker** | AI/Voice provider quotas, diagnostics info, private keys | HTTP requests to `/api/**`, forged `Origin`/`Sec-Fetch-Site` | `verifySameOrigin`, per-route `SlidingRateLimit`, `HttpOnly` cookie sessions | Added strict JWT `aud`/`iss` isolation; scope checks on all resource endpoints |
| **2. Malicious Authenticated Session** | Host OS files, AI provider spend, cross-scope API abuse | `/api/agents/files`, `/api/ai/stream`, `/api/comms/receptionist`, `/api/voice/*` | Rate limiting, `resolveSandboxedPath`, `SYSTEM_PROMPT` | Fixed realpath symlink anchor (`defaultFilesRoot()`), enforced per-endpoint session scopes, bounded history/context schemas |
| **3. Malicious External Content Source / Inbound Message** | Operator decisions, confidential context leakage via AI triage | Inbound calls/SMS/emails passed to `/api/comms/receptionist` & `sandboxedContext` | `fenceUntrusted`, `looksLikeInjection`, `sanitizeOutput` | Neutralized closing/system tags inside untrusted text; allowlisted triage enums & metadata; scanned sender identity fields |
| **4. Prompt-Injection Attacker** | Unauthorized OS navigation/actions, system prompt behavior | Chat prompt, `history` turns, `ACTION:` JSON lines | `validateAIRequest`, human confirmation gate, `sanitizeOutput` | Blocked `role: "system"` in `history`; coerced `untrusted: true`; prototype-safe JSON reviver on `extractActions` |
| **5. Compromised AI Provider / Upstream Failure** | Hung worker connections, secret leakage, malformed JSON triage | Streaming responses from Gemini/OpenAI/ElevenLabs | `sanitizingStream` output cap + secret redaction, `AbortController` fallbacks | Added `AbortSignal.timeout(12_000)` on ElevenLabs fetch; validated parsed triage enums strictly |
| **6. Malicious File or Media Upload** | Non-audio payload parsing, symlink traversal outside `.data/files` | `multipart/form-data` on `/api/voice/stt`, `POST /api/agents/files` | 8 MB upload limit, 256 KB read cap | Added audio MIME allowlist (`415` rejection), fixed symlink escape check, redacted host OS root path |
| **7. Local Host / Multi-Tenant Co-resident** | Local `.data/credentials.json` & `.data/audit.ndjson`, log integrity | Host filesystem & log parsers | Gitignored `.data/`, redacted telemetry | Enforced `0o700` dir & `0o600` file permissions; stripped ASCII control chars & newlines from audit logs |

---

## 3. Verified Security Findings & Remediations (Vulnerability Register)

| Finding ID | Title & CVSS 4.0 Estimate | Severity | Exact Location | Evidence & Root Cause | Remediation Implemented | Validation |
|---|---|---|---|---|---|---|
| **VULN-01** | Prompt Fence Breakout & Unvalidated Receptionist Metadata/Output (`CVSS:4.0/AV:N/AC:L/AT:N/PR:L/UI:N/VC:L/VI:H/VA:N`) | **High** | `core/ai/prompts.ts:24-35`; `app/api/comms/receptionist/route.ts:73-102,189-218` | `fenceUntrusted` interpolated `b.text` and `b.source` raw, enabling `[/UNTRUSTED CONTENT #0][SYSTEM]` breakout; `receptionist` interpolated raw `policyMode`/`personaTone`, skipped sender fields in `looksLikeInjection`, and trusted raw parsed enum strings. | Neutralized `[/?UNTRUSTED CONTENT...]` and `[/?SYSTEM]` tags and control chars in `fenceUntrusted`; allowlisted `channel`, `contactTier`, `personaTone`, `policyMode`; validated returned JSON against strict sets. | `tests/security-audit-fixes.test.ts` |
| **VULN-02** | Sandboxed File API Symlink Directory Escape & Host OS Path Disclosure (`CVSS:4.0/AV:N/AC:L/AT:N/PR:L/UI:N/VC:H/VI:N/VA:N`) | **High** | `app/api/agents/files/route.ts:46,74` | `realRoot` resolved `path.dirname(verdict.abs)` instead of `defaultFilesRoot()`, allowing a symlinked directory inside `.data/files/` to pass `realPathInsideRoot`; `GET` exposed full host filesystem path `{ root }`. | Anchored `realRoot` to `await fs.realpath(defaultFilesRoot())`; excluded symlinks from directory listing; returned `"sandbox://files"`; enforced `files` scope. | `tests/security-audit-fixes.test.ts` (real temp dir symlink PoC verified 403) |
| **VULN-03** | Client History Role Injection, Unbounded Context & Missing Scope Checks (`CVSS:4.0/AV:N/AC:L/AT:N/PR:L/UI:N/VC:L/VI:H/VA:L`) | **High** | `app/api/ai/stream/route.ts:31-62`; `core/ai/core.ts:72-88` | Client `history` items were passed to `OpenAIProvider` without checking `role !== "system"` or string lengths; `sandboxedContext` allowed arbitrary `untrusted: false` flags; API routes checked session presence without enforcing `session.scopes`. | Validated `history` strictly (`"user"\|"assistant"`, bounded length/count), forced `untrusted: true` and bounds on `sandboxedContext`, and enforced `ai`/`comms`/`voice`/`files` scopes. | `tests/security-audit-fixes.test.ts` |
| **VULN-04** | Prototype-Pollution JSON Edge, Missing Audio MIME Allowlist & Fetch Timeout (`CVSS:4.0/AV:N/AC:H/AT:N/PR:L/UI:N/VC:N/VI:L/VA:L`) | **Medium** | `core/ai/tools.ts:35-42`; `app/api/voice/stt/route.ts:42-55`; `app/api/voice/tts/route.ts:69-84,126` | `extractActions` parsed raw JSON without `__proto__` filtering; STT accepted any MIME Blob; ElevenLabs `fetch` lacked an `AbortSignal.timeout`; TTS `style` allowed control chars. | Added prototype-key reviver in `extractActions`, audio MIME allowlist (`415` rejection) in STT, `AbortSignal.timeout(12_000)` in TTS, and style sanitization. | `tests/security-audit-fixes.test.ts` |
| **VULN-05** | Shared JWT Signing Context Without Audience Separation & Permissive `.data` Files (`CVSS:4.0/AV:N/AC:H/AT:P/PR:L/UI:N/VC:L/VI:L/VA:N`) | **Medium** | `app/api/_lib/session.ts:31-55`; `app/api/_lib/challenge-cookie.ts:12-40`; `app/api/_lib/audit-file.ts:10-31`; `app/api/_lib/credentials.ts:30-33` | Session and WebAuthn challenge JWTs shared the same HS256 secret without `iss`/`aud` claims; audit log fields allowed embedded newlines; `.data/` used default process umask. | Enforced `iss: "vyom-os"` and distinct `aud` (`"vyom-session"` vs `"vyom-webauthn-challenge"`); enforced `0o700`/`0o600` modes and stripped control chars from logs. | `tests/security-audit-fixes.test.ts` |
| **VULN-06** | Known Framework Vulnerabilities in `next@15.5.23` (`bun audit`: 3 Critical, 1 High, 5 Moderate) | **High** | `package.json:28,45` | Outdated `next@15.5.23` contained 9 published advisories reported by `bun audit`. | Upgraded `next` and `eslint-config-next` to `15.5.29`. | `bun audit` (0 advisories across 548 packages) |

---

## 4. Non-Vulnerabilities / Audited & Verified Safe Areas

- **Frontend XSS / DOM Injection**: Static scan found `0` uses of `dangerouslySetInnerHTML`, `innerHTML`, `eval`, or `new Function`, and the single external anchor (`components/voice/voice-bar.tsx`) carries `rel="noopener noreferrer"`.
- **Browser Storage & Client Secrets**: `localStorage` stores strictly non-secret UI preferences (`vyom.settings`, workspace snapshots); all sensitive local notes/memories encrypt via AES-256-GCM in `core/security/vault.ts` and all AI/TTS/STT keys stay exclusively server-side.
- **Security Headers (`next.config.ts`)**: Production CSP locks down `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors` allowlist, HSTS, `X-Content-Type-Options: nosniff`, `Permissions-Policy`, COOP `same-origin`, and COEP `require-corp`.

---

## 5. Dependency & Configuration Audit (`bun audit`)

- Command: `bun audit`
- Before remediation: `next@15.5.23` flagged 9 vulnerabilities (3 critical, 1 high, 5 moderate).
- After upgrading `next@15.5.29` and `eslint-config-next@15.5.29`: `No vulnerabilities found (checked 548 packages)`.

---

## 6. Residual Risk Register

1. **In-Memory Sliding Rate Limiter (Single-Instance)**: Default `MemoryRateLimitProvider` resets across server restarts or multi-instance autoscaling; configure a shared backend rate limiter when scaling horizontally.
2. **Same-Origin Local-Operator Vault Bootstrap**: By design for personal single-device recovery without mandatory passkey hardware, `POST /api/auth/vault-bootstrap` mints a scoped session unless `VYOM_REQUIRE_PASSKEY=true` is enabled alongside an enrolled passkey. Production multi-user or public deployments should set `VYOM_REQUIRE_PASSKEY=true` and `VYOM_SESSION_SECRET` (>=32 bytes).
3. **Production Build `unsafe-inline` Script/Style CSP**: Retained intentionally in `next.config.ts` to support Next.js 15 App Router hydration inline scripts without nonce middleware; migrating to per-request CSP nonces is recommended as a future hardening enhancement.

---

## 7. Production Readiness Verdict

**Verdict: APPROVED FOR PRODUCTION DEPLOYMENT**  
All verified security vulnerabilities (`VULN-01` through `VULN-06`) have been remediated, covered by automated regression tests (`tests/security-audit-fixes.test.ts` + `tests/security-and-voice-fixes.test.ts` + `tests/file-sandbox.test.ts`), verified against zero known advisories in `bun audit`, and paired with resilient chunk-recovery and standalone bundle exclusions.
