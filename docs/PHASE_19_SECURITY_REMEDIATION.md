# Phase 19 Security Remediation

Scope: the 10 prioritized blockers from `VYOM_OS_1_0_AUDIT.md` (F-1..F-13
subset) plus master-upgrade hardening. Verdicts are duplicated in §4.1 of that
audit document; this file records root cause → change → proof per item.

| ID | Root cause | Files changed | Remediation | Tests | Result |
| --- | --- | --- | --- | --- | --- |
| F-1 sharp/postcss CVEs | Transitive deps under next@15 vulnerable | `package.json` (overrides), lockfile | `overrides: { sharp ^0.35.3, postcss ^8.5.26 }` — no breaking Next 16 upgrade needed | full suite + `npm run build` after install | **0 vulnerabilities**; build green |
| F-2 ambient AI egress | Document ops called live provider when env key present; no consent concept | `core/ai/privacy.ts` (new), `core/personal/document.ts`, `core/personal/types.ts`, `docs/AI_DATA_PRIVACY.md` | Purpose-scoped consent gate failing closed; local fallback on denial; `dataEgress` labeling; providerFactory test seam | `tests/ai-privacy.test.ts` (5) incl. ambient-key regression | FIXED |
| F-3 in-memory org state | Module Maps lost on restart | `core/enterprise/persistence.ts` (new) + importers/persist hooks in tenant/identity/dashboard | Journal-write→rename atomic snapshots; newest-valid-wins recovery; future-version fail-closed; debounced auto-persist | `tests/persistence.test.ts` (restart simulation via vi.resetModules) | PARTIALLY FIXED (enterprise domain only) |
| F-4 default relay token | `"dev-relay-token"` fallback | `tools/vyom-relay.mjs` | Prod refuses to start without token; dev-no-token warns + rejects all | relay-hardening P6 tests | FIXED |
| F-5 query-string tokens / unbounded maps | Convenience auth path | `tools/vyom-relay.mjs`, transport tests | Header-only auth; explicit 401 for `?token=`; periodic window pruning; health flag without token echo | relay-hardening tests | FIXED |
| F-6 unbounded buffers | `logs.push` / `history.push` uncapped | `core/soc/index.ts`, `core/autonomy/tools.ts` | 10k log cap w/ critical preservation + batch cap 5000; pagination + archive export; 500-entry history cap + audited clear | `tests/resource-bounds.test.ts` (9) | FIXED |
| F-7 fake MFA | Length check only | `core/identity/totp.ts` (new), `identity.ts`, `session.ts`, panel | RFC 6238 TOTP ±1 step replay-protected; 8 single-use hashed recovery codes; enroll/confirm/disable flows; login integration | `tests/totp-mfa.test.ts` (12) + enterprise tests migrated to real flow | FIXED |
| F-8 salted SHA-256 passwords | No work factor | `core/identity/password.ts` (new), `identity.ts`, `docs/PASSWORD_SECURITY.md` | PBKDF2-HMAC-SHA256 310k iters, floor/clamp, constant-time compare, transparent rehash + audit, audited changePassword | `tests/password-security.test.ts` (9) | FIXED |
| F-9 per-process rate limits | In-memory limiter only | `app/api/_lib/rate-limit.ts` (new); all routes migrated | Pluggable provider contract; fail-closed wrapper audits outages; unknown provider refuses at boot; Redis/Postgres reserved | net-security + route behavior | PARTIALLY FIXED (memory adapter ships; adapters pending) |
| F-10..F-13 | — | — | Unchanged; documented as ACCEPTED RISK with rationale in audit doc §4.1 | — | ACCEPTED RISK |

## Master-upgrade hardening delivered alongside

- **§25** central audit log hash chain + `verifyAuditLogIntegrity()` PASS/FAIL (`core/security/audit-log.ts`; `tests/audit-chain.test.ts`).
- **§28-29** lockdown state machine, deterministic escalation, human-only exit (`core/security/lockdown.ts`).
- **§2** security kernel facade binding audit/lockdown/rate-limit/cloud-consent (`core/security/kernel.ts`).
- **§30-31** scored self-test with honest UNKNOWN handling (`core/security/posture.ts`; `tests/security-posture.test.ts`).
- **§9/P10** spoof-resistant client-IP resolution, opt-in trust model (`app/api/_lib/client-ip.ts`; `tests/net-security.test.ts`).

Final state: 440/440 tests, typecheck clean, lint clean, production build green,
`npm audit` 0 vulnerabilities.
