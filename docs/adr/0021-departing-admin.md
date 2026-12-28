# ADR 0021: Wraps signed by an admin who has left, escrow-off order, club recovery sheet

Status: accepted · Date: 2026-12-22 · Deciders: the maintainers (approve crypto) · Source: the [security review of ADR 0020 pull request 3](../security/reviews/2026-12-22-keys-in-the-web.md) on the unmerged branch `work/keys`, restated in «Context»; adapted to `main` and [reviewed again](../security/reviews/2026-12-22-departing-admin.md) · Changes: [crypto spec](../security/crypto-spec.md) §6.2, §6.4, §7, §13 question 6; `api/v2/crypto.yaml` descriptions · Reviews needed: security · Superseded in part by [ADR 0023](0023-epoch-floor.md) (third and last residual risks) · Extended by [ADR 0028](0028-club-sheet-release.md) (decisions 3 and 4: the club recovery sheet releases an admin's new key)

## Context

- Spec §6.2 refuses every wrap whose signer is not a club admin in the current roster. When an admin leaves, is demoted or changes key (a reset without the sheet), every wrap that admin signed stops opening, `bk_js` (scope 131, never rotated) included, and `PUT /club/keys` keeps the first wrap of an epoch, so no other admin can replace it. An admin whose own wraps came from that signer can no longer rotate, give keys or wrap to a new club recovery key: the rotation that should lock the departed admin out (spec G3) cannot run (§13 question 6).
- A `club_key_wrap` records its signer, not the roster position at which it was signed, so no client can check «admin at that time».
- Escrow off (spec §7) deletes the escrow row first. If the run stops before the new club recovery key and the rotation exist, no other admin can see that the switch-off is unfinished. Older epochs and `bk_js` stay wrapped only to the old `crk`, which the platform may hold, and the server keeps the first recovery-key wrap of a current epoch and refuses one of an older epoch, so the new club recovery sheet cannot open them.
- Spec §7 does not say what the club recovery sheet encodes.

## Decision

### 1. Which signer a wrap needs

A client opens a wrap (spec §6.2 signature valid) when its signer qualifies:

- **Current epoch of scopes 1 to 3** (the epoch the client writes with, from `GET /club/keys`): the signer is a club admin in the current state of the verified roster, and the signature verifies under that account's current `s_pk`.
- **An epoch of scopes 1 to 3 below the current one, and scope 131 (`bk_js`)**: the signature verifies under an `s_pk` that an entry of the verified chain listing `club_admin` gave the signer. An epoch above the current one needs the first rule.

Why this is enough: a client writes only with the current epoch, so only that key must come from a current admin. A key a departed admin forged for an older epoch or for `bk_js` can only fail to decrypt, break a lookup or open rows the planter sealed itself (residual risks), and a departed admin already holds the keys of epochs from before they left (spec §5.1 accepts that removed members keep `bk_js`). A server that reports a stale epoch as current makes the client demand a current admin for it, never less; it can still keep clients on an older epoch whose wrap a current admin signed, as it can withhold any rotation (threat model T7).

- A client seals only with the current epoch's key opened under the first rule, never with the newest epoch it can open.
- The reseal (spec §6.4), the older-epoch member wraps and the wraps to a new club recovery key (decision 3) take an older epoch's key from a wrap opened under either rule. A narrower rule for some of them would not hold: on `main` the older-epoch member wraps of ADR 0020 pull request 7 already pass a key opened under the second rule on with a current admin's signature, and it would keep every epoch that only a former admin wrapped from the reseal and from a new club recovery key for good, `bk_js` included.
- A client opens scope by scope and skips a wrap it cannot open. A current-epoch wrap whose signer qualifies only under the second rule is expected until the next rotation (decision 2) and is skipped without the «not from an admin» warning while its scope has `rotate` set; any other refused wrap keeps the warning. Rotation takes the next epoch from `GET /club/keys` and needs no old key, so `bk_js` needs no re-wrap after its signer leaves.

### 2. The server marks rotation when an admin leaves

`POST /club/roster` sets `rotate` for scopes 1, 2 and 3, in the same transaction as the entry, when the entry:

- ends an account's club admin status: `member_removed`, or `role_changed` without `club_admin`, for an account whose latest entry before it lists `club_admin` and is not `member_removed`;
- is `key_changed` for such an account;
- is a `recovery_key` entry when the roster already has one (decision 3).

The current-epoch wraps the departed admin signed stop opening (decision 1); the next club_admin client creates the next epochs. The transaction takes the club's `club_keys` lock before the `club_roster` lock, the order of `PUT /club/keys`, so a new epoch in flight cannot clear `rotate` again. The role-loss rule of ADR 0020 decision 1 (`dropLostScopes`) stays as it is.

The client that appends such an entry creates the next epochs of 1 to 3 itself right after it, even where another epoch has appeared since: another admin client may have built that one from a roster read before the entry, wrapped to the key a `key_changed` replaced or to the old `crk.pk`, and cleared `rotate` with it. A client that gets 409 `key_epoch_stale` or `roster_stale` reads the roster and `GET /club/keys` again before it retries (spec §6.4).

### 3. Escrow off deletes the row last

Client order:

1. Append a new `recovery_key` roster entry (decision 2 sets `rotate` on 1 to 3).
2. Wrap every stored epoch of every scope, 131 included, that the client holds, to the new `crk.pk` (`PUT /club/keys`). If its `recovery_key` entry is no longer the latest (two admins replaced the key at once), the client stops here and tells its admin that its sheet is void.
3. Create the next epochs of 1 to 3, even where another admin client already created one after step 1: it may have wrapped it to the old `crk.pk` it read before.
4. `DELETE /club/escrow`, which only deletes the row and writes the audit entry (as on `main`).

Server rule for step 2: a wrap to the club recovery key (`accountId` null) of an epoch that already has one replaces it (`wrapped`, signer, `sig` and `created_at`, so a resend is then dropped) when the stored wrap is older than the latest `recovery_key` roster entry, and otherwise is dropped without error; for an older epoch it is accepted only in that case. So a resend is harmless, the wrap that marks an older epoch as still holding ciphertext (spec §6.4) is replaced, never deleted, and no admin can swap recovery-key wraps without a roster entry every client sees.

The escrow row that is still there marks an unfinished switch-off for every admin. Resume: `escrowAt` is set and the latest `recovery_key` entry's `createdAt` is later than `escrowAt`: repeat step 2 (the server keeps what is done), then steps 3 and 4. Steps 1 to 3 alone replace the club recovery key for any other reason (a lost or exposed sheet), but only while escrow is off: with escrow on, the client runs the whole switch-off and the club may switch escrow on again with the new key, so a row older than the latest `recovery_key` entry always means an unfinished switch-off, never a replaced key whose box is not yet renewed.

### 4. The club recovery sheet

It encodes `crk.sk`, the 32-byte X25519 secret key as `crypto_box_keypair` returns it (not a seed), with the encoding and checksum of the account sheet (spec §7). A client accepts a typed sheet only when `crypto_scalarmult_base(crk.sk)` equals the `crk.pk` of the verified roster.

## Data classes

No new column, property or stored value.

## Migrations

None. `045_account_keys.sql` stays as it is: the rule needs no `signer_seq`, and the replacement in decision 3 uses the existing `created_at` of `club_key_wrap` and `club_roster`.

Old app versions: Android and iOS never call `PUT /club/keys`, `POST /club/roster` or `/club/escrow` (admin functions are web only), and no released web build has key screens. A released Android or iOS build that still applies the old §6.2 rule refuses a departed admin's older-epoch and `bk_js` wraps and shows the wrap warning until it updates; it never accepts more than decision 1.

## Contract

`api/v2/crypto.yaml`, description text only: `PUT /club/keys` (decision 3 replacement), `POST /club/roster` (decision 2), `DELETE /club/escrow` (decision 3), `ClubKeyWrap.signerAccountId` (decision 1). No schema change.

## Pull requests

On `main` as of `3364bf0`. Each gets `security` before the push; none touches a migration.

1. **Vectors** (coder-web, Sonnet), after the vectors change now in progress has landed. Owns `crypto/vectors/generate.mjs`, `crypto/vectors/v1/keys.json`, `crypto/vectors/README.md`. New `club_key_wrap_signer` cases on a chain of their own, built like the roster's own-key `cases`: founder, a second admin, a coach, then a `role_changed` that takes `club_admin` from the second admin and a `key_changed` of that account; each case names `scope`, `epoch`, `current_epoch` and whether it opens: that admin's wrap of an older epoch (opens), of scope 131 (opens), of the current epoch (refused), of an epoch above the current one (refused), a wrap of an older epoch signed with the key it got after the demotion (refused), and one signed by the coach (refused). Check: generate twice without `git diff`; `pnpm test`; one changed hex digit fails it.
2. **Server** (coder-api, Sonnet). Owns `apps/api/src/crypto.ts`, `apps/api/test/crypto.test.ts`. Decision 2 in `POST /club/roster` (the roster state before the insert decides; `club_keys` lock first); decision 3 in `PUT /club/keys` (`insertWraps` replaces a recovery-key wrap under the rule above, compared as stored `club_key_wrap.created_at` before the latest `recovery_key` row's `created_at`, under the `club_keys` and `club_roster` locks, and sets a new `created_at`; the older-epoch branch accepts `accountId` null only as such a replacement). `DELETE /club/escrow` already does only what decision 3 asks. Tests: an admin removed, demoted, and with a changed key each set `rotate` on 1, 2 and 3; a coach's key change and the first `recovery_key` entry do not; a second `recovery_key` entry does; after it, recovery-key wraps of the current epoch, of an older epoch and of 131 are replaced, a resend leaves them unchanged (204), and without a newer `recovery_key` entry a recovery-key wrap leaves the stored one unchanged; the older-epoch member wraps of ADR 0020 pull request 7 still work after the replacement. Check: `pnpm stack:test-db && pnpm test`; `redocly lint` of both contracts; `node tools/contract-subset.mjs`; `pnpm api:bundle` leaves no diff.
3. **Android** (coder-android, Sonnet). Owns `apps/android/app/src/main/java/ch/getu/app/crypto/Roster.kt` (every `s_pk` an account had while a club admin, collected in `RosterCheck.verify`), `Keys.kt` (`Wraps.open` takes the scope's current epoch and applies decision 1: the second rule only below it and for 131), `KeyFlow.kt` (`loadClub` passes the epoch of `keys.scopes`; a current-epoch wrap of a former admin is skipped without `WRAP_BAD` while the scope has `rotate`), `apps/android/app/src/test/java/ch/getu/app/crypto/KeysTest.kt` (the `club_key_wrap_signer` vectors). No new text. Check: `pnpm android:test`.
4. **iOS** (coder-ios, Sonnet). Owns `apps/ios/GeTu/Crypto/Keys.swift` (`Roster` collects the same keys in `verify`; `openWrap` takes the scope's current epoch, as on Android), `apps/ios/GeTu/App/KeyModel.swift` (`syncClub` reads the epochs of `getClubKeys` before it opens wraps, skips a current-epoch wrap of a former admin without `WRAP_BAD` while the scope has `rotate`), `apps/ios/GeTuTests/Logic/KeysTests.swift` (the same vectors). No new text. Check: `pnpm ios:test`.
5. **Web**: part of ADR 0020 pull request 3 (waits for 2b) and pull request 8. Pull request 3: decision 1 in the wrap check and in opening the club keys, decision 2's client rule (the appending client rotates; re-read on 409), decision 3 in escrow off with its resume and in replacing the club recovery key (refused while escrow is on), decision 4 in the sheet input; tests for a departed admin's wrap of an older epoch and of 131 (opens), of the current epoch (refused, no warning), an epoch whose only wrap a former admin signed (gets a recovery-key wrap), a resumed switch-off, and a key replacement refused while escrow is on. Pull request 8: the reseal opens older epochs under either rule of decision 1. The web code on `work/keys` (`apps/web/src/crypto/`) implements decisions 1, 3 and 4 against the older server text that deleted recovery-key wraps: its resume must resend instead of looking for missing wraps; the open finding of that review (`wrapCrk` to use the current-admin rule only) is withdrawn by the [review of this record](../security/reviews/2026-12-22-departing-admin.md).

## Alternatives

- `signer_seq` on each wrap, verified against the roster prefix: unsigned, the server picks any position where the signer was an admin, which is decision 1's older-epoch rule applied to every epoch, so weaker; signed, it needs a new signature format, new vectors and a column, and still needs the current-admin rule for the epoch a client writes with. Rejected.
- Re-signing every wrap when an admin leaves: a re-wrap of every member and epoch, and still impossible for wraps the remaining admins cannot open. Rejected.
- Accepting any signer who was ever an admin, for every epoch: a departed admin and the server could give members a write key the departed admin knows. Rejected.
- A new `recovery_key` entry deletes every recovery-key wrap and admins re-add the missing ones (the text on `work/keys`): it drops the wrap that marks an older epoch as still holding ciphertext (spec §6.4, on `main` since ADR 0020 pull request 7), so members cannot get older-epoch wraps until the re-wrap is done, and an unfinished run leaves those epochs with no recovery-key wrap at all. Rejected for replacement in place.
- Leaving older epochs and `bk_js` on the old `crk` (spec §7 before this record): the new sheet cannot open `bk_js` ever, nor older epochs before the reseal. Rejected.

## Residual risks

- Between an admin's departure and the next club_admin client, members whose current-epoch wrap that admin signed cannot open the current epoch (they read older epochs and wait for the rotation).
- A departed admin with the server can plant a wrong key for an older epoch or `bk_js`. For an epoch from before they left this only fails to decrypt. For an epoch created after they left, the planted key opens rows the planter sealed under it, so members see forged values for those rows, and once an admin client has re-wrapped it, its reseal moves them into the current epoch and a new club recovery key gets the planted key: integrity and recovery, not confidentiality. A client seals only with the current epoch's key from a current admin's wrap (crypto spec §6.2, §6.4; threat model T22).
- The server can keep clients on an older epoch whose wrap a current admin signed (report it as current, or withhold the rotation), so new writes use a key a removed member or former admin holds (threat model T7). Not new with this record; narrowed by ADR 0023 (client epoch floor) to devices that never opened the newer epoch. Was open: clients that never seal with an epoch below the highest they have seen.
- Closed by ADR 0023 (recovery-key wraps sign the `crk.pk` prefix, the server refuses one to an old key): a recovery-key wrap stored after the new `recovery_key` entry but to the old `crk.pk` (another admin client that read the roster just before it, or two admins replacing the key at once) is never replaced: an epoch created that way stays readable to the old `crk` until the reseal empties it, which step 3 bounds to the seconds before the switch-off's own rotation; for `bk_js` it lasts until the next `recovery_key` entry.

Noah accepted all ADRs of the encryption work on 2026-12-22 (blanket approval); security confirmed decision 3's replacement rule, which differs from the text it reviewed, and amended decisions 1 to 3 ([review](../security/reviews/2026-12-22-departing-admin.md)).
