# Distributed Architecture

Phase 15 adds a distributed runtime (`core/devices/`, `core/sync/`,
`core/distributed/`, `modules/distributed/`) for running VYOM across several
of the operator's devices. It provides device identity, authentication,
scoped sync, conflict resolution, offline queues, and a shared knowledge
layer — **and deliberately nothing else**.

## What it is (and is not)

| Capability | Status |
| --- | --- |
| Device registration with fingerprint identity | Implemented |
| Authentication (secret → fingerprint → session token) | Implemented |
| Scoped sync (events / workspaces / settings / memory) | Implemented |
| Deterministic conflict resolution | Implemented |
| Offline queue + flush on reconnect | Implemented |
| Immediate revocation (sessions killed, auth refused) | Implemented |
| Shared knowledge facts (device-attributed) | Implemented |
| Real HTTP transport + relay server (`tools/vyom-relay.mjs`) | Implemented |
| Remote execution / remote commands | **NOT implemented — by design** |
| Internet mesh / P2P discovery | **NOT implemented** |

## Real sync endpoints

The HTTP transport is now a real client: `createHttpTransport(endpoint, token)`
posts vault-sealed envelopes to a running relay, and
`fetchEnvelopeFromRelay(endpoint, token, channel)` pulls them back down.
The relay (`tools/vyom-relay.mjs`, zero dependencies) is a dumb store-and-forward:

- It only relays **opaque** envelopes — it cannot decrypt anything (no vault
  key, no pairing secret), executes nothing, and proxies nothing.
- Every request requires the shared relay token (`VYOM_RELAY_TOKEN` env or
  `--token`); per-channel history is capped at 50.
- **Hardening**: optional disk persistence (`--store file.json`, survives
  restarts), per-IP sliding-window rate limiting (429s; `--rate N` per minute,
  health exempt), authenticated `GET /channels` listing, versioned health.
- Run it: `node tools/vyom-relay.mjs --port 8787 --token <secret> --store relay.json`.
- Connect from the MESH panel: enter endpoint + token, CONNECT (sends a probe).

## Mesh crypto (real cross-device exchange)

Each device's vault key is random and independent, so vault-sealed payloads
could never cross devices. `core/sync/mesh-crypto.ts` closes that gap: every
device derives the SAME AES-256-GCM sync key from the shared pairing secret
via PBKDF2 (120k iterations, documented salt). Devices exchange envelopes
sealed with this derived key — the secret itself is never transmitted, and
`meshKeyFingerprint()` lets two devices confirm they hold the same key without
revealing it. Wrong secrets, tampered payloads, and AAD mismatches all fail
closed.

Tests: `tests/sync-transport.test.ts` exercises the client against mocked and
REAL server instances; `tests/mesh-e2e.test.ts` runs a full two-device
lifecycle end-to-end; `tests/two-device-sync.test.ts` is the strongest proof —
two genuinely isolated module contexts (independent registries AND independent
vault keys) exchange a sealed envelope through a live relay, and the test
demonstrates B's vault cannot open A's vault-sealed blob while both can use
the pairing-derived mesh key.

## Security model

- **Identity**: a device's fingerprint is `SHA-256(name | kind | secret)`.
  The secret never leaves the operator; only the fingerprint is stored.
- **Auth**: `controlPlane.authenticate(deviceId, secret, scopes)` re-derives
  the fingerprint from the presented secret — a wrong secret cannot mint a
  session. Sessions carry only scopes the device was actually granted.
- **Trust**: devices are `trusted` or `revoked`. Revocation ends all active
  sessions immediately and refuses future auth, sync, and knowledge writes.
  Every step is audited.
- **Scoped sync**: ops outside a device's granted scopes are rejected, not
  silently dropped. Pulls are scoped the same way.
- **Transport honesty**: the default channel is an in-memory loopback
  explicitly labeled *LAB*. Payloads are sealed with the vault key
  (AES-256-GCM); when the vault is locked, sync **refuses** rather than fall
  back to plaintext. `httpTransport` is interface-only and always throws
  until a real endpoint is configured.
- **No remote execution**: there is no primitive anywhere in this runtime
  that runs code on another device. Devices exchange data they were granted;
  nothing more.

## Conflict resolution

When two ops target the same `scope:key` with different values:

1. Newer timestamp wins.
2. Exact timestamp tie → lexicographically higher op id wins.

The loser is preserved inside the recorded conflict entry; nothing is
silently discarded.

## Panel

`modules/distributed/distributed-panel.tsx` (HUD `MESH`): register devices
with scope selection, authenticate by secret, sync/pull over the loopback,
revoke devices, inspect offline queues/conflicts/mesh status, and verify the
encrypted transport round-trip.

## Tests

`tests/distributed.test.ts` (17 tests): fingerprint determinism, auth
success/failure/scope-clamping, scoped sync accept/reject, both conflict
rules, offline queue flush, revocation semantics, trusted-only facts,
vault-locked transport refusal + recovery, HTTP refusal, and an honest
capability matrix (no exec-like capability strings).