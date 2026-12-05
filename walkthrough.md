# VYOM-OS Audit & Verification Walkthrough

# Security Summary

- **Session Cryptography & Embedded Frame Cookies (`app/api/_lib/origin.ts`, `app/api/_lib/session.ts`, `app/api/_lib/challenge-cookie.ts`)**:
  - Replaced throw-on-missing-env session secret crashes with process-scoped `crypto.randomBytes(32)` CSPRNG fallback when `VYOM_SESSION_SECRET` is omitted, preventing unconfigured startup failures without hardcoding static keys.
  - Added HTTPS-aware cookie flags (`SameSite=None; Secure; Partitioned` under HTTPS, `SameSite=Lax` on local HTTP) paired with strict same-origin CSRF enforcement (`verifySameOrigin`) checking `Origin` and `Sec-Fetch-Site` on mutating endpoints.
- **Per-Route Rate Limit Isolation (`app/api/_lib/rate-limit.ts`)**:
  - Fixed shared singleton caching bug where the first route to invoke `getRateLimitProvider(windowMs, max)` overwrote rate-limit thresholds for every subsequent route; cached instances are now isolated per `${kind}:${windowMs}:${max}`.
- **WebAuthn Relying Party & Passkey Flow (`app/api/_lib/rp.ts`, `app/api/auth/login/route.ts`, `app/api/auth/register/route.ts`, `app/(os)/os/page.tsx`, `components/settings/settings-panel.tsx`)**:
  - Stripped port suffixes when deriving `rpID` and validated `Origin` against effective reverse-proxy host (`x-forwarded-host`).
  - Fixed broken `/api/auth/login/start` client route path -> `/api/auth/login?step=start`, added in-app Passkey registration UI in Settings, and enforced CSRF checks.
- **Scoped First-Run Vault Session Bootstrap (`app/api/auth/vault-bootstrap/route.ts`)**:
  - Allowed same-origin bootstrap on loopback hosts and first-run deployments when zero passkeys are registered, enforcing passkey login on non-loopback hosts once any passkey credential is enrolled.
- **Diagnostics & Regex Input Safety (`app/api/diag/route.ts`, `modules/cyber/cyber-panel.tsx`)**:
  - Guarded `/api/diag` with CSRF origin checks, per-bucket rate limiting, production session auth, 2KB length caps, and control-character/newline stripping against log injection.
  - Guarded threat-hunt `RegExp` compilation in `CyberPanel` with length bounds and syntax error handling.
- **Integrity Route Compatibility (`app/api/integrity/route.ts`)**:
  - Server computes canonical SHA-256 digest of `public/manifest.json` reliably even when optional HMAC key `VYOM_INTEGRITY_KEY` is unset, keeping client asset hash verification active without blocking boot.

## PoC Verification

| Finding / Feature | Verification Method | Status |
|---|---|---|
| Per-route rate-limiter isolation (`windowMs`, `max`) | `tests/security-and-voice-fixes.test.ts` (strict max=2 vs max=5 keys verified independent) | Verified |
| CSRF `Origin` / `Sec-Fetch-Site: cross-site` blocking | `tests/security-and-voice-fixes.test.ts` (`verifySameOrigin` rejects `cross-site`, `null`, and mismatched origins with HTTP 403) | Verified |
| WebAuthn `rpID` port stripping & origin validation | `tests/security-and-voice-fixes.test.ts` (`localhost:3000` -> `localhost`, untrusted `Origin` ignored) | Verified |
| CSPRNG fallback session JWT issuance/verification | `tests/security-and-voice-fixes.test.ts` (`VYOM_SESSION_SECRET=""` issues & verifies valid JWT) | Verified |
| Voice STT Server Gemini & Push-to-Talk Relay Failover | `tests/security-and-voice-fixes.test.ts` + `core/voice/server/gemini-stt.ts` + `core/voice/providers/relay-stt.ts` | Verified |
| Typecheck, Unit Suite, Production Build & ESLint | `npm run typecheck` (0 errors), `npm test` (49/49 files, 489/489 tests), `compile_applet`, `lint_applet` (0 warnings/errors), live HTTP checks | Verified |
