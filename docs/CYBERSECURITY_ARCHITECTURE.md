# VYOM Cybersecurity Architecture

Security operations core (`core/cyber/**`, `core/security-testing/`,
`core/soc/`, `core/dfir/`, `core/threat-intelligence/`, `core/cyber-lab/`,
`core/cyber-agents/`, `modules/cyber/`).

## Safety model

**The six-stage pipeline is the only way any cyber operation runs**:

```
1. resolve operation      unknown op → denied
2. authorization          explicit operator-issued grant, unexpired, unrevoked
3. scope validation       target must be inside the grant's scope
4. permission engine      capability must be present in the grant
5. confirmation gate      high-impact ops require explicit user confirmation
6. execution → logging → verification (independent verified flag / re-check)
```

Every denial is audited with the stage it stopped at (`denied:<stage>`).
There is **no free-form execution anywhere**: an op either matches a
registered, typed handler or it is denied.

## Key components

| Component | Purpose |
| --- | --- |
| `core/cyber/scope.ts` | Scope definitions (owned/lab/ctf/authorized) and target validation |
| `core/cyber/authorization.ts` | Grants: operator-bound, capability-carrying, time-limited, revocable |
| `core/cyber/permissions.ts` | Capability registry (`soc.read`, `hunt.run`, `dfir.write`, `ti.enrich`, `vm.assess`, `web.assess`, `network.assess`, `cloud.assess`, `lab.run`, `report.write`, …) |
| `core/cyber/operations.ts` | Operation registry — typed handlers, capability + confirmation metadata |
| `core/cyber/pipeline.ts` | The safety pipeline (`runCyberOp`) |
| `core/security-testing/assessments.ts` | Deterministic, input-driven assessments (HTTP headers, TLS, cloud, baseline drift, port-scan fixtures, remediation verification). **They never attack anything.** |
| `core/soc/` | Alerts, log ingestion, detection rules, correlation, hunting, timelines |
| `core/dfir/` | Cases, evidence with mandatory SHA-256 verification, chain of custody, reports |
| `core/threat-intelligence/` | IOC store, feed parsing, enrichment, threat scoring, actors/campaigns, reports |
| `core/cyber-lab/` | Declared labs (targets + rules of engagement + CTF flag format), sessions, confinement |
| `core/cyber-agents/` | Nine least-privilege cyber agents (see below) |

## Authorization lifecycle

1. Operator defines a scope (explicit targets + rules of engagement).
2. Operator issues a grant: `{ operator, scopeId, capabilities, ttlMs }`.
3. Operations run through the pipeline against that grant.
4. Revocation (`revokeGrant`) or expiry immediately stops further operations.

## Cyber agents

`cyberAgents.ensureRegistered()` registers nine agents (SOC, Threat Intel,
DFIR, Vulnerability Management, Detection Engineering, Malware Analysis
Assistant, Cloud Security, Security Assessment, Cyber Report). Every agent
declares identity, role, capabilities, permissions, allowed tools, **target
scope**, resource limits, audit identity, and approval policy
(suggest-only/manual; none autonomous).

An agent is inert until the operator calls `cyberAgents.authorizeAgent(id,
scopeId, { labIds })`, which declares the scope in the agent's target scope
and binds a time-limited grant carrying exactly the agent's declared
capabilities. Before dispatching any operation, the agent's tools re-verify
the target against the agent's declared scope (`cyber.verify-scope` +
internal belt-and-suspenders check), and confirmation-gated operations
(evidence registration, lab sessions, CTF flags) only run when the step was
explicitly approved by the operator in the AgentOS approval workflow.

## UI

`modules/cyber/cyber-panel.tsx` — pipeline status, scopes, grants (revoke),
agent authorization, SOC/DFIR/Intel/Lab consoles. High-impact actions are
two-click confirmed. Shell panel: `cyber`.

## Tests

- `tests/cyber.test.ts` — pipeline denials (no grant, unknown op, out-of-scope
  target, missing capability, missing confirmation), verification stage,
  denial auditing, SOC correlation/hunt, DFIR hash tamper detection, TI
  enrichment/scoring, lab confinement + flags, remediation verification.
- `tests/cyber-agents.test.ts` — registration metadata, no-grant denial,
  authorization + op run, out-of-scope denial, capability denial, revocation,
  approval workflow, audit identity, safe confined lab workflow.