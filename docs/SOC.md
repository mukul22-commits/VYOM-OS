# VYOM SOC

Security operations center workflows (`core/soc/`).

## Model

| Concept | Detail |
| --- | --- |
| Log record | Structured `{ id, source, ts, level, message, fields }` |
| Detection rule | Predicate over log records + severity; enabled/disabled per rule |
| Alert | Severity (low…critical), state machine (open → investigating → contained → closed), risk score, notes |
| Correlation | Runs all enabled rules over the ingested corpus, raising alerts |
| Hunting | Regex search over the corpus, audited |
| Timeline | Log/alert/note timeline around an alert |

## Safety

- **Passive analysis only.** Logs are ingested fixtures/records; correlation
  and hunting operate on the local corpus. Nothing here touches a network.
- Rule registration is idempotent-by-identity (`registerDetectionRule` throws
  on duplicate ids), so rules are never silently replaced.
- Alert state changes (`soc.set-alert-state`) are confirmation-gated and
  audited; closing an alert records a timestamped note.

## Example (used in tests)

`failedLoginRule(threshold, window)` raises a medium-severity alert when a log
record reports ≥ `threshold` failed authentications from one source.

## Access

- Operators: `cyberOS.soc.*` (pipeline ops `soc.list-alerts`,
  `soc.set-alert-state`, `soc.hunt`, `soc.correlate`, `soc.timeline`).
- Agents: SOC Agent (suggest-only) and Detection Engineering Agent
  (`soc.read` / `soc.write` / `hunt.run` capabilities).
- UI: Cyber panel → SOC tab (hunt pattern, correlate, alert list/close).