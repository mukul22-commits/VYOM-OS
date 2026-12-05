# VYOM Master Security Architecture

Status of this document: the design blueprint (§1-2) plus an honest capability
map of what is IMPLEMENTED vs PARTIAL vs NOT IMPLEMENTED as of Phase 19 +
master-upgrade work. Companion honesty reports: `VYOM_OS_1_0_AUDIT.md`,
`AI_DATA_PRIVACY.md`, `PASSWORD_SECURITY.md`, `PHASE_19_SECURITY_REMEDIATION.md`.

## 1. Design principles (non-negotiable)

Zero trust; least privilege; defense-in-depth; secure-by-default; fail-closed;
explicit authorization for every privileged action; compartmentalization
(tenants, labs, scopes); evidence preservation; tamper-evident auditing;
human override for destructive/irreversible actions; safe autonomous response
(simulate-first, arm explicitly). Attribution is always confidence-based and
evidence-cited — never "IP = attacker". Simulated data is labeled as such
(`DataProvenance`) and never mixed silently with LIVE telemetry. VYOM contains
no offensive tooling: assessments evaluate operator-supplied data only.

## 2. Capability dependency graph (as implemented)

```
                    ┌────────────────────────────┐
                    │  SECURITY KERNEL (§2)       │  core/security/kernel.ts
                    │  audit · lockdown · rate ·  │  ← facade over primitives
                    │  cloud-consent chokepoints  │
                    └───────┬───────────┬────────┘
                            │           │
        ┌───────────────────┘           └──────────────────┐
        ▼                                                  ▼
┌─────────────────────┐                        ┌─────────────────────────┐
│ IDENTITY & ACCESS    │                        │ AUDIT & INTEGRITY        │
│ PBKDF2 passwords     │                        │ hash-chained audit log   │
│ RFC6238 TOTP +       │                        │ verify PASS/FAIL (§25)   │
│   recovery codes     │                        │ boot manifest gate       │
│ WebAuthn sessions    │                        │ vault AES-GCM at rest    │
│ tenant isolation     │                        └─────────────────────────┘
│ persistence (§F-3)   │
└─────────┬───────────┘
          ▼
┌─────────────────────┐     ┌────────────────────────────────────────┐
│ CYBER PIPELINE       │────▶│ SOC / DFIR / THREAT-INTEL / LAB         │
│ grants→scope→caps→   │     │ bounded log corpus, incidents state     │
│ confirm→execute→log  │     │ machine, SHA-256 evidence custody,      │
│ (no offensive ops)   │     │ IOC scoring + ATT&CK catalog            │
└─────────┬───────────┘     └────────────────────────────────────────┘
          ▼
┌─────────────────────┐     ┌────────────────────────────────────────┐
│ LOCKDOWN (§28-29)    │◀────│ detection events (auth denials, chain   │
│ normal→elevated→     │     │ breaks, provider failures) feed         │
│ locked; human-only   │     │ recordSecurityEvent()                   │
│ exit                 │     └────────────────────────────────────────┘
└─────────┬───────────┘
          ▼
┌─────────────────────┐
│ POSTURE SELF-TEST    │  runSecuritySelfTest() → weighted score,
│ (§30-31)             │  component verdicts, honest UNKNOWN handling
└─────────────────────┘
```

Network edge hardening (§9/§23): header-only relay auth, fail-closed rate-limit
providers, opt-in trusted-proxy client-IP resolution (`app/api/_lib/client-ip.ts`,
`app/api/_lib/rate-limit.ts`).

## 3. Honest capability status

