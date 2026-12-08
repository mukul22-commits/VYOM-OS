# VYOM-OS Audit & Verification Walkthrough

# Security Summary

- **Session Cryptography & Embedded Frame Cookies (`app/api/_lib/origin.ts`, `app/api/_lib/session.ts`, `app/api/_lib/challenge-cookie.ts`)**:
  - Replaced throw-on-missing-env session secret crashes with process-scoped `crypto.randomBytes(32)` CSPRNG fallback when `VYOM_SESSION_SECRET` is omitted, preventing unconfigured startup failures without hardcoding static keys.
  - Enforced strict issuer (`vyom-os`) and distinct audience claims (`vyom-session` vs `vyom-webauthn-challenge`) so challenge cookies can never verify as authenticated session tokens.
  - Added HTTPS-aware cookie flags (`SameSite=None; Secure; Partitioned` under HTTPS, `SameSite=Lax` on local HTTP) paired with strict same-origin CSRF enforcement (`verifySameOrigin`) checking `Origin` and `Sec-Fetch-Site` on mutating endpoints.
- **Symlink Escape Remediation & Filesystem Redaction (`app/api/agents/files/route.ts`)**:
  - Anchored `fs.realpath(...)` confinement verification strictly to `defaultFilesRoot()` rather than the parent directory of the target path, blocking symlinked subdirectory escapes outside `.data/files/`.
  - Redacted host OS directory paths from `GET /api/agents/files` (`root: "sandbox://files"`), filtered directory symlinks, and enforced the `"files"` session scope.
- **Prompt-Injection Fencing & Schema/Scope Hardening (`core/ai/prompts.ts`, `core/ai/core.ts`, `core/ai/tools.ts`, `app/api/ai/stream/route.ts`, `app/api/comms/receptionist/route.ts`)**:
  - Hardened `fenceUntrusted` against `[UNTRUSTED CONTENT]` / `[/UNTRUSTED CONTENT]` / `[SYSTEM]` breakout tags and sanitized `source` attributes.
  - Enforced strict `role` (`"user" | "assistant"`), item count, and character bounds on `history` and `sandboxedContext` (forcing `untrusted: true`) in both `/api/ai/stream` and `runAI`, preventing client `"system"` role injection.
  - Enforced strict allowlists for `channel`, `contactTier`, `personaTone`, and `policyMode` on `/api/comms/receptionist`, scanned sender metadata for prompt injection, and validated returned model JSON enums before building triage objects.
  - Hardened `extractActions` JSON parsing against `__proto__` / `constructor` / `prototype` keys and enforced per-route session scopes (`ai`, `comms`, `voice`, `files`).
- **Voice Relay, File Permissions & Audit Hygiene (`app/api/voice/stt/route.ts`, `app/api/voice/tts/route.ts`, `app/api/_lib/audit-file.ts`, `app/api/_lib/credentials.ts`, `app/api/auth/{login,register}/route.ts`)**:
  - Enforced `"voice"` scope across voice endpoints, validated audio MIME allowlists on `/api/voice/stt`, added a 12s `AbortSignal.timeout` on upstream ElevenLabs TTS calls, and stripped control characters from TTS `style` metadata.
  - Enforced `0o700` directory and `0o600` file permissions for `.data/audit.ndjson` and `.data/credentials.json` while stripping control characters/newlines from audit log entries.
- **Dependency Patch Upgrade (`package.json`)**:
  - Upgraded `next` and `eslint-config-next` from `15.5.23` -> `15.5.29`, resolving all 9 Next.js advisories (`bun audit`: 0 vulnerabilities across 548 packages).

## PoC Verification

| Finding / Feature | Verification Method | Status |
|---|---|---|
| Per-route rate-limiter isolation (`windowMs`, `max`) | `tests/security-and-voice-fixes.test.ts` (strict max=2 vs max=5 keys verified independent) | Verified |
| CSRF `Origin` / `Sec-Fetch-Site: cross-site` blocking | `tests/security-and-voice-fixes.test.ts` (`verifySameOrigin` rejects `cross-site`, `null`, and mismatched origins with HTTP 403) | Verified |
| Prompt fence breakout & prototype-safe ACTION parsing | `tests/security-audit-fixes.test.ts` (`fenceUntrusted` neutralizes tags; `extractActions` drops `__proto__` & rejects `wipe`) | Verified |
| Symlinked directory escape containment & OS path redaction | `tests/security-audit-fixes.test.ts` (`/api/agents/files` returns HTTP 403 `outside_sandbox` on outside symlink and `"sandbox://files"` on GET) | Verified |
| AI role injection rejection & route scope enforcement | `tests/security-audit-fixes.test.ts` (`/api/ai/stream`, `/api/comms/receptionist`, `/api/voice/stt` enforce scopes, reject `role: "system"`, and return 415 on `text/html` upload) | Verified |
| JWT audience separation & audit log sanitization | `tests/security-audit-fixes.test.ts` (`verifySession` rejects WebAuthn challenge JWTs; `auditLogFile` strips newlines) | Verified |
| Dependency CVE resolution | `bun audit` (`next@15.5.29`, 548 packages scanned, 0 vulnerabilities) | Verified |
| ChunkLoadError recovery & compact standalone deploy | `app/(os)/os/page.tsx` (`loadChunkWithRetry` + `ChunkBoundary`), `next.config.ts`, `scripts/finalize-standalone.mjs` | Verified |
