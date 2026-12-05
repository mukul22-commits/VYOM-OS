# VYOM App SDK

Phase 14 adds an application ecosystem (`core/apps/`, `modules/apps/`). Apps
are described by a manifest, installed through the registry, and run under
explicit permission grants. The existing VYOM modules (Personal, Memory,
Cyber, SOC, DFIR, Threat Intel, Vision, Developer) are migrated as **system
apps** with explicit grants issued at registration — nothing about their code
or the module launcher changes.

## Manifest

```json
{
  "id": "app.demo",
  "name": "Demo",
  "version": "0.1.0",
  "description": "…",
  "permissions": ["files", "camera"],
  "tools": ["search"],
  "capabilities": ["demo"],
  "securityPolicy": { "signed": false, "networkPolicy": "none" }
}
```

Permission catalog (`AppPermission`): `mic`, `camera`, `screen`, `files`,
`network`, `credentials`, `ai`, `cyber-tools`, `storage`, `notifications`.

## Security model

- **Third-party apps get NOTHING by default.** Installing from a manifest
  yields zero grants. `launchApp` refuses to launch until *every* declared
  permission is individually granted by the operator.
- `grantPermission` refuses permissions the manifest never declared.
- System apps receive explicit grants at registration (audited
  `app:register-system`), are visible and revocable in the apps panel, and
  **cannot be uninstalled**.
- Updates are staged: an update that *adds* permissions is refused
  (`update adds permissions not in the original manifest — operator review
  required`).
- Every action (install, grant, revoke, enable, disable, uninstall, config,
  health, update, launch) is written to the audit log with actor attribution.

## Lifecycle

```
installed → enabled ⇄ disabled → uninstalled (3rd-party only)
```

`reportHealth(appId, ok, detail)` records the last health check; config is
per-app key/value; `versionHistory` tracks every applied version.

## System app migration

`migrateSystemApps()` (in `core/apps/migrate.ts`) registers eight system
apps idempotently. Grants mirror what each module actually uses (e.g.
Cyber → `cyber-tools`, `storage`, `ai`; Vision → `camera`, `screen`, `mic`,
`storage`, `ai`). The module registry (`modules/registry.ts`) and all panels
are untouched — this layer is additive.

## Panel

`modules/apps/apps-panel.tsx` (HUD `PKG`): install third-party apps from a
pasted manifest, view system/third-party apps with their grants, grant/revoke
permissions one by one, enable/disable/launch (with the launch gate), edit
config, run health checks, and stage updates.

## Manifest signing (ECDSA P-256)

`core/apps/signing.ts` implements real signatures with WebCrypto:

- Manifests are serialized canonically (sorted keys, no whitespace) so
  signatures are order-independent; `undefined` fields are dropped.
- The operator's signing keypair is generated once (ECDSA P-256, SHA-256) and
  stored encrypted in the vault; `keyId` = SHA-256 of the public JWK.
- `installSignedApp(manifest, signature, publicKeyJwk, by)` verifies BEFORE
  registration — invalid signatures refuse installation entirely. Verified
  apps still get **zero grants** (signing ≠ permissions).
- **Signed-update rule**: a verified app can only be updated with a valid
  signature from the SAME key. Unsigned or impostor-key updates are refused.
- Verification fails closed: malformed/garbage signatures verify as false.

Signing is operator-issued — there is no hosted marketplace yet.

## Signed catalogs (marketplace-lite)

`core/apps/catalog.ts` adds the marketplace data model without any network
service. A publisher signs a catalog of app manifests with their ECDSA key:

- **Every entry** carries its own manifest signature, and the **whole catalog
  body** (name, entries, publisher key id) is signed as a unit.
- `verifyCatalog(catalog, publicKeyJwk)` fails closed: wrong format/version,
  a bad catalog signature, or ONE bad entry signature marks the entire
  catalog untrusted (no partial trust).
- `installFromCatalog(...)` installs only from a verified catalog, always
  with zero grants and verified signature state tied to the publisher's keyId.
- Catalogs travel as canonical signed JSON the operator pastes into the PKG
  panel — verify, browse trusted entries, install individually.

## Status

The app registry, permission gates, lifecycle, signing, and signed catalogs
are functional and tested. There is **no hosted marketplace**: installing
requires an operator-imported manifest or catalog, and apps cannot request
ambient access to mic, camera, files, network, credentials, AI, or cyber tools.

## Tests

`tests/apps.test.ts` covers migration (idempotent, system-app protection),
zero-grant install, per-permission granting, undeclared-permission refusal,
the launch gate before and after revocation, lifecycle, config, health,
update staging, and the permission addition refusal. `tests/app-signing.test.ts`
covers canonicalization, sign/verify round-trips, tamper detection (changed
manifest, wrong key, garbage hex), signed installation, signature attachment,
and the same-key signed-update rule. `tests/app-catalog.test.ts` covers
catalog publish/verify round-trips, tampered entries and bodies, impostor
publisher keys, duplicate-id refusal at publish, verified zero-grant installs,
and refusal to install from untrusted catalogs.