| Capability | Status | Evidence / notes |
| --- | --- | --- |
| Cloud-consent gate (AI privacy) | **IMPLEMENTED** | `core/ai/privacy.ts`; purpose-scoped, fail-closed; `tests/ai-privacy.test.ts` |
| Password hashing (PBKDF2-310k) | **IMPLEMENTED** | `core/identity/password.ts`; legacy rehash path |
| Real TOTP MFA + recovery codes | **IMPLEMENTED** | `core/identity/totp.ts`; login integration; replay protection |
| Tamper-evident central audit log | **IMPLEMENTED** | `core/security/audit-log.ts` §25 chain; `verifyAuditLogIntegrity()` PASS/FAIL with broken-seq reporting |
| Lockdown / defensive degradation | **IMPLEMENTED** | `core/security/lockdown.ts`; deterministic escalation; human-only exit via token |
| Security kernel facade | **IMPLEMENTED** | `core/security/kernel.ts` (aggregation chokepoint; not yet the only entry point used by all modules) |
| Security self-test + posture score | **IMPLEMENTED** | `core/security/posture.ts`; weighted components; UNKNOWN ≠ healthy |
| Enterprise state persistence | **PARTIAL** | `core/enterprise/persistence.ts` (journal + fail-closed) covers enterprise AND SOC alerts (`core/soc/persistence.ts` — snapshot/restore, schema-versioned, auto-persist on mutation, `tests/soc-upgrades.test.ts`). DFIR/TI/cyber state still in-memory. |
| Pluggable rate limiting | **PARTIAL** | Interface + fail-closed shipped; only memory adapter implemented |
| Trusted-proxy client IP | **IMPLEMENTED** | Opt-in, index-based XFF model, fail-closed on garbage |
| Detection/correlation engine | **IMPLEMENTED** | Rule correlation over bounded corpus + regex hunt (`core/soc`) + multi-signal IOC clustering: ≥2 distinct sources sharing an IOC inside a window escalate to one deduplicated incident (`core/soc/signals.ts`). No ML, no streaming — deterministic time-window co-occurrence, labeled as such. |
| Risk scoring | **IMPLEMENTED** | Multi-factor dynamic model: severity base × provenance weight × age decay (24h half-life) × peer boost (cap +30%), recomputed on every correlate run (`recomputeRisk`/`recomputeAllRisks` in `core/soc/index.ts`). Creation keeps the static score for instant triage. |
| Attacker investigation engine | **IMPLEMENTED** | `core/security/investigation.ts` — evidence cases, ref-based correlation into cited hypotheses, ranked actor leads; `tests/investigation.test.ts` |
| Confidence-based attribution | **IMPLEMENTED** | Same module: CONFIRMED requires live provenance + ≥3 refs across ≥2 evidence kinds; single IP/IOC hit caps at WEAK; simulated data can never confirm |
| Incident response state machine | **IMPLEMENTED** | Enforced transitions + timelines; `containIncident()` executes a real containment plan before `contained`; manual transitions carry an honesty marker (`core/soc/incidents.ts`, `core/security/containment.ts`). |
| Attack graph | **IMPLEMENTED** | `core/security/attack-graph.ts` — operator-declared host/technique model, per-entry BFS shortest paths, chokepoint intersection; renders via `attackGraph3d()`; `tests/attack-graph-containment.test.ts`. |
| Self-integrity monitor | **IMPLEMENTED** | Boot manifest verification (`core/security/integrity.ts`) + §25 runtime chain checks + continuous periodic re-verification feeding §28 escalation (`startIntegrityWatch`); `tests/integrity-watch.test.ts`. |
| Automated containment (in-runtime) | **IMPLEMENTED** | `core/security/containment.ts` — session revocation, cloud-egress cut, §28-29 lockdown; audited + ledgered. Host/network-level quarantine remains out of scope by design. |
| Command center UI for security posture | **NOT IMPLEMENTED** | Posture API exists; HUD shows audit stream + integrity chip; no dedicated posture dashboard surface. |
| Threat-intel live feeds | **NOT IMPLEMENTED (by design)** | Manual/local ingestion only, honestly labeled provenance. |

## 4. What VYOM does NOT claim

- Not "unhackable", not a replacement for OS-level EDR, network IDS, or SIEM.
- Offensive operations: none, anywhere. Assessments are read-only evaluations
  of operator-supplied data; the lab confines exercises to declared targets.
- Attribution outputs are investigative leads with confidence labels — they do
  not identify real-world actors on their own.
- In-memory subsystems are single-instance; horizontal scaling requires the
  reserved rate-limit adapters and persistence ports to be implemented.
