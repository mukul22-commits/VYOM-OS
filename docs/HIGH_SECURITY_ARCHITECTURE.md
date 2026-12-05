# VYOM High-Security & Enterprise Architecture

Phase 17 adds multi-tenant organization management with hard isolation,
RBAC, session security, deployment profiles, a tamper-evident audit chain,
and compliance export.

## Trust model

- **Tenants are hard boundaries.** Every enterprise operation carries an
  actor context `{ tenantId, userId, user }`. `enforceSameTenant()` refuses
  any cross-tenant access and audits the attempt
  (`core/tenancy/tenant.ts`).
- **All authorization flows through one decision point**:
  `checkPermission()` in `core/identity/policies.ts`. Super-admins pass;
  everyone else must hold a role containing the required permission. Roles
  from a foreign tenant never count.
- **Denials are audited**, never silent.

## Deployment profiles

| Capability            | personal | enterprise | high-security |
| --------------------- | -------- | ---------- | ------------- |
| MFA required          | no       | yes        | yes           |
| Hardware identity     | optional | optional   | **required**  |
| Cloud providers       | allowed  | allowed    | **forbidden** |
| Third-party apps      | allowed  | allowed    | **forbidden** |
| Signed updates only   | no       | yes        | yes           |
| Telemetry             | local    | aggregate  | **off**       |

Profile gates are enforced by `assertProfileAllows()` — capability code
calls it before performing gated actions; there is no bypass path.

## Session security (`core/identity/session.ts`)

1. Login order: account active → password → hardware identity (when
   enrolled) → MFA (when enrolled). Each step can deny independently and is
   audited.
2. Sessions have an 8-hour TTL, are device-bindable, and die instantly on
   user suspension or revocation.
3. **Privilege elevation**: destructive/privileged operations require
   `requireElevated(token)` — a re-authentication within the last 15
   minutes (`elevateSession`). Elevation failures are audited.

## Hardware-backed identity

`registerHardwareIdentity()` stores the *result* of a platform WebAuthn
ceremony: credential id, algorithm (ES256/RS256), attestation level, and
last-use time. VYOM does not fabricate authenticator data in the browser —
the ceremony itself is performed by the platform authenticator (Touch ID,
Windows Hello, YubiKey) via the standard `navigator.credentials` API, and
the verified attestation object is what gets recorded. In high-security
profiles login fails closed without presenting the registered credential.

## Tamper-evident audit chain

Per-tenant hash-linked log (`core/enterprise/dashboard.ts`):
`hash = SHA256(seqNo | ts | event | detail | ok | prevHash)` with
`GENESIS` as the first prev-hash. `verifyAuditChain()` recomputes the whole
chain; any modification of a historical entry breaks verification at that
sequence number. The dashboard surfaces chain integrity at a glance.

## Compliance export

`buildComplianceBundle()` produces a signed-format JSON bundle
(`vyom-compliance-export` v1) containing tenant metadata, the active
profile policy, users (no password material), devices, org config, and
audit-chain length + integrity verdict. Requires the `export.data`
permission and an elevated session in the UI flow.

## Data protection

- Passwords: per-user random salt + SHA-256 (production deployments swap
  this for Argon2id via the provider interface — the salted-hash contract
  and storage shape are already isolated in `core/identity/identity.ts`).
- Tenant-scoped storage keys (`tenantScopedKey`) prevent cross-tenant key
  collisions in any shared store.
- Remote wipe marks the device `wiped` in the fleet registry; the client
  agent performs and verifies local destruction, then reports completion
  into the audit chain.
