# ADR 0023: Epoch floor on clients, recovery-key wraps bound to `crk.pk`

Status: accepted · Date: 2026-12-23 · Deciders: the maintainers (approve crypto) · Source: the [security review of ADR 0021](../security/reviews/2026-12-22-departing-admin.md) (major finding 2 and minor finding 2), threat model T7 · Supersedes in part: [ADR 0021](0021-departing-admin.md) (its third and last residual risks) · Changes: [crypto spec](../security/crypto-spec.md) 0.3 §6.2, §6.4, §7, §13; [threat model](../security/threat-model.md) T7; [data inventory](../privacy/data-inventory.md) «On the device»; `api/v2/crypto.yaml` description of `PUT /club/keys` (pull request 2) · Reviews: the final review before v1 (stealth phase)

## Context

- A client seals with the epoch `GET /club/keys` reports as current, once it has opened that epoch's wrap from a current admin (spec §6.2). Older-epoch member wraps (spec §6.4) are routine and a current admin signs them, so a server that reports an older epoch as current makes clients seal with a key a removed member or a former admin holds. Clients keep nothing that would show them the lie (T7).
- A wrap to the club recovery key signs 16 zero bytes in place of `account_id`, so neither the server nor a client can tell which `crk.pk` it was sealed to. A client that read the roster before a new `recovery_key` entry can still store a new epoch's recovery-key wrap to the old `crk.pk`, and two admins replacing the key at once cannot see which sheet opens which epoch (ADR 0021, last residual risk).

## Decision

### 1. Clients never seal below their epoch floor

- **Floor.** Each client keeps, per club and per scope 1 to 3, the highest epoch of a wrap it opened under the **first** rule of spec §6.2 (a current admin's wrap, at the current epoch or above it). It raises the floor after opening the wraps of a club load and stores it before it uses any key; it never lowers it. Not from the epoch numbers of `GET /club/keys` (unsigned), not from wraps opened under the second rule (a former admin and the server could raise it to lock the device out).
- **Read-only scope.** A client seals a field of a scope only when the scope's current epoch is at least its floor (and its key opened under the first rule, as today). Below it, the client reloads `GET /club/keys` once (a rotation can land between the server's two queries); still below, the scope is **read-only** on that device until the first club load whose current epoch is at least the floor. Read-only: reading every epoch goes on, no value of that scope is sealed or sent, and a banner says, on every client and for every role: «Der Server bietet für deinen Verein einen älteren Schlüssel an, als dieses Gerät schon kannte. Du kannst lesen, aber nichts Verschlüsseltes speichern. Ein Admin kann das in der Web-App mit «Schlüssel erneuern» beheben.» No API problem: the client decides before any request. The reseal (spec §6.4) is a seal and follows the same check; wrapping (older-epoch member wraps, wraps to a new `crk.pk`) and opening are unchanged.
- **«Schlüssel erneuern» (web only).** Android and iOS have no admin functions and never call `PUT /club/keys`: an admin there sees the banner like everyone else. A club_admin in the web whose scope is read-only gets the button «Schlüssel erneuern». It creates next epochs one at a time (the server accepts only current + 1), at most floor − current of them, and stops at the first error (a second failure is a bug). A key the client creates itself is fresh, so its epoch number does not matter for confidentiality. This is also the way out after a database restore that lost epochs (the roster then shows the fork warning too).
- **Storage**, per club, not per account, never cleared at logout:
  - web: `localStorage` key `getu.epochFloor.<clubId>`, JSON `{"1":n,"2":n,"3":n}`; not in IndexedDB with the wrapped key material, because a key reset or another account on the browser would drop it with that store, and it is not secret;
  - Android: the app prefs that hold `rosterHead.<clubId>`, key `epochFloor.<clubId>.<scope>` (int);
  - iOS: `UserDefaults`, key `getu.epochFloor.<clubId>.<scope>` (int), beside `getu.rosterHead.<clubId>`.
- **Lost floor is fail-open.** Reinstall, cleared app or site data, a private window or a new device start at floor 0, which is today's behaviour: the client trusts the current epoch the server reports. The floor protects a device that once opened the newer epoch, not one the server lied to from the rotation on.

### 2. Recovery-key wraps sign the first 16 bytes of `crk.pk` (adopted)

