# VYOM SOC Command Center

Unified security operations center combining the SOC (`core/soc/`), DFIR
(`core/dfir/`), and threat intelligence (`core/threat-intelligence/`) domains
with a shared visualization layer (`core/visualization/`). Panels live in
`modules/soc/`, `modules/dfir/`, and `modules/threat-intelligence/`.

## Model

| Concept | Detail |
| --- | --- |
| Data provenance | Every alert, incident, IOC, and evidence item carries a `DataProvenance` label: `LIVE`, `SIMULATED`, `LAB`, `HISTORICAL`, `UNKNOWN` (`core/security/provenance.ts`). No mock event is ever presented as live. |
| Alert | Severity, priority (urgent/high/normal/low), state machine, risk score, analyst assignment, notes, related IOCs |
| Alert workflow | `open → investigating → contained → closed` with re-open; invalid transitions throw and are audited as `alert:state-denied` |
| Alert queue | Triage order: priority → severity → recency (`soc.alertQueue()`) |
| Incident | Correlated alerts rolled into one investigation with worst-severity, own priority, assignee, timeline of events, analyst notes |
| Incident workflow | `open → investigating → contained → resolved → closed`; transitions enforced and audited |
| IOC | Indicator with type classification, source reliability, analyst confidence, threat score, tags, actor/campaign links, MITRE techniques |
| Source reliability | `reliabilityOfSource`: known feeds (VT/Abuse.ch ~0.85–0.9), generic feeds 0.7, manual 0.6, else 0.5; clamped to 0..1 |
| Confidence | `confidenceOf(ioc)` blends declared confidence (0.4) + source reliability (0.3) + score factor (0.3), +0.15 when phishing/malware tagged |
| MITRE ATT&CK | `MITRE_ATTACK_CATALOG` — 10 techniques (T1078, T1059, T1071, T1041, T1566, T1547, T1053, T1136, T1482, T1555); `mapToMitre` only accepts catalog ids |
| Campaigns / actors | Bidirectional linking (`linkIocToCampaign`, `linkActor`); campaign graph and actor back-links |
| DFIR case | Evidence registry (SHA-256 at registration), chain of custody, forensic timeline, findings, artifact relations |
| Evidence | Registered with hash; `verifyEvidence` detects tampering; relations (`linked`, `related`, `parent-child`, `derived`) require registered evidence on both ends |
| Findings | `[info..critical]` severity, investigator attribution, references only registered evidence |
| Reports | `generateIntelReport` (IOCs + MITRE + actors + campaigns), `dfir.generateReport` (evidence + findings + relations + timeline + custody) |
| Visualization | Pure builders: `buildAttackTimeline`, `buildEntityGraph`, `buildIocGraph`, `buildIncidentGraph`, `buildCampaignGraph`, `buildThreatHeatmap`, `buildCaseTimeline` — deterministic, provenance-labeled, rendered as SVG by `modules/visualization/graphs.tsx` |

## Panels

- **SOC** (`modules/soc/soc-panel.tsx`) — event ingestion with explicit
  provenance selection, correlation, alert queue with assign/prioritize/state
  actions, incident creation, investigation timeline, attack timeline graph.
- **DFIR** (`modules/dfir/dfir-panel.tsx`) — case workspace, evidence
  registration/verification, findings, artifact linking, case graph, forensic
  timeline, chain of custody.
- **Threat Intelligence** (`modules/threat-intelligence/ti-panel.tsx`) — IOC
  ingestion with reliability/confidence sliders, enrichment, MITRE mapping,
  campaigns/actors, IOC & campaign graphs, threat heatmap, intel report.

## Safety

- **No live telemetry.** There is no attached feed; anything ingested through
  the panels is labeled by the operator (default `HISTORICAL`). The `LIVE`
  badge appears only when data is explicitly declared live by a caller.
- Transition tables throw on invalid moves; every denial is audited.
- Evidence links require both artifacts to exist in the registry.
- `mapToMitre` silently drops unknown technique ids; nothing external is
  queried. All analysis is deterministic and local.
- All actions (ingest, correlate, assign, transitions, registration,
  verification, report generation) are written to the audit log.

## Access

- Shell: HUD buttons `SOC`, `DFIR`, `INTEL`; panels via `stores/shell.ts`
  (`"soc" | "dfir" | "threat-intel"`).
- Tests: `tests/soc-incidents.test.ts`, `tests/threat-intel.test.ts`,
  `tests/dfir-findings.test.ts`, `tests/visualization.test.ts`.

## Honesty notes

- IOC/actor/campaign entries in the heatmap/graphs default to `UNKNOWN`
  provenance unless the underlying records carry a label — the UI renders that
  explicitly rather than inventing one.
- DFIR cases and evidence are `HISTORICAL` by nature (they are registered
  artifacts, not live telemetry).