# VYOM-OS WebAuthn & Passkey Compatibility Report

**Architecture Files Audited:**  
- Server: `app/api/auth/register/route.ts`, `app/api/auth/login/route.ts`, `app/api/auth/vault-bootstrap/route.ts`, `app/api/_lib/credentials.ts`, `app/api/_lib/challenge-cookie.ts`, `app/api/_lib/session.ts`, `app/api/_lib/rp.ts`  
- Client: `app/(os)/os/page.tsx`, `components/settings/settings-panel.tsx`, `components/boot/boot.tsx`, `core/platform/capabilities.ts`

## 1. Compatibility & Guard Behavior

| Scenario | Implementation Behavior | Evidence | Status |
|---|---|---|---|
| **Secure Context & Browser Capability Detection** | `detectBrowserCapabilities()` checks `window.isSecureContext` and `typeof window.PublicKeyCredential !== "undefined"`, surfacing explicit actionable guidance (`Passkeys require HTTPS or localhost` or `unlock using your recovery secret`). | `tests/platform-capabilities.test.ts` + code audit | `PASS` |
| **Enrollment Before Sign-In (`no_passkey_registered`)** | `POST /api/auth/login?step=start` checks server credentials; when empty, client guides operator: `"No passkey enrolled yet — unlock with recovery secret first, then add one in SET."` | `app/(os)/os/page.tsx` + `VaultModal` | `PASS` |
| **Iframe / Origin Policy Refusal (`SecurityError` / `NotAllowedError`)** | `Permissions-Policy` allows `publickey-credentials-get=(self), publickey-credentials-create=(self)`. Client catches `NotAllowedError` and `SecurityError` in both `handlePasskey()` and `registerPasskey()` without crashing UI. | Code audit (`next.config.ts`, `os/page.tsx`, `settings-panel.tsx`) | `PASS` |
| **Challenge Binding, Counter Update & CSRF** | Registration binds single-use signed JWT `vyom_challenge` cookie (5-min TTL) + chosen username + RP ID/origin; login increments `counter`; both enforce `verifySameOrigin` & 10 attempts/min rate limit. | Static audit + `SECURITY_ARCHITECTURE.md` | `PASS` |
| **Forgotten Recovery Secret Reset Flow** | `VaultModal` provides `FORGOT SECRET? RESET LOCAL VAULT` -> two-step `CONFIRM RESET` -> `wipeVault()` resets `vyom-vault` IDB store cleanly to `CREATE VAULT` mode. | Playwright E2E (`e2e/vyom-qa.spec.ts`) | `PASS` |
| **Hardware Biometrics (Windows Hello, Touch ID, Face ID, Android Biometrics, YubiKey)** | Uses `@simplewebauthn/browser` `startRegistration`/`startAuthentication` JSON options flow compatible with platform & cross-platform authenticators. | Dependency & protocol audit | `BLOCKED` (no physical biometric authenticator/TPM in headless Linux container) |
| **Cookie Partitioning in Cross-Origin HTTPS Frames** | `cookieOptions()` in `app/api/_lib/session.ts` dynamically applies `__Host-` prefix + `SameSite=None; Secure; Partitioned` over HTTPS and `SameSite=lax` on HTTP loopback (`localhost`/`127.0.0.1`). | Code audit (`app/api/_lib/session.ts`, `app/api/_lib/origin.ts`) | `PASS` (unit/audit) / `BLOCKED` (live cross-origin Chrome + Safari iframe storage partitioning test) |

## 2. Production Gap Noted for Multi-Instance Deployment
- Currently, registered WebAuthn public keys persist to local disk `.data/credentials.json` (`app/api/_lib/credentials.ts`) without advisory file locks or shared database replication. Migrating credentials into hosted PostgreSQL (Cloud SQL + Drizzle ORM, covered in Master Task 3) is required before scaling across multiple Cloud Run/container instances.
