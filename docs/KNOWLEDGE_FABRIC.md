# VYOM Knowledge Fabric

Provenance-aware knowledge layer powering the Memory fabric
(`core/knowledge/`).

## Model

| Concept | Detail |
| --- | --- |
| Source | A named origin (conversation, document, note, project, research, user) with a stable `ref` |
| Provenance | Ledger mapping source refs to the entries derived from them |
| Registry | Enumerates all registered sources so memory can be traced and audited |

## Why a separate layer

Retrieval results are only as trustworthy as their origin. The Knowledge
Fabric guarantees that:

- every memory entry can be traced to a registered source;
- provenance survives encryption (it lives in plaintext metadata);
- `contextPack` output includes the source reference and confidence for every
  block, so the AI layer can weigh and cite.

## Files

| File | Purpose |
| --- | --- |
| `core/knowledge/index.ts` | Source registry + provenance ledger (`registerKnowledgeSource`, `recordProvenance`, `provenanceOf`) |

## Tests

Covered in `tests/memory.test.ts` (registry, provenance recording, and
provenance lookup on ingested entries).