- `sig` of a wrap with `account_id` null takes `crk.pk[0..16]` (the recipient's key, from the latest `recovery_key` entry of the verified roster) in place of the 16 zero bytes; the message format is otherwise unchanged.
- `PUT /club/keys` verifies a recovery-key wrap with the prefix of the roster's latest `crk.pk`, under the `club_roster` lock it already takes for ADR 0021 decision 3, and answers 409 `roster_stale` for the whole request otherwise.
- **After that 409** the client re-reads the roster. If it is running a replacement of the club recovery key (ADR 0021 decision 3, escrow off included) and its own `recovery_key` entry is no longer the latest, it stops with the void-sheet message of spec §7 and rebuilds nothing. Otherwise (a rotation or member wraps from a stale roster) it rebuilds the wraps for the roster it now has and sends them once more; a second 409 is a bug.
- A client opening a recovery-key wrap (recovery with the club sheet, web only) verifies with the prefix of `crypto_scalarmult_base(crk.sk)`, which ADR 0021 decision 4 already ties to the roster's `crk.pk`.
- Effect: a stale client or the slower of two admins can no longer store a wrap to an old `crk.pk`; ADR 0021's last residual risk is closed. Why adopt now: no released client writes or opens recovery-key wraps (the web key screens of ADR 0020 pull request 3 are not released, Android and iOS open only wraps to their own account), so the cost is the vectors, one server check and test helpers.
- Overlap with member wraps: the signed 16 bytes are an account id in a member wrap and the `crk.pk` prefix in a recovery-key wrap. A server that creates an account whose id equals that prefix can serve the recovery-key wrap as a member wrap to that account, and the signature verifies. Nothing is gained: the wrap is sealed to `crk.pk`, so that account's client fails to open it and refuses it like any bad wrap, every other client takes only wraps to its own id, and the server learns nothing it did not store.

## Data classes

| Value | Class | Why |
|---|---|---|
| Epoch floor per club and scope, on the device only | meta | key bookkeeping, as `club_scope.epoch`; never sent |

No new column or API property. The signature change adds no field. The data inventory gets the device row.

## Migrations and releases

- No schema migration.
- Decision 1: client only. Each client gets it with its fields pull request (web: ADR 0020 pull requests 3 and 8; Android: 9; iOS: 10). Old builds and the first start of a new build seal as today (floor 0).
- Decision 2: one step, no expand: there is no released writer or reader and no stored recovery-key wrap outside dev and staging test runs (no seed writes one). `pnpm staging:reset` drops old test rows. Old Android and iOS builds are unaffected.
- Order: production deploys every green `main` automatically. Pull requests 1, 2 and the signature part of 4 land in one push. Pull request 3 (the web writer) never reaches `main` before pull request 2 (the server check); if ADR 0020 pull request 3 is already on `main` with zero-byte signatures, its fix goes in the same push as pull request 2.

## Pull requests

Stealth phase: each push gets the light review; `security` and `swiss` look at all of it in the final review before v1. None touches a migration.

1. **Vectors** (coder-web, Sonnet). Owns `crypto/vectors/generate.mjs`, `crypto/vectors/v1/keys.json`, `crypto/vectors/README.md`. `wrap_recovery_key` signs `crk.pk[0..16]`; every `club_key_wrap` case gets `signed_id` (hex of the 16 bytes signed); a new failing case signs 16 zero bytes. Waits until the ADR 0021 server work in `apps/api` and `api/v2/` has landed. Check: generate twice, `git diff` stays empty; one changed hex digit fails; `pnpm test`, `pnpm build`, `pnpm android:test`, `pnpm ios:test` (same push as 2 and the signature part of 4).
2. **Server** (coder-api, Sonnet). Owns `api/v2/crypto.yaml` (`PUT /club/keys` description, contract first) and `api/v2/openapi.yaml` (bundle), `apps/api/src/crypto.ts` (signature check with the latest `crk.pk` prefix, 409 `roster_stale`), `apps/api/test/crypto.test.ts` and every test helper that signs a recovery-key wrap. Tests: a wrap to the latest `crk.pk` is stored; one to the previous `crk.pk` and one with zeros get 409. Check: `pnpm stack:test-db && pnpm test`; `pnpm build`; `pnpm android:test`; `pnpm ios:test`; `npx --yes @redocly/cli@1 lint api/openapi.yaml`; `node tools/contract-subset.mjs`; `pnpm api:bundle` leaves no diff.
3. **Web** (coder-web, Sonnet), inside ADR 0020 pull request 3 (`apps/web/src/crypto/`: `wrapCrk` signs the prefix, sheet recovery verifies with it, the 409 rule of decision 2; the floor raised and stored on every club load; «Schlüssel erneuern» on a read-only scope) and pull request 8 (every seal, the reseal included, checks the floor; read-only scope and banner). Tests: the floor rises only from first-rule wraps; a current epoch below the floor is read-only after one reload and writable again at the first load at or above it; a stored floor survives logout; «Schlüssel erneuern» stops at the floor and at the first error; after a 409 a replacement run stops with the void-sheet message, a rotation rebuilds once. Check: `pnpm test`, `pnpm build`.
4. **Android** (coder-android, Sonnet), in two parts.
   - Signature, with pull requests 1 and 2: `apps/android/app/src/main/java/ch/getu/app/crypto/Keys.kt` (the `Wraps` message takes the 16 signed bytes; the null-to-zeros path goes), `apps/android/app/src/test/java/ch/getu/app/crypto/KeysTest.kt` (passes `signed_id`). Check: `pnpm android:test`.
   - Floor, with ADR 0020 pull request 9: `apps/android/app/src/main/java/ch/getu/app/crypto/KeyFlow.kt` (`loadClub` raises and stores the floor, marks scopes below it read-only, banner), the sealing path of pull request 9 refuses a read-only scope; tests as for the web, without the button, in `KeysTest.kt`. Check: `pnpm android:test`.
5. **iOS** (coder-ios, Sonnet), with ADR 0020 pull request 10: `apps/ios/GeTu/App/KeyModel.swift` (`syncClub`, same rules as Android), the sealing path of pull request 10; tests in `apps/ios/GeTuTests/Logic/KeyModelTests.swift`. `apps/ios/GeTu/Crypto/Keys.swift` needs no change for decision 2 (it opens only wraps to its own account id); `apps/ios/GeTuTests/Logic/KeysTests.swift` changes only if it reads `wrap_recovery_key`, then in the push of pull request 1. Check: `pnpm ios:test`.
6. **Runbook** (docs, Haiku). Owns `docs/self-hosting.md` «Restoring»: after a restore that lost epochs, an admin uses «Schlüssel erneuern» in the web. Check: `uvx --from zensical==0.1.5 zensical build --strict`.

## Alternatives

- Raise the floor from the epochs `GET /club/keys` reports: unsigned, so a server bug or a restore blocks writes on the device for good, and it adds protection only between a rotation and the device's own wrap. Rejected.
- Seal with the highest epoch opened instead of refusing: the server refuses ciphertext of any epoch but the current one, so it fails anyway, with a less clear message. Rejected.
- A signed `rotation` roster entry, so every client sees each new epoch in the verified chain: also covers devices that never saw the newer epoch, but needs a roster kind, server checks and vectors. Rejected for v1; the next step if T7 needs more.
- Floor per account or in IndexedDB with the key material: lost on a key reset or account switch, for a value that is not secret. Rejected.
- Recovery-key signature over all 32 bytes of `crk.pk`, or its own literal `getu/v1/wrap-crk|`: changes the message layout for no gain; 128 bits of the key cannot be matched by chance, and the server tells the rows apart by the null `account_id`. Rejected.
- Keep the zeros (ADR 0021 status quo): leaves the two-admin and stale-client race open for a fix that costs little before release. Rejected.

## Residual risks

- A device that never opened the newer epoch (new install, cleared data, private window, or a server that lied to it from the rotation on) still seals with an older epoch a server reports (T7).
- The floor lives in plain local storage: malware or XSS on the device can clear it, and either already has the keys (T19).
- After a database restore that lost epochs, devices that had opened one stay read-only until an admin uses «Schlüssel erneuern»; rows sealed under a lost epoch, if any survive the restore, stay unreadable, since no client keeps scope keys.

Accepted under Noah's standing approval for ADRs (2026-12-23).
