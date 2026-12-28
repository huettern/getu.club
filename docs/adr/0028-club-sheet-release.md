# ADR 0028: The club recovery sheet releases an admin's new key

Status: accepted · Date: 2026-12-28 · Deciders: the maintainers (Noah's standing approval in the stealth phase) · Extends: [ADR 0021](0021-departing-admin.md) (decisions 3 and 4), [ADR 0023](0023-epoch-floor.md) · Changes: [crypto spec](../security/crypto-spec.md) §6.3, §7; [threat model](../security/threat-model.md) T15, §9; `api/v2/crypto.yaml` descriptions of `PUT /club/keys`, `POST /club/roster`, `PUT /club/escrow` · Reviews needed: security (in the final v1 review)

## Context

- The club recovery sheet is meant for the club whose admins all lost their keys. An admin who resets the password without the account sheet gets a new account key. `POST /club/roster` and `PUT /club/keys` accept only a caller whose latest roster entry lists `club_admin` and the caller's current `ik_s.pk`, and every client accepts only entries signed by such a key. Nobody can add the new key, so the club stays locked out for good.
- `crk` is an X25519 key: it opens the wraps of every epoch, but it cannot sign.
- The web opens the club keys with the sheet and puts them where nothing reads them.
- A new epoch fails while another member's key or role change waits in `todo`: the web wraps to the roster's old key (400), or leaves out a role the roster does not list yet (409 `wraps_incomplete`). After a loss of all admin keys the second admin's change is normally waiting too.
- Production already stores rosters (counted 2026-12-28). Their `recovery_key` entry has no `s_pk`, is signed and chained, and cannot be rewritten.

## Decision

### 1. `crk` gets a signing half

- `crk_s` is the Ed25519 key pair of `crypto_sign_seed_keypair(crypto_kdf_derive_from_key(32, 1, "getuCRK_", crk.sk))`. The sheet stays as it is: it encodes `crk.sk`, and `crk_s` follows from it.
- A `recovery_key` entry carries `crk_s.pk` as its `s_pk`. Every kind of entry now has the same eight keys. The server refuses a new entry without `s_pk` (400).
- **Stored entries of the old form** (`recovery_key` without the key `s_pk`) stay valid for the server and every client. While the latest `recovery_key` entry is of that form there is no `crk_s`: nothing signed by a sheet is accepted, and no older entry's `s_pk` is used instead. The admin prints a new club sheet, which appends an entry with `s_pk`; the web says so.
- The latest `recovery_key` entry gives both halves. A new one retires the old signing key together with the old `crk.pk`; replacing the sheet needs no further step.

### 2. The one entry `crk_s` may sign

An entry that no current club admin's key signed is also valid when all of this holds, judged against the chain before it:

- `kind` is `key_changed`;
- the account's latest entry is not `member_removed` and lists `club_admin`;
- `roles` is the same set as in that latest entry;
- `sig` (the message of spec §6.3, unchanged) verifies under the `crk_s.pk` of the latest `recovery_key` entry.

Clients check exactly this and do not look at `signerAccountId` for it, which the server does not sign. `crk_s` signs nothing else: no other entry, no wrap, no escrow box, no grant.

The server also requires that `account_id` is the caller, that `x_pk` and `s_pk` are the caller's account key, and, as for the whole route, that the caller holds `club_admin` now. Otherwise 403 `forbidden`. It stores the caller as signer, sets `rotate` on scopes 1 to 3 (ADR 0021 decision 2, as for any `key_changed` of an admin) and writes the audit line `roster.sheet_release`, so the other admins see that the sheet was used.

From this entry on the admin's own new key is a normal admin key: they release the others with ordinary entries. `PUT /club/keys`, `PUT /club/escrow` and grants keep their signer rule.

### 3. Client order (web only), every step safe to repeat

The admin has set up the new account key and types the club sheet.

1. Check `crypto_scalarmult_base(crk.sk)` against the roster's `crk.pk`. Append the `key_changed` entry if the roster lists another key for the account. After 409 `roster_stale`, read the roster and check the sheet again.
2. Create the next epochs of the scopes marked `rotate`. This needs no old key.
3. Read the club again. Open every wrap to the club recovery key with the sheet and wrap its key to the own account (older epochs and scope 131). After step 2 those epochs are older ones, so the second rule of spec §6.2 opens them although the key that signed them is gone.
4. Load the club: the own wraps now open everything. The keys opened with the sheet are not kept.

An account the roster does not list as club admin gets a clear message, not an entry.

### 4. A new epoch leaves out what still waits in `todo`

- Client: a new epoch is wrapped to an account with a `role` item only for scopes that both the roster's and the waiting roles give, and not at all to an account with a `key` or `remove` item.
- Server: `wraps_incomplete` counts an account only for scopes that both its roles now and its roles in the roster give. An approved role change brings the missing wraps, as today.

A client never wraps to a role or key that no signed entry gives.

### 5. What the change means for the rest

- **Stolen sheet.** It already opened every epoch for whoever also gets the wraps. To use the new rule on an honest server, the thief also needs to log in as an account the roster lists as club admin and give it a new key, which needs a password reset link for it (its mailbox, or another admin). Then they are a club admin with a valid key. The chain, the audit line and the own-key check of the real admin show it.
- **Replay.** The signature covers the club id, `seq` and `prev_hash`, so an entry fits one place in one chain.
- **Escrow.** The box holds `crk.sk`, so with escrow on the platform can derive `crk_s` and, as it runs the server, put a key of its own in place of a listed admin's. Accepted: escrow is opt-in, exists so that the platform can rescue the club, and already lets it read everything. The entry is visible to that admin's own-key check. The escrow dialog says it. Switching escrow off retires `crk_s` with `crk`.
- **Departing admins.** An honest server refuses a removed or demoted admin who kept the sheet. With the server's help they could replace a listed admin's key, and they could already open every new epoch, because it is wrapped to the same `crk`. A club replaces its sheet when an admin who may have a copy leaves.
- **Epoch floor.** Unchanged. The new epochs are above the current one. If a scope is below the device's floor, step 2 stops, the admin uses «Schlüssel erneuern» (possible after step 1) and types the sheet again.
- **Support sessions and acting.** Unchanged: the route is not a `GET`, so a support session gets 403, and a session acting with a lower role or as a person is no `club_admin`.

## Data classes

| Value | Class | Why |
|---|---|---|
| `s_pk` (`crk_s.pk`) inside a `recovery_key` entry | meta | a public key, like `x_pk` in the same entry |
| `audit_log.action` `roster.sheet_release`, no `detail` | meta | who used the sheet and when, like `escrow.on` |

`crk_s` itself is never stored or sent. No new column or API property.

## Migrations and releases

- No migration: `club_roster.entry` holds the entry as bytes, and no stored production row changes (old form, decision 1).
- One step, no expand: vectors, API, web, Android and iOS land in one push. Dev and staging are reseeded (`pnpm stack:dev:reset`, `pnpm staging:reset`).
- **Older tester builds** of Android and iOS refuse a `recovery_key` entry with `s_pk`. In a club with a new roster they show «Die Mitgliederliste deines Vereins ist ungültig …», open no club keys and never accept more than before. Updating the app fixes it. A web tab loaded before the deploy that tries to set up a club gets 400; a reload fixes it.

## Alternatives

- Print a separate signing key on the sheet: a longer sheet and new escrow and Shamir formats for a key that can be derived. Rejected.
- Derive both halves from a new root secret, so escrow gets only the X25519 half: the platform could then read but not rescue, which is what escrow is for. Rejected.
- Let `crk_s` sign any entry, as another admin: a sheet alone could then add accounts and replace itself. Rejected.
- Let `crk_s` also make a member an admin, for a club whose listed admins are all gone: a wider power for a rarer case. Not in v1.
- Let the server accept the new key without a signature: the server could swap any admin's key (threat model T4). Rejected.
- Start a new roster after a loss: members' stored heads would report a fork, rightly. Rejected.
- A new entry kind `key_recovered`: a new value in the table's check constraint, so a migration, for what the signature already shows. Rejected.

## Residual risks

- Whoever has the sheet and controls the server, the platform with escrow on included, can take a listed admin's place in the roster. The own-key check shows it to that admin only when they next open their keys.
- A retired sheet or escrow box together with the server can still sign a false continuation from a point before the sheet was replaced. Clients that stored a later head report a fork; a client that never saw the roster cannot tell (T5).
- A club whose roster lists no admin who can still log in is not rescued by the sheet alone.

## Tasks

One push, in this order; each with its tests. The light review covers all of it.

1. **Vectors** (coder-web): `crypto/vectors/`. `crk_s`, `s_pk` in the `recovery_key` entry, the chain `sheet_release` and the refused entries of decision 2.
2. **Server** (coder-api): `apps/api/src/crypto.ts` and its tests. Decisions 1, 2 and 4.
3. **Web** (coder-web): `apps/web/src/crypto/`, `Schluessel.tsx`, `audit.ts`. Decisions 1 to 4 and the escrow text.
4. **Android** (coder-android): `Roster.kt`. Decisions 1 and 2, checking only.
5. **iOS** (coder-ios): `Keys.swift`. Decisions 1 and 2, checking only.
6. **Help** (help-writer): the club sheet and escrow sections of the key pages.
