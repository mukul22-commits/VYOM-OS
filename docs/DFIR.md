# VYOM DFIR

Digital forensics and incident response (`core/dfir/`).

## Model

| Concept | Detail |
| --- | --- |
| Case | Title, status (open/active/closed), investigator, summary |
| Evidence | Registered with a mandatory SHA-256 digest; re-verifiable at any time |
| Chain of custody | Immutable append-only record of every actor action on a case |
| Timeline | Time-ordered notes; artifacts with timestamps |
| Report | Generated forensic report: summary, evidence digests, timeline, custody chain |

## Evidence integrity

- `registerEvidence` computes the SHA-256 of the artifact via Web Crypto at
  registration time and returns `{ hashMatches: true }` only after the hash
  is computed and stored.
- `verifyEvidence` recomputes the digest — any modification of the artifact
  yields `matches: false` and is audited (`evidence:verify ok=false`).
- Registration is a **high-impact, confirmation-gated** operation: it can only
  run through the pipeline with explicit operator confirmation (or an
  operator-approved agent step).

## Access

- Operators: `cyberOS.dfir.*` (pipeline ops `dfir.create-case`,
  `dfir.register-evidence`, `dfir.verify-evidence`, `dfir.report`).
- Agents: DFIR Agent and Malware Analysis Assistant (`dfir.write`,
  `report.write` capabilities only).
- UI: Cyber panel → DFIR tab (new case, evidence list, report, close/reopen).

Tests: `tests/cyber.test.ts` covers tamper detection and report generation.