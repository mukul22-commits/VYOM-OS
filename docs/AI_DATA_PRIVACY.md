# AI Data Privacy — Local-First Policy

**Status:** Enforced (Phase 19, remediation of audit finding F-2)

## Principle

VYOM is a local-first operating system. User content (documents, notes,
files) **never leaves the local environment unless the operator has
explicitly granted cloud-processing consent for a declared purpose.**
The gate fails closed: with no consent configured, every guarded code path
is refused *before* any provider or network access happens.

## The gate

`core/ai/privacy.ts` implements a process-wide policy object:

| Function | Behavior |
| --- | --- |
| `assertCloudProcessingAllowed(purpose)` | Throws `CloudProcessingDeniedError` unless consent was granted for this exact purpose. Audits every decision. |
| `grantCloudConsent(grantedBy, purpose)` | Explicitly allows cloud processing for one purpose. Audited (`cloud-consent:granted`). |
| `revokeCloudConsent(by)` | Returns the system to local-only. Audited (`cloud-consent:revoked`). |
| `getCloudProcessingPolicy()` | Read-only view of current policy (for UI display). |

Consent is **purpose-scoped**: granting `"some.purpose"` does not authorize
`"other.purpose"`. Consent lives in memory only — a server restart returns
to the safe default (deny-all).

## Guarded paths

- `core/personal/document.ts` — document summarize/extract/keywords.
  Purpose: `personal.document-operations`. Without consent the deterministic
  local extractive fallback runs; results are labeled
  `dataEgress: "none"`. With consent the provider runs and results are
  labeled `dataEgress: "cloud-provider"`.

Explicitly user-initiated chat (`/api/ai/stream`) is NOT gated by this
policy: the user deliberately types a prompt to be answered by the
configured provider. Ambient API keys still never cause *implicit* uploads
of stored user content.

## Audit trail

Every gate decision lands in the security audit log:

- `privacy / cloud-processing:denied-by-policy` — content stayed local (fail-closed).
- `privacy / cloud-processing:data-egress` (severity warn) — user data was sent to a cloud provider under explicit consent.
- `privacy / cloud-consent:granted|revoked` — policy changes.

## Regression tests

`tests/ai-privacy.test.ts` proves:

1. Default deny + purpose scoping.
2. **Ambient-key regression:** with `GEMINI_API_KEY` present in the
   environment and no consent, document operations never touch a provider
   (a provider factory that fails the test if invoked is injected).
3. With explicit consent the provider IS used and egress is labeled/audited.
4. Revocation restores local-only behavior.
