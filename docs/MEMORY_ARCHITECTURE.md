# VYOM Memory Architecture

Long-term memory and retrieval (`core/memory/**`, `core/retrieval/**`,
`modules/memory/`). Memory is a *permission-controlled* knowledge layer —
nothing becomes permanent silently.

## Principles

- **Conversation memory is pending by default.** Entries derived from
  conversations are stored with `approved: false` and only become retrievable
  after explicit user approval in the Memory panel.
- **Encryption at rest.** Content and summary are encrypted together
  (AES-256-GCM) when the vault is unlocked; metadata/tags stay plaintext for
  indexing. IV/ciphertext are hex-encoded for JSON-safe persistence. When
  encrypted, the stored record contains no plaintext content at all.
- **Retrieval is gated.** `retrieve(query, { permitted })` returns nothing
  unless memory is enabled, the caller is permitted, and the entry is
  approved. `contextPack` produces provenance-annotated context blocks.
- **Provenance on every entry.** `core/knowledge/` keeps a source registry
  and provenance ledger; every retrieval result carries its source reference,
  confidence, and matched terms.

## Storage

| Store | Contents |
| --- | --- |
| `vyom-memory` (IdbStore) | Entry records (key `mem:<id>`) + `settings` |

Settings control the master switch, retention (`retentionDays`, `maxEntries`),
and auto-approval of document/note/project sources (never conversations).
`applyRetention` prunes per policy and audits the prune.

## Ingestion pipeline (`core/memory/pipeline.ts`)

- `ingest` — documents/notes/projects/facts honor `autoApproveSources`;
  conversations always remain pending.
- `ingestDocument` — chunks long documents (source refs `#c1`, `#c2`, …) so
  retrieval can cite the exact section.

## Retrieval (`core/retrieval/`)

- `ranking.ts` — tokenization, TF-IDF with idf smoothing, kind/recency/
  importance boosts, `filterByMetadata`, `scoreToConfidence`.
- `index.ts` — `retrieve` (permission gate → approved-only → min confidence)
  and `contextPack`.

## Tests

`tests/memory.test.ts` covers approval flow, chunking, encryption-at-rest,
retention, retrieval gating (permitted/approved-only), and context packing.