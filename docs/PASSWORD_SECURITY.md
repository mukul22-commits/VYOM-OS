# VYOM Password Security

Status: IMPLEMENTED — `core/identity/password.ts`, wired into `core/identity/identity.ts`.

## Hashing scheme

- **PBKDF2-HMAC-SHA256** via WebCrypto, 310,000 iterations by default (`PBKDF2_ITERATIONS_DEFAULT`), 16-byte random salt, 32-byte derived key.
- Stored format: `pbkdf2$<iterations>$<saltHex>$<hashHex>` (self-describing; iteration upgrades are transparent on verify).
- Floor of 10,000 iterations regardless of env config. `VYOM_PBKDF2_ITERATIONS` may raise the work factor (clamped to [10,000, 2,000,000]).
- Verification uses **constant-time hex comparison** (`constantTimeEqualHex`).

## Behaviors

- `hashPassword(pw)` / `verifyPassword(pw, record)`: verify returns `{ ok, needsRehash }`; legacy bare-hex records still verify and are flagged for upgrade.
- `createUser` hashes with PBKDF2. `verifyPassword` (identity) transparently re-hashes legacy records to the current format and audits `user:password-rehashed`.
- `changePassword(userId, currentPassword, newPassword, actor)` requires the correct current password, refuses empty new passwords, and audits success/failure.

## Test coverage

`tests/password-security.test.ts` — hash format, salt uniqueness, wrong-password rejection, needsRehash for legacy records, iteration clamp/floor, constant-time compare sanity, changePassword happy/negative paths.

## Honest limits

- PBKDF2 was chosen for WebCrypto portability (browser + Node). Argon2id would be stronger against GPU cracking but needs WASM; the interface is isolated for a future swap.
- No breached-password list or complexity policy is enforced at this layer.
