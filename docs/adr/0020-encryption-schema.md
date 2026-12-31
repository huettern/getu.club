# ADR 0020: Encryption schema, keys and the crypto contract module

Status: accepted (2026-12-22) · Date: 2026-12-21 · Deciders: the maintainers (approve crypto, auth and migrations) · Source of truth: [crypto spec](../security/crypto-spec.md) draft 0.2 · Reviews needed: security, privacy, reliability

## Context

- The crypto spec fixes keys, the field envelope, club keys, the roster, recovery and support grants; ADR 0018 settled libsodium on every client (Android 1.0.20, web and iOS 1.0.22), the Argon2id parameters (64 MiB stays) and NFKC before Argon2id (§4.2). This record turns the spec into tables, columns and routes for M6.2 (keys), M6.3 (field encryption), M6.5 (one-time encryption, plaintext dropped).
- M6 starts after M5: `/api/v1` is retired, so only v2 clients exist, and they follow the minimum client version (ADR 0002 decision 5). ADR 0014's migration freeze ended with the production release of the move; ADR 0015's migrations (M4) are applied before any file here.
- Migrations: one image, one instance, all pending files in one transaction (ADR 0014 decisions 2 and 5). Club tables keep the club pattern (`club_id` default, `ENABLE` and `FORCE ROW LEVEL SECURITY`, `club_isolation`, composite keys, explicit grants); log tables are append-only for `getu_app` (ADR 0003 S1, S2). Every column carries `COMMENT ON COLUMN … IS 'class: <class>'` (ADR 0001 decision 4); the five classes are the only values the test accepts, so key material is `meta`.
- The server keeps every rule on ids, codes and times (ADR 0003 decision 2); NDS export and pay move to the web (ADR 0003 decision 3, ADR 0004 decision 5).
- `features.test.ts` fails for any route of `api/v2/openapi.yaml` that `FEATURE_OF_V2` does not classify, so the crypto module stays out of the bundle until the server pull request adds its routes.

## Decision

### 1. Contract module `api/v2/crypto.yaml`

Pull request 2a adds it to `pnpm api:bundle` with its routes. `/auth/prelogin` and the `login` body `LoginInput` (2b) moved in with pull request 2b; `/club/reseal` moved into `crypto.yaml` with the contract of pull request 7. All routes are `core`.

| Route | Who | What |
|---|---|---|
| `POST /auth/prelogin` (2b) | public | `pw_salt` and Argon2id parameters; for an unknown e-mail a keyed BLAKE2b-128 salt (§4.2) |
| `GET`, `PUT /account/key` | account | own key and unlock rows; first setup, or replacement after a reset; the write re-checks the password (`currentAuthKey`) |
| `PUT /account/password` | account | password change: verifier and `password` unlock row in one transaction (§4.4) |
| `PUT /account/unlocks`, `DELETE /account/unlocks/{id}` | account | passkey and recovery rows; the recovery row's `createdAt` is the recovery sheet state; the `password` row cannot be deleted here (only a reset by e-mail deletes it), nor the last `recovery` row |
| `GET`, `PUT /club/keys` | coach / club_admin | scope epochs, pending rotation, own wraps (admins also the club recovery key's), `keyedAdmins`, escrow state; storing wraps and new epochs |
| `GET`, `POST /club/roster` | coach / club_admin | the log and, for admins, `todo` (members whose state differs from the roster); appending one signed entry |
| `PUT`, `DELETE /club/escrow` | club_admin | opt-in platform escrow of `crk.sk` (decision for Noah 2) |
| `GET`, `PUT /club/reseal` (7) | club_admin | values to seal (M6.5) or re-seal after rotation (§6.4), written back with a compare token |
| `GET`, `PUT /me/privacy` | account | current agreement version, the caller's acceptance; accepting it |

- Server checks at the trust boundary: account key sizes and self-signature; roster entries canonical, `seq` = head + 1, `prev_hash` = the head's hash, signed by the calling club_admin; wraps signed by the calling club_admin, to an entitled member or the club recovery key; a new epoch only complete (every entitled account whose current key is the one in the roster, and the recovery key; a key still waiting in `todo` cannot block a rotation). The signer of an entry, a wrap or the escrow box is checked against the roster, not only the person's roles: its latest roster entry is not `member_removed`, lists `club_admin` and carries the `s_pk` of the signer's account key (403 otherwise); the first entry (`seq` 1) is the signer's own `member_added` with `club_admin` and the signer's keys. Clients still verify everything; the server checks keep a buggy or hostile member from breaking the chain for everyone.
- Entitlements (§3) are computed from `person.roles`: coach and head_coach get `club` and `people`; club_admin all; js_coach `js` and the blind index key (scope 131).
- A role change or removal that takes a scope from a member deletes the member's wraps of that scope and sets `club_scope.rotate`; the next club_admin client creates the next epoch (§6.4). An admin client may publish a new epoch at any time, so no separate rotate route.
- `GET /club/reseal` serves both the one-time encryption (plaintext without ciphertext) and rotation (ciphertext of an old epoch); when a `PUT` leaves no ciphertext of an old epoch, the server deletes that epoch's wraps (never on a `GET`, which support sessions may make). Plaintext goes only to a club_admin's own session with a key, never to a support session; bodies are never logged; `token` is a row version, never a hash of the value. The client opens every ciphertext it built before it writes it, because the server cannot check the `ad` and `<m+3>` drops the plaintext on a non-null check only.
- `privacy_acceptance_required` is enforced only while the platform setting `privacyVersion` is set; ADR 0008 decision 4. The setting and the gate come with 2b, the agreement screen with pull requests 3 to 5, and the setting is set only once every client at the minimum version shows that screen.
- `Me` (v2) carries `accountId`, required, always the account id (a follow-up to 2a, found in pull request 5): `Me.id` is the person id once a club is chosen, and key setup and unlock bind `account_id` (§4.1, §6.2). `Me` comes with every login, so clients need no extra call. v1 is unchanged.
- `Person` (v2) carries `accountId` for club_admin callers only (2026-12-31), so the key page can list who has a key. The server only names the account behind a person, as it does in `todo`; a client takes state and fingerprint from the verified roster only, never from the server.
- New problem codes, added to `Problem` in `core.yaml` by the pull request that first answers them: `key_missing`, `key_exists`, `unlock_exists`, `last_fallback`, `roster_stale`, `wraps_incomplete`, `key_epoch_stale`, `key_setup_required`, `id_taken` (a client-chosen id already used, decision 6), `password_upgrade_required` (only on `PUT /account/key`, to a logged-in caller), `privacy_acceptance_required`, `privacy_version_stale`. Stale attendance lists reuse `list_stale`.

### 2. Changes to `api/v2/auth.yaml` (pull request 2b, contract first)

- `login`: `authKey` (base64url) replaces `password`. From R1 no client sends a password anywhere: a client that sent one whenever the server asked could be told so by a server that wants it, and the password gives `unlock_key`. Account with an Argon2id verifier: `authKey` is checked. Account with a scrypt hash: 401 `invalid_credentials`, the same answer and time as a wrong key, and the server sends the `reset` mail as `requestPasswordReset` does (same limits); the account upgrades through the link (`acceptInvite` with a verifier, the old password may be chosen again). Until R3 the clients' text for `invalid_credentials` names that mail. `PUT /account/key` answers 409 `password_upgrade_required` to a session of a scrypt account (a session from before R1) and the client asks for the mail.
- From R1 the e-mail is the only login identifier, so `login` and `prelogin` take the same one: R1 ships only after the setting `usernameLoginUntil` has passed and removes the username branch of `login` (ADR 0008 decision 6). An account whose person has no verified e-mail cannot get the `reset` mail either; an admin invite sets its e-mail and upgrades it in one step.
- `acceptInvite` (`invite`, `reset`): takes `password: PasswordVerifier` (salt, parameters, `authKey`) instead of the password; `reset` also deletes the `password` unlock row (§4.4). The password rule of ADR 0016 decision 2 moves into the clients, which run it before deriving.
- One stored hash: `account.password_hash` holds the scrypt string or the `$argon2id$` verifier of `auth_key`; the prefix tells them apart.
- Clients refuse `prelogin` parameters below `opsLimit` 3 and `memLimit` 64 MiB: a server that lowered them would receive an `authKey` that is cheaper to guess offline.

### 3. Key tables

All columns are listed with their class in «Data classes».

- `account` gains `pw_salt bytea` (16 bytes, filled at random for every existing account by `<m>`), `pw_ops int`, `pw_mem int` (defaults 3 and 67108864).
- `account_key (account_id PK → account ON DELETE CASCADE, suite, x_pk, s_pk, sig, seal_amk, created_at)`. Global like `account`: no `club_id`, no row-level security.
- `account_unlock (id, account_id → account ON DELETE CASCADE, method, method_id, wrapped, created_at)`, unique `(account_id, method, method_id)`, `method` in `password`, `passkey`, `recovery` (`device` never reaches the server). Global.
- `privacy_acceptance (account_id, version, accepted_at, channel)`, primary key `(account_id, version)`. No foreign key (decision for Noah 4): after the account is deleted the row is pseudonymous and keeps the 3-year promise. Global; `getu_app` gets `SELECT, INSERT`.
- `club_scope (club_id, scope, epoch, rotate)`, primary key `(club_id, scope)`, `scope` in 1, 2, 3, 131. The current epoch per scope, so every ciphertext write checks it with one lookup. Club pattern.
- `club_key_wrap (club_id, scope, epoch, account_id, wrapped, signer_account_id, sig, created_at)`, unique `NULLS NOT DISTINCT (club_id, scope, epoch, account_id)`; `account_id` null is the club recovery key; foreign key `(club_id, scope)` to `club_scope`. `signer_account_id` has no foreign key, so deleting an account keeps the wraps it signed verifiable. Club pattern.
- `club_roster (club_id, seq, account_id, kind, roles, x_pk, entry, sig, signer_account_id, created_at)`, primary key `(club_id, seq)`. `entry` holds the signed canonical JSON; the server fills `account_id`, `kind`, `roles` and `x_pk` from it to compute `todo` and refuses an entry whose JSON is not canonical. No foreign key to `account`: the log outlives accounts. Club pattern; `getu_app` gets `SELECT, INSERT` only.
- `club_escrow (club_id PK, sealed_crk, signer_account_id, sig, created_at)`. Club pattern.
- The club recovery key's public half is a roster entry of kind `recovery_key`, so a client accepts it only from the verified chain; a key the server could swap would receive every later epoch.
- Every `club_key_wrap.wrapped`, `account_unlock.wrapped` and `club_escrow.sealed_crk` starts with the suite byte (spec G5); `seal_amk` is named by `account_key.suite`.

### 4. Sealed columns per data class

Each sealed value is a `bytea` column `<column>_ct` holding the §5 envelope (ADR 0001 decision 5). The §5 fixed names are `<table>` and `<column>` as below (final names after ADR 0014 and 0015); the reseal route and `crypto/vectors/v1/` use the same list.

| Scope | Table | Plaintext today | Sealed column | Notes |
|---|---|---|---|---|
| club (1) | `training` | `name` | `name_ct` | |
| club | `training_group` | `name`, `level` | `name_ct`, `level_ct` | |
| club | `facility` | `name` | `name_ct` | |
| club | `calendar_entry` | `label` | `label_ct` | |
| club | `packet_getu_element_hint` | `body` | `body_ct` | packet migration |
| club | `packet_getu_element_list` | `name` | `name_ct` | packet migration |
| club | `packet_getu_element_list_item` | `note` | `note_ct` | new `id` (below) |
| people (2) | `person` | `first_name`, `last_name` | `first_name_ct`, `last_name_ct` | `name` (derived «Lea Z.») gets no `_ct`; clients derive display names from the opened list, and the trigger and functions of `039` go in the contract |
| people | `person` | `coach_function` | `coach_function_ct` | decision for Noah 1 |
| people | `attendance_group` | rows of `attendance` (who was present) | `present_ct`: canonical JSON of the sorted person ids | plus `present_count int` (structure, threat model §7 «attendance counts per group activity»), so the server keeps recorded, gap and `empty`/`skipped` rules; `attendance` goes in the contract |
| people | `attendance_leader` | `function` | `function_ct` | decision for Noah 1; `person_id` stays plaintext |
| people | `js_course_function` | `function` | `function_ct` | decision for Noah 1; `person_id` stays plaintext |
| people | `packet_getu_element_list` | rows of `packet_getu_element_list_assignee` | `assignees_ct`: canonical JSON `{"groups":[…],"people":[…]}`, sorted | the assignee table goes in the contract; replace-all semantics already |
| js (3) | `person` | `js_number` | `js_number_ct`, `js_number_bidx` | blind index (§5.1) over the digits, unique `(club_id, js_number_bidx)`, replaces the plaintext unique index of `022` |
| js | `js_course` | `name`, `nds_number`, `place` | `name_ct`, `nds_number_ct`, `place_ct` | |
| js | `setting` | `value` of key `payRates` | `value_ct` | `CHECK (value_ct IS NULL OR key = 'payRates')`; other settings stay plaintext |

- The `ad` names the row by a 16-byte id (§5). Tables with a sealed column and no `id` get `id uuid NOT NULL DEFAULT gen_random_uuid()`, unique per club: `attendance_group`, `attendance_leader` and `js_course_function` (only with decision for Noah 1 (b)), `setting`, `packet_getu_element_list_item`. The `ad` binds the id, not the row's plaintext columns: the server can still relabel a row (an attendance list to another date), as it can edit any structure.
- Each `_ct` column has `CHECK (get_byte(<col>, 1) = <scope>)`: a second wall against a ciphertext in the wrong scope.
- Stay plaintext, with their reason: ids, dates, times, codes, flags and counts (`structure`); `person.roles`, `club.name`, `account.email` (`meta`); `participation` (ADR 0001 decision 4); `coach_slot`, `regular_coach`, `absence` by member id (threat model §7); `attendance_leader.person_id` and `attendance_driver.person_id` (who led and who drove: coaches, like the slot they held; decision for Noah 1); the licensed catalogue columns of `packet_getu_element*` and `packet_getu_element_abbreviation` (data inventory note, served with caching), whose class comment `<m+2>` corrects from `club_words` to `structure`.
- Not sealed here, by other records: `audit_log.text, actor, detail` and `attendance_log.text, detail` become structured ids (ADR 0012 decision 1); `mail_outbox` bodies lose third-party names (ADR 0012 decision 3); `feedback.text, screenshot` are sealed to a platform key with the support grants (ADR 0012 decision 5, M6.4; [ADR 0024](0024-support-grants.md) decision 5). The contract release waits for the first two (built by [ADR 0012](0012-server-written-text.md) pull requests 1 to 4, which also lists what pull request 11 may drop as a result).

### 5. Ciphertext rules on the server

- Every `Ct` property and reseal write is checked before storage: base64url, at least 78 bytes (header 30, padded minimum 32, tag 16), at most 64 KiB, suite 1, the field's scope, and the scope's current epoch (409 `key_epoch_stale`: the client reloads its keys).
- `people` and `js` ciphertexts are refused with 409 `key_setup_required` until two club_admins have a key and a wrap of the current `people` epoch (§7); plaintext keeps working until then.
- Until the contract: a write that changes a plaintext column without its `Ct` sets the `_ct` (and `js_number_bidx`) to null; a write with both stores both. Readers prefer the opened `_ct`, else the plaintext; a `_ct` that fails to open is shown as an error, never replaced by the plaintext. So a build that cannot seal never leaves a stale ciphertext, and `GET /club/reseal` finds every value still to seal.

### 6. Wire rules for M6.3 (core, js and packet modules)

- The schema that owns a sealed column gains `<property>Ct`: `Sealed` in requests (optional), `type: [string, 'null']` in responses (null while not sealed). `Person` gains `firstNameCt` and `lastNameCt`; `name` keeps being sent until the contract.
- A create of a row with a sealed column accepts a client-chosen `id` (uuid), required together with any `Ct`, because the `ad` names the row before the server has seen it; 409 on a duplicate.
- Copies of a sealed field inside other schemas (a person's name in a slot, a group's name in the plan, the course name in a preview) get no `Ct`; they are answered empty from the contract release on, and clients resolve the id from the owning list they already load and open. Since 2026-12-23 `PlanPreview.skipped[]` (`calendarEntryId`, `trainingId`), `Clash.groups[]` (`trainingId`, `groupId`), `PlanItem` (`trainingId`, `groups[].groupId`) and `CoachName` (`personId`) carry those ids, and the copied names are marked deprecated.
- Attendance (`PUT /attendance/{date}`): each group item gains `presentCt`, `presentCount` and `recordedAt` as read (409 `list_stale` when it changed; the client re-reads, re-applies its change, retries). The client applies ADR 0015's move rule to the lists of that date and sends every list it changed. Until the contract the deltas stay and the server keeps its rule on the plaintext rows.
- Server computations that read a sealed column move into the web in M6.3 and leave the server in the contract: the AWK and sheet export and its check, the J+S number import, J+S course people, `people` and `missingNumbers` counts and `GET /js/missing-numbers` (out of the v2 contract since 2026-12-23; clients use `GET /js/course-people`), pay overview, per person and CSV (rates are `js`), the display-name disambiguation of `039`, every sort by name, and the password rule. `GET /me/einsaetze` keeps its counts on plaintext ids; a split by function moves to the client.

## Data classes

Every new column, with `COMMENT ON COLUMN … IS 'class: <class>'`:

| Column | Class | Why |
|---|---|---|
| `account.pw_salt`, `pw_ops`, `pw_mem` | meta | login parameters of an account |
| `account_key.account_id`, `suite`, `x_pk`, `s_pk`, `sig`, `created_at` | meta | public keys and their signature |
| `account_key.seal_amk` | meta | ciphertext under `amk`, which the server never holds |
| `account_unlock.id`, `account_id`, `method`, `method_id`, `created_at` | meta | which unlock methods an account has (a passkey credential id is public) |
| `account_unlock.wrapped` | meta | ciphertext of `amk` |
| `privacy_acceptance.account_id`, `version`, `accepted_at`, `channel` | meta | data inventory row «privacy_acceptance» |
| `club_scope.club_id`, `scope`, `epoch`, `rotate` | meta | key bookkeeping, no content |
| `club_key_wrap.club_id`, `scope`, `epoch`, `account_id`, `signer_account_id`, `sig`, `created_at` | meta | who holds which key epoch (membership is meta) |
| `club_key_wrap.wrapped` | meta | sealed box to the recipient's key |
| `club_roster.*` (all ten) | meta | signed membership log (data inventory «roster log») |
| `club_escrow.club_id`, `sealed_crk`, `signer_account_id`, `sig`, `created_at` | meta | escrow decision and the sealed box to the platform escrow key |
| `training.name_ct`, `training_group.name_ct`, `level_ct`, `facility.name_ct`, `calendar_entry.label_ct`, `packet_getu_element_hint.body_ct`, `packet_getu_element_list.name_ct`, `packet_getu_element_list_item.note_ct` | club_words | as their plaintext columns |
| `person.first_name_ct`, `last_name_ct`, `attendance_group.present_ct`, `packet_getu_element_list.assignees_ct` | personal | as their plaintext columns or rows **(M)** |
| `person.coach_function_ct`, `attendance_leader.function_ct`, `js_course_function.function_ct` | personal | decision for Noah 1 (today `js`) |
| `person.js_number_ct`, `js_course.name_ct`, `nds_number_ct`, `place_ct`, `setting.value_ct` | js | as their plaintext columns |
| `person.js_number_bidx` | structure | keyed hash: equality within the club only (§5.1), never decrypts |
| `attendance_group.present_count` | structure | a count per group activity (threat model §7) |
| `attendance_group.id`, `setting.id`, `packet_getu_element_list_item.id`; with decision for Noah 1 (b) also `attendance_leader.id`, `js_course_function.id` | structure | row ids for the `ad` |
| API only: `Me.accountId`, `Person.accountId` | meta | the account id, as `account_key.account_id` |
| API only (pull request 7): client-chosen `id` on creates, `rowId`, `courseFunctionId`, `leaderFunctions[].personId`, `presentCount`, `jsNumberBidx` | structure | the row ids, count and blind index above under API names |
| API only (before the contract release): `AttendancePeriod.entries[].rowId`, `Einsatz.leaderFunctions[].rowId` | structure | row ids for the `ad` |
| API only (before the contract release): `AttendancePeriod.entries[].presentCt`, `Einsatz.leaderFunctions[].functionCt` | personal | `attendance_group.present_ct`, `attendance_leader.function_ct` |

Reclassified (privacy updates `docs/privacy/data-inventory.md` in the pull requests): `js_course_function.person_id` js → structure and `attendance_leader.person_id`, `attendance_driver.person_id` personal → structure (decision for Noah 1); the catalogue columns of decision 4 club_words → structure. API properties carry the same class in `x-data-class` (ADR 0002 decision 4); `crypto.yaml` has it on every property.

## Migrations

Numbering: placeholders `<m>` to `<m+4>`. At merge each gets the highest applied number plus one (never filling a gap), above ADR 0015's. Core files in `apps/api/migrations/`, packet files in `packets/getu/migrations/` (ADR 0001 decision 3).

1. **`<m>_account_keys.sql`** (core, `045`, pull request 2a, before R1; it only adds): the `account` columns (salt filled with `overlay(uuid_send(gen_random_uuid()) placing substring(uuid_send(gen_random_uuid()) from 1 for 3) from 7)`, 16 uniform random bytes, then `NOT NULL`), `account_key`, `account_unlock`, `privacy_acceptance`, `club_scope`, `club_key_wrap`, `club_roster` (`REVOKE UPDATE, DELETE` from `getu_app`), `club_escrow`, comments, grants.
2. **`<m+1>_sealed_columns.sql`** (core, R2): the core `_ct` columns, their scope CHECKs, `js_number_bidx` and its unique index, the new `id` columns, `attendance_group.present_count` filled from `attendance`.
3. **`<m+2>_getu_sealed.sql`** (packet, R2): the packet `_ct` columns, `packet_getu_element_list_item.id`, the catalogue class comments.
4. **`<m+3>_drop_plaintext.sql`** (core, R3): first a precondition that raises, naming table, column and row count, for any plaintext value without its ciphertext (and any `attendance` row whose group activity has no `present_ct`); then `NOT NULL` on the `_ct` columns whose plaintext was `NOT NULL`, except `person.first_name_ct`, `last_name_ct` and `coach_function_ct` ([«Before the contract release»](#before-the-contract-release) decision 5), and the drops: the plaintext columns of decision 4, `person.name` with the trigger and functions of `039`, the `022` index, `attendance`, `setting.value` for `payRates` (the column becomes nullable), and scrypt hashes still left (those accounts log in after a reset).
5. **`<m+4>_getu_drop_plaintext.sql`** (packet, R3): the same precondition and drops for the packet columns and `packet_getu_element_list_assignee`.

### Expand, migrate, contract

| Step | Ships in | Schema | Wire | Released apps see |
|---|---|---|---|---|
| Keys, schema | pull request 2a, in a release cut from `main` before R1 | `<m>` (`045`) | crypto module without `/auth/prelogin` and `/club/reseal` | nothing: new routes only, `login` and `acceptInvite` unchanged |
| Keys, expand | R1, the first server release of M6, only after `usernameLoginUntil` has passed; it raises `minAndroidVersion` and `minIosVersion` to the M6.2 builds | none | `/auth/prelogin`; `login` with the e-mail and `authKey` only; `acceptInvite` with a verifier | builds before M6.2: 426 `client_outdated` (they send the password, which R1 no longer accepts) |
| Keys, migrate | M6.2 store builds, released before R1 (they keep the old password flow until they have once seen `prelogin` answer, remembered per device); the web with R1; then key builds without the old flow, and the minimums are raised to them (a setting) | none | each client sets up its account key at the next login, a scrypt account after the mailed link; the first club_admin creates the club keys, the roster and the club recovery sheet; a second club_admin completes key setup | after the second raise, M6.2 builds: 426 |
| Fields, expand | R2 | `<m+1>`, `<m+2>` | `Ct` siblings, client ids, `/club/reseal`, decision 5 | key builds keep working; their plaintext writes null the ciphertext |
| Fields, migrate | the web with R2; M6.3 store builds (write plaintext and ciphertext); then the minimums are raised to them; then a club_admin runs the reseal in the web until `remaining` is 0 (M6.5) | none | none | after the third raise, key builds: 426 |
| Contract | R3, after the reseal is done and ADR 0012 decisions 1 and 3 are in | `<m+3>`, `<m+4>` | plaintext properties and embedded copies answered empty ([«Before the contract release»](#before-the-contract-release) decision 2); the scrypt branch of `login`, `password_upgrade_required` and the server computations of decision 6 removed | below the minimum: 426 |

- Rollback. R1 and R2 only add; the previous tag runs on their schema, except that accounts upgraded under R1, and devices that have seen `prelogin` answer, cannot log in on a pre-R1 tag until it rolls forward. R3 drops columns: once it has run, the rollback is the dump restore of ADR 0014 decision 9, allowed only until the next club write. A failing precondition stops the start, leaves the schema intact, and the previous tag runs.
- After R3: the fresh baseline for new installations (ADR 0001 decision 1, ADR 0014 decision 10).

## Pull requests

In this order. Every migration, crypto or auth pull request gets `security` and Noah's approval before the push; migrations also `reliability`; schema and contract `privacy` (data inventory rows named in each). Checks always include the CLAUDE.md set for the touched areas. [ADR 0021](0021-departing-admin.md) (wraps of a departed admin, escrow-off order, club recovery sheet) adds to pull requests 3 and 8 and has its own vectors, server, Android and iOS pull requests.

0. **Spec 0.2** (`security`, Opus, docs only). The «Spec changes» below into `docs/security/crypto-spec.md`, the §5 fixed-name table from decision 4, the residual risks below into `docs/security/threat-model.md`. Check: `zensical build --strict`.
1. **Key vectors** (coder-web, Sonnet). Owns `crypto/vectors/generate.mjs`, new `crypto/vectors/v1/keys.json`, `crypto/vectors/README.md`. Cases: §4.1 `seal_amk` and one wrap per unlock method; §4.2 derivations for three passwords and the NFKC case; §6.2 a wrap with signature, also to the recovery key; §6.3 a five-entry roster with a `recovery_key` entry and a fork; §7 recovery sheet encoding and checksum; the escrow signature. Check: generate twice without `git diff`; `pnpm test`; one changed hex digit fails it.
2. **Keys on the server**, split in two because R1 breaks every released build and `main` still cuts releases before it (M4, M5).
    - 2a. **Keys** (coder-api, Sonnet). Lands now: it only adds, so releases before R1 carry it and released apps see no change; `login` and `acceptInvite` stay as they are. Owns `<m>_account_keys.sql` (all of decision 3, so it ships before R1; `pw_salt` also gets a random default, so today's account inserts keep working; `privacy_acceptance` without a foreign key, decision for Noah 4), new `apps/api/src/crypto.ts` (the routes of `crypto.yaml`), `password.ts` (`crypto_pwhash_str` via `libsodium-wrappers-sumo` 0.8.4 as a dependency of `@getu/api`, to check `currentAuthKey`), `auth.ts` only to share the lockout count with `currentAuthKey`, `features.ts`, `people.ts` and `platform.ts` (role loss and removal: wraps deleted, `rotate` set), `package.json` (`api:bundle` joins `api/v2/crypto.yaml`), `api/v2/openapi.yaml`, tests. The architect has added the `Problem` codes of its routes and moved `/auth/prelogin` and `/club/reseal` to `api/v2/crypto-later.yaml`, which is not joined. Until 2b every account has a scrypt hash, so `PUT /account/key` answers 409 `password_upgrade_required` to all; tests seed Argon2id verifiers. Check: `pnpm stack:test-db && pnpm test`; `redocly lint` of both contracts and of `crypto.yaml`; `node tools/contract-subset.mjs`; `pnpm api:bundle` leaves no diff; tests for: `PUT /account/key` of a scrypt account is 409 `password_upgrade_required`, without the right `currentAuthKey` 401; roster race 409 `roster_stale`; an entry with another `prev_hash` refused; roster entry signed by a non-admin refused; incomplete new epoch 409; wrap to a non-member 400; `club_roster` has no `UPDATE` or `DELETE` grant; the last fallback row cannot be deleted; a role loss deletes that scope's wraps and sets `rotate`; the login and invite tests pass unchanged.
    - 2b. **Login with keys** (coder-api, Sonnet). Is R1, so it waits on a branch rebased on `main` and merges only when R1 is the next release: `usernameLoginUntil` passed and the M6.2 store builds live. Pull request 3 lands after it, since the web ships with the server. Owns `auth.ts` (prelogin, `authKey`, the reset mail for scrypt accounts, the username branch removed, invite verifier, reset deletes the `password` row, privacy gate), `compose.yaml` (`PRELOGIN_SECRET`), `api/v2/auth.yaml`, `/auth/prelogin` moved from `crypto-later.yaml` into `crypto.yaml` and `privacy_acceptance_required` in `Problem` (the architect writes these deltas first), `api/v2/openapi.yaml`, tests. Check: as 2a; tests for: prelogin of an unknown e-mail stable and shaped like a known one; `authKey` login on a scrypt account is 401 `invalid_credentials` and sends the reset mail; a username in `login` is 401 `invalid_credentials`; a `reset` deletes the `password` unlock row; an account upgraded by the link can `PUT /account/key`.
3. **Keys in the web** (coder-web, Sonnet; `swiss`). Owns `apps/web/src/crypto/` and the screens: unlock, setup at login, the scrypt upgrade by the mailed link, `prelogin` parameters below the floor refused, recovery sheet (PDF with QR), club setup with the club recovery sheet, roster check (with the own-key check of spec change 7) and admin `todo`, wraps and rotation prompt, escrow switch, the password rule in the client, ADR 0021 decisions 1, 3 and 4; libsodium becomes a lazy-loaded dependency; deletes the Argon2 page of ADR 0018 once the iPhone number is in. Check: `pnpm test` (with `keys.json`), `pnpm build`.
4. **Keys on Android** (coder-android, Sonnet; `swiss`) and 5. **on iOS** (coder-ios, Sonnet; `swiss`). Setup at login, the scrypt upgrade by the mailed link, `prelogin` parameters below the floor refused, unlock (password, passkey PRF where offered, device key), recovery sheet, wraps and roster check with the own-key check; no admin functions (web only). These M6.2 builds keep the old password flow until a device has once seen `prelogin` answer; a follow-up key build removes it, and the second minimum raise points at that build. Android deletes the Argon2 staging screen. Check: `pnpm android:test`, `pnpm ios:test`, each with `keys.json`.
6. **Field vectors** (coder-web, Sonnet). `crypto/vectors/v1/fields.json` and `fields-map.json` (the fixed names of decision 4): envelopes per scope with padding edges 0, 31, 32, 33 and a wrong `ad`, the blind index with the J+S normalisation of spec change 9, a list field, an envelope still valid after a rename. Check as 1.
7. **Fields on the server** (coder-api, Sonnet). Owns `<m+1>`, `<m+2>`, decision 5 (envelope check, two-admin gate, null rule), client ids on create, `/club/reseal` with a field registry (the GeTu packet registers its fields through its plugin), the contract deltas of decision 6 in `core.yaml`, `js.yaml`, `packets/getu/openapi.yaml`, `/club/reseal` moved from `crypto-later.yaml` into `crypto.yaml` and `key_setup_required` in `Problem` (the architect wrote these on 2026-12-22, below; `crypto-later.yaml` keeps `/auth/prelogin` for 2b), tests. Check: as 2, plus: a plaintext write nulls the ciphertext; a ciphertext of the wrong scope or an old epoch is refused; a reseal item changed in between is skipped. §6.4 rule accepted (security, 2026-12-22), members only.
    - Contract. The rules once, in `core.yaml` «Sealed fields»; requests take `Sealed`, responses `NullableSealed` (new in `crypto.yaml`); every property carries `x-data-class` (its column's class; ids, counts and the blind index `structure`). Per table:
        - `training`: `Training.nameCt`; `POST /trainings` `id`, `nameCt`; `PATCH` `nameCt`. `training_group`: `GroupBase.nameCt`, `levelCt`; `POST /trainings/{id}/groups` `id` and both; `PATCH /groups/{id}` both. `facility`: `Facility.nameCt`; create `id`, `nameCt`; patch `nameCt`. `calendar_entry`: `CalendarEntry.labelCt`; create `id`, `labelCt`; patch `labelCt`.
        - `person`: `Person.firstNameCt`, `lastNameCt`, `coachFunctionCt`, `jsNumberCt`; `Participant.firstNameCt`, `lastNameCt`, `jsNumberCt`; `POST /people` and `POST /participants` (new person) `id`, `firstNameCt`, `lastNameCt`; `PATCH /people/{id}` also `coachFunctionCt`, `jsNumberCt`, `jsNumberBidx`; `PATCH /participants/{id}` and `PUT /js/people/{id}/number` `jsNumberCt`, `jsNumberBidx` (409 `js_number_taken` also on the index).
        - `attendance_group`: `AttendanceDay.groups[].rowId`, `presentCt`, `presentCount`; `PUT /attendance/{date}` items `rowId`, `presentCt`, `presentCount`, `recordedAt` as read (409 `list_stale`), the deltas still applied to the plaintext rows until R3, a `presentCount` that differs from them 400, and any list the move rule changes without a `presentCt` nulled. `attendance_leader`: `AttendanceLeader.rowId`, `functionCt`; items `leaderFunctions[]` (`personId`, `rowId`, `functionCt`); a kept leader row keeps its id.
        - `js_course`: `JsCourse`, `JsCourseInput` (with `id`), `JsCoursePatch`: `nameCt`, `ndsNumberCt`, `placeCt`. `js_course_function`: `JsCoursePerson.courseFunctionId`, `courseFunctionCt`; `PUT /js/courses/{id}/functions/{personId}` `id`, `functionCt`. `setting` (`payRates`): `PayRates.id`, `valueCt`, the canonical JSON of the three rates.
        - Packet: `ElementHint.bodyCt`, `ElementHintInput.id` (create only) and `bodyCt`; `ElementList` and `ElementListSummary` `nameCt`, `assigneesCt`, `ElementListInput.id` (create only), `nameCt`, `assigneesCt`; `ElementList.items[].id`, `noteCt` and the same on `ElementListInput.items[]`.
        - Codes: `key_setup_required`; `id_taken` (409 for a client id already used, so a retried create is told apart from a validation error); `js_number_taken`, answered since M4 but missing from `Problem`. `key_epoch_stale` and `list_stale` (a row that exists under another id than the one sent) are reused.
    - Proposed change, spec §6.4 (security reviews it and edits the spec; the contract text of `PUT /club/keys` already says it). Today a wrap of an epoch below the current one answers 409 `key_epoch_stale`, so a member who joins or gains a scope after a rotation cannot open the values not yet re-sealed until the reseal reaches them. Rule: `PUT /club/keys` also accepts a wrap of an older epoch while that epoch still holds ciphertext, read as «its wrap to the club recovery key is still stored» (the reseal deletes every wrap of an epoch once none of its ciphertext is left), to a member entitled now whose account key is the one in the roster, under the signer rule of decision 1. An admin client wraps every older epoch it still holds when it wraps the current one to a member. Safe because an older epoch seals only values written before the rotation and not yet re-sealed, which the reseal would give the same member under the current epoch anyway: G3 is unchanged, a removed member is not entitled and gets nothing, and clients check these wraps like any other (§6.2). Suggested spec text: «A member entitled to a scope receives wraps of every epoch of it that still holds ciphertext, not only the current one; the server accepts a wrap of an older epoch only while that epoch's wrap to the club recovery key is stored.» Rejected: no access until the reseal is done (fields show as errors for days, and a rotation during M6.5 stalls every new coach); the server wrapping keys (it never holds one).
    - Settled 2026-12-23 (was open for pull requests 8 and 11): each `AttendanceDay.groups[]` entry carries `courseFunctions` (`personId`, `rowId`, `functionCt`), the `js_course_function` rows of the active J+S course covering its session; for every new leader row, prefilled or added by hand, the client copies that person's item, else `Person.coachFunctionCt` (`core.yaml`). A prefilled leader's plaintext `function` is the one a save copies.
8. **Fields in the web** (coder-web, Sonnet; `swiss`). Opens and seals every field, opening each ciphertext it built before writing it (spec change 10), writes both; the server computations of decision 6 with the server's golden files; the reseal page for club_admins, which opens older epochs under either signer rule of ADR 0021 decision 1. Check: `pnpm test`, `pnpm build`.
9. **Fields on Android** and 10. **on iOS** (Sonnet). The daily-task fields (plan, calendar, attendance with lists and the move rule, elements), writing both, each ciphertext opened before it is written. Check: `pnpm android:test`, `pnpm ios:test` with `fields.json`.
11. **Contract** (coder-api, Sonnet). Starts after steps 1 to 4 of [«Before the contract release»](#before-the-contract-release). Owns `<m+3>`, `<m+4>`, the plaintext removed from server code and answered empty, the request schemas of its decision 4, the deprecated operations removed, the seed and the CLIs, the migration test (one unsealed value per field makes the start fail and leaves the schema intact). Check: as 2.
12. **Baseline** (coder-api, Sonnet). ADR 0001 decision 1 with its CI comparison.

Privacy items per pull request (privacy review; each names what the pull request must carry, `code/docs/privacy/data-inventory.md` = «inventory», `docs/legal/06-bearbeitungsverzeichnis.md` = «record», metadata list = `code/docs/legal/05` §2 table):

- 0. Spec 0.2: none. The residual risks stay in the threat model; the record's A0 text follows with PR 2.
- 2a. Keys: inventory: replace the class «keys» (not one of the five; ADR 0001 decision 4) by `meta` for `account_key`, `account_unlock`, «wrapped club keys» and `club_escrow`; add rows for `account.pw_salt, pw_ops, pw_mem`, `club_scope`, `club_key_wrap`, `club_roster` (fate: `account_id`, `roles`, keys outlive the account, see below), `club_escrow`. Record: A1 (public keys, wrapped keys, roster), A2 unchanged only if the cascade conflict below is settled, new activity for the club roster and escrow (opt-in; the platform then holds a sealed `crk.sk` and can open the club's data with its escrow key, say so in the record, `02` 4.4 and `05` §3). Legal texts: `05` §2 table (public keys, roster entries, retention), `05` §3 (what we see: roster of members by account id and role; wrapped keys).
- 2b. Login with keys: inventory: `account.password_hash` row: Argon2id verifier of `auth_key`, password rule moves to the clients. Record: A1 (verifier of `auth_key`), A0 (after R1 the edge sees `authKey`, not the password; `authKey` is login-equivalent but gives no `unlock_key`). Legal texts: `05` §2 table (verifier). Logs: `prelogin` and `login` write no e-mail or `authKey` to server logs, and the limiter stores no more than `login_attempt` does today (1 day).
- 3 to 5. Clients: no data change; `swiss` covers the unlock, recovery sheet and escrow texts (the club recovery sheet is the club's, the platform keeps no copy unless escrow is on).
- 7. Fields on the server: inventory rows for every `_ct` column and `id`, `present_count`, `js_number_bidx` as in «Data classes»; the reclassifications of «Reclassified» (`attendance_leader.person_id`, `attendance_driver.person_id`, `js_course_function.person_id`, catalogue columns, and with decision 1 (a) `coach_function` and the function columns); the fates of `attendance` and `setting.value` change to «sealed in `<col>_ct`»; `person.name` and `person.section` get no `_ct` (plaintext until R3: the name is then dropped and derived by the clients, the section dropped with v1). Record: B1 (names sealed, `person.name` dropped at R3), B2 (add: who led and who drove by member id, plaintext), B3 (add: number of people present per group activity, plaintext), B4, B5, B6 (assignee lists sealed). Legal texts: `02` 4.2 and Anhang 3 and `04` template (the plaintext list gains «wer Leitung hatte, wer fuhr (Mitglieds-Nummer), Anzahl Anwesende je Gruppe und Datum»), `05` §3, `code/docs/transparency.md` (plaintext the platform still sees).
- 8 to 10. Clients: none beyond PR 7. `swiss` covers the reseal page text.
- 11. Contract: inventory fates final (plaintext columns dropped; `attendance` table gone). Record and `05` §3: the sentence «bis dahin sehen wir diese Daten» and A0's «Vereinsinhalte erst mit Ende-zu-Ende-Verschlüsselung» change to the present tense; B1 drops the «vorläufig noch im Klartext» clause; A1 drops the server-side name check of the password rule.
- 12. Baseline: none.

Open points the privacy review found (decisions 4 and 5 settle the first two; PR 2b takes the third by keeping stored parameters equal to the defaults):

- `privacy_acceptance.account_id ... ON DELETE CASCADE` deletes the proof when the account goes, but record A2 and `05` §2 promise 3 years after closure. Either the row keeps its `account_id` without a foreign key (pseudonymous after the account row is gone) or the retention text drops to «bis Kontoschliessung».
- `club_roster` and `signer_account_id` outlive accounts (decision 3), with `account_id`, roles and public keys. Needs a stated retention in the record and `05` §2: kept while the club exists, deleted with the club (`02` 11.2, 60 days after contract end); after account deletion the `account_id` is no longer linked to any e-mail. `club_key_wrap` rows of a deleted recipient must go (cascade by `account_id` is not stated in decision 3).
- `prelogin` for a known account answers its stored parameters, an unknown e-mail the defaults; once an account's parameters are raised (decision 2 last line of «Not in this record») the answer tells that the account exists. Keep stored parameters equal to the defaults until a raise route exists, or answer unknown e-mails with a derived value from a small fixed set.

Outside the code repository: `reliability` writes the R1 to R3 runbook steps (`usernameLoginUntil` passed and store builds live before R1, the three minimum raises, the reseal run on production) and decides with Noah whether R3 gets the production drill; the precondition already refuses to drop unsealed data. `PRELOGIN_SECRET` goes to the hosts.

## Before the contract release

Amendment, 2026-12-28, for pull request 11. R3 is the release that runs `<m+3>` and `<m+4>`. Everything below that is marked «now» is additive on R2 and ships before the reseal; everything marked «R3» belongs to pull request 11. Released apps see optional properties they ignore and two 403 answers that become 200.

### Decisions

1. **Coaches read the rule set.** `GET /trainings` and `GET /calendar` open to the role coach, read only (now). Every write and `GET /calendar/affected` stay with head_coach and club_admin. Both hold club words (scope 1, which every coach holds) and structure that a coach already sees in the plan, except archived trainings, which is accepted. Rejected: `Ct` copies of the names in the plan (a second place to reseal and rotate); a separate route for names (the lists exist).
2. **Responses keep their properties, empty.** After R3 a plaintext property with a `Ct`, and every copy of a sealed value, is `""`, 0, `[]`, the constant `leiter` for a required function, null, or absent, by its type (the exact rule is in the contract, core «Sealed fields»; precedent `AuditEntry.actor`, ADR 0012). The generated iOS and Android clients require `name` and would fail to decode an answer without it. The properties are really removed later, after pull request 12, once the minimum versions exclude every build that requires them. Rejected: making `name` optional now (released builds still require it); a v3 (ADR 0014 decision 11); a placeholder text from the server (clients could not tell it from data).
3. **An empty `Me.name` means R3 is live and no name is resolved yet.** Clients take their own name, and that of `Me.actingBy`, from the opened `GET /people` by id. With a club chosen, an empty served name and none of the club's keys on the device, a client shows its existing key notice in place of the club's pages; account, key and platform pages stay reachable. This also keeps a locked device from writing. Where a name is missing for another reason: greet without a name, show the e-mail where the answer has one, else «Ohne Namen». Rejected: a placeholder in every screen; a new flag in `Me`.
4. **Requests.** At R3 the plaintext request properties become optional, are ignored, and are never stored or logged; the `Ct` is the value, and a missing required one is 400 `validation`. The schemas change in pull request 11, not now. Builds made after R3 send the `Ct` only.
5. **People without a name.** A person created by the platform, by the CLI or before two club_admins hold keys cannot have a sealed name (crypto spec §7). `person.first_name_ct`, `last_name_ct` and `coach_function_ct` therefore stay nullable; a null function means `leiter`. `POST /people` accepts a coach without a name at R3; a club_admin adds it once the gate is open. The gate itself stays.
6. **Clearing an attendance entry.** Today only the ids in `removed` say that nobody is left in an entry. New signal: `presentCount: 0` without `presentCt` (now). At R3 the server ignores `added` and `removed`, and refuses an entry that carries ids there with neither `presentCt` nor `presentCount: 0`, so an old build gets an error instead of losing a change.
7. **Printing in the apps.** The app builds the handout as HTML from the list it has already opened, in the layout of `ElementPrint.tsx`, and loads it into the web view it already prints from: text escaped, JavaScript off, no session cookie, pictograms fetched with the app's API client and embedded as `data:` URIs. Rejected: handing keys to the web view (they would enter a web page the server delivers); injecting opened values into the served page (needs JavaScript and a trusted page); a native renderer (a second layout for two platforms).
8. **Platform names.** Where the platform sees a person (`PlatformClub.admins[].name`, `PlatformMember.name`), `name` is the account's e-mail address at R3, as `PlatformAdmin.name` and `Backup.person` are already (ADR 0012 decision 7). `GET /platform/accounts` answers `name` null, and `PlatformFeedback.person` is null. No new property.
9. **Guests in a J+S course.** `GET /js/courses/{id}/people` and `GET /js/course-people` list, besides leaders and members of the course groups, everyone who was once present there. That union needs the plaintext rows and ends at R3. The export preview still names a guest without a J+S number, from the period feed. Rejected: resolving guests in the course list from the period feed (a whole season of lists opened for a rare case).
10. **Operations that end at R3** are marked `deprecated` now: `GET /pay`, `/pay.csv`, `/pay/{personId}`, `/attendance/export`, `/attendance/export/check`, `/js/courses/{id}/export.csv` and `POST /people/js-numbers/import`. No client of this repository calls them.

### State of the known gaps

| Gap | State |
|---|---|
| Embedded names in slots, plan and log, web | done; `apps/web/src/crypto/data.ts` resolves by id. `GET /js/missing-numbers` is out of v2 and replaced by `/js/course-people` |
| Ids in `PlanPreview.skipped[]`, `Clash.groups[]`, `PlanItem` | done in contract and server |
| Coach and `GET /trainings`, `GET /calendar` | decision 1; task api, web |
| `Me.name` | decisions 2 and 3; Android and iOS resolve it, the web does not; task web, Android, iOS |
| Print | decision 7; task Android, iOS |
| `Backup.person` | done (e-mail address) |
| `PlatformFeedback.person` | decision 8; R3 |

### Response properties after R3

«Done» means that every client already reads the replacement. Properties not listed have no plaintext of a sealed field.

| Property | Class | Source after R3 | Status |
|---|---|---|---|
| `Me.name`, `Me.actingBy.name` | personal | `GET /people` by id (decision 3) | Android, iOS done, except the empty case; task web, Android, iOS |
| invite `name` (public) | personal | none; greet without a name | task web |
| `Person`, `Participant`: `firstName`, `lastName`, `jsNumber`, `coachFunction` | personal, js | own `Ct`; `name` is computed from the opened parts | done |
| `PersonRef.name` in slots, absences, feedback, imports, hints, `regularCoaches`, `CoachName.name`, head coaches, acting options | personal | `GET /people` by id | done |
| Group, training, facility, calendar entry: `name`, `level`, `label`, and their copies (`GroupBase`, `TrainingRef`, `FacilityRef`, `Day.calendar`, `BoardEntry.myConflict`, `PlanItem`, `PlanPreview.skipped`, `Clash`, `Tasks`) | club_words | own `Ct`; copies by id | done; for a plain coach decision 1 |
| `AttendanceDay.groups[].presentCt`, `leaders[].function`, `courseFunctions[].function` | personal | own `Ct` | done |
| `AttendanceDay.groups[].members[]` | personal | only active home members; people present from another group come from the opened list and `GET /people` | task web, Android, iOS |
| `AttendanceLeader.function` of a prefilled leader (`rowId` null) | personal | course function, else the person's `coachFunctionCt` | iOS done; task web, Android |
| `AttendanceDay.log[]`: `text`, names | personal | sentence built from ids | done |
| `AttendancePeriod.entries[].presentIds` | personal | new `presentCt` with `rowId` | contract done; task api, web |
| `AttendancePeriod.entries[].leaders[].function` | personal | own `functionCt` | done |
| `Einsatz.function`, `MyEinsaetze.counts` | personal | new `leaderFunctions[]` | contract done; task api, web, Android, iOS |
| `PayLeaders` | personal | own `functionCt` | done |
| `PayRates` numbers | js | `valueCt` | done |
| `JsCourse`: `name`, `ndsNumber`, `place` | js | own `Ct` | done |
| `JsCoursePerson`: `name`, `groups[].name`, `courseFunction` | personal, club_words | by id; `courseFunctionCt` | done |
| `JsCoursePerson.jsNumber` | js | `Person.jsNumberCt` by `personId` | task web |
| `JsCoursePerson.inCourseAs` | personal | `participant` stays; for leaders `courseFunctionCt`, else `coachFunctionCt` | task web |
| `JsExportPreview`: `rows`, `no_number` | js | counted from the period feed | done |
| `JsExportPreview.counts.participants`, `warnings[].groupName` | structure, club_words | counted from the period feed; by `groupId` | task web |
| `ElementList`: `name`, `items[].note`, hint `body` | club_words | own `Ct` | done |
| `ElementList`: `people`, `groups` | personal | ids of `assigneesCt`, names by id | Android, iOS done; task web |
| `ElementDetail.lists[].name` | club_words | the element lists by id | Android, iOS done; task web |
| `Feedback.text`, screenshot | personal | sealed to the platform (ADR 0024) | done |
| `PlatformClub.admins[].name`, `PlatformMember.name`, `GET /platform/accounts` `name`, `PlatformFeedback.person` | personal | decision 8 | R3 |
| `AuditEntry.actor`, `text` | personal | ids | done |

### Server code that reads plaintext

Lines as of commit `53bb33f`, all under `apps/api/src`. «Removed» and «replaced» are pull request 11 unless the row says now.

| Code | What it does | After R3 |
|---|---|---|
| `auth.ts:53,134,462,489`, `gymnasts.ts:14`, `schedule.ts:13,25,36,116`, `rules.ts:28,49`, `board.ts:135`, `js.ts:25,42-47`, `elementLists.ts:17,73,80,81,105`, `elements.ts:238`, `feedback.ts:17`, `attendance.ts:81,353` | select names into answers | empty values of decision 2 |
| `auth.ts:489`, `gymnasts.ts:24`, `rules.ts:28,33,49,91,263,273`, `schedule.ts:27,38,103,113`, `getuGroups.ts:15`, `board.ts:44,135`, `js.ts:57,102,174,248`, `elementLists.ts:80,81` | sort by name or label | position, date, time, then id; clients sort by the opened name |
| `planning.ts:18-24`, `plan.ts:98,150` | names in the plan preview | names dropped, ids stay; the plan itself uses ids only |
| `auth.ts:402` | invite greeting | `""` |
| `auth.ts:424-425` | v1 password rule with the name | removed with v1 |
| `auth.ts:492-521`, `gymnasts.ts:53-113`, `people.ts:15-88` | create and change people, compare old and new names, name lock, log of changed fields | `Ct` only; a sent `Ct` counts as changed; lock and display name removed |
| `people.ts` `removePerson` | keeps a former participant who has attendance rows (foreign key) | the row is deleted; the id stays inside old sealed lists (residual risk below) |
| `clubs.ts:18-29,42-49,73-80`, `platform.ts:20,34,66-74,140-143,183-193` | names of known accounts, member lists | e-mail (decision 8); creating a member needs no name |
| `attendance.ts:30` | «skipped» while no row in `attendance` | `present_count = 0` |
| `attendance.ts:79-101` | members plus people present from elsewhere | active home members only |
| `attendance.ts:114-128` | German log line | `""` |
| `attendance.ts:175-335` | deltas, move rule, count check | `presentCt` and `presentCount`; the client applies the move rule (decision 6 for cleared entries, accepted now) |
| `attendance.ts:286-295` | default function of a new leader row | `leaderFunctions` required for a new row |
| `nds.ts:36-128` `buildAwk`, `buildSheet`; `/attendance/export`, `/attendance/export/check`; the import with `parseTeilnehmende` | NDS files and J+S number import | removed; the web does both |
| `nds.ts:139-172` `buildPeriod` | period feed | gives `rowId` and `presentCt` now; `presentIds` `[]` at R3 |
| `js.ts:37-66` `courseMembers` | leaders, members and guests with function and number | guests end (decision 9); function `leiter`, number null |
| `js.ts:78-125` | export preview, course CSV | `not_recorded` and `no_leader` stay (they use ids); counts 0; CSV removed |
| `js.ts:218-224` | an entry equal to the person's own function is no entry | the client compares and sends DELETE (now: the server answers 400 to a `functionCt` for the own function, and the web sends one); at R3 the server stores what it gets |
| `js.ts:295` | `js_place_missing` | removed with the CSV; the web checks |
| `js.ts:313-322` | `GET /js/missing-numbers` (v1) | removed with v1 |
| `pay.ts:33-151` | pay per person, sums, CSV, rates | removed; `/me/einsaetze` keeps the merge by ids and gives `leaderFunctions` now |
| `elementLists.ts:45-49`, the assignee table and trigger | checks and stores assignees | `assigneesCt` only |
| `sealed.ts:21-37`, `crypto.ts:311,355` | plaintext for the reseal | only old epochs are resealed |
| `sealed.ts` `sealedBody` | a `Ct` needs its plaintext | the `Ct` stands alone |
| `seed.ts`, `seed-cli.ts`, `bootstrap-cli.ts`, `club-cli.ts` | write plaintext rows | seed with fixed development keys and sealed rows; the CLIs create people without names |

Checked and free of sealed values: `reminders.ts`, `mail.ts`, `support.ts`, `contests.ts` and the push code. They use ids, dates, club names (meta) and e-mail addresses.

### Data classes of the new properties

| Property | Class | Column |
|---|---|---|
| `AttendancePeriod.entries[].rowId` | structure | `attendance_group.id` |
| `AttendancePeriod.entries[].presentCt` | personal | `attendance_group.present_ct` |
| `Einsatz.leaderFunctions[].rowId` | structure | `attendance_leader.id` |
| `Einsatz.leaderFunctions[].functionCt` | personal | `attendance_leader.function_ct` |

`AttendancePeriod.entries[].presentIds` changes from structure to personal, the class of the list it copies. No column is added, so there is no migration before `<m+3>`.

### Order

| Step | Ships | Old apps see |
|---|---|---|
| 1 | server and web: decisions 1 and 6, the new properties | extra optional properties; 200 where a coach got 403 |
| 2 | Android and iOS builds with the tasks above | nothing |
| 3 | the minimum versions are raised to the builds of step 2 | 426 |
| 4 | every club reseals until `remaining` is 0 | nothing |
| 5 | R3 (pull request 11), then the baseline (12) | nothing above the minimum |
| 6 | later: the empty properties leave the contract, with one more raise of the minimum | 426 |

R3 covers all clubs of an instance at once: one club that still has plaintext (for example with a single keyed club_admin, whose names cannot be sealed) stops the start. Such a club gets its second admin or is deleted before step 5. The precondition ignores empty strings, as the reseal does.

### Risks of this amendment

- Builds from before R3 above the minimum keep sending plaintext beside the `Ct`; the server discards it, but sees it.
- A coach also reads archived trainings, `coachesNeeded` and calendar entries outside the plan's range.
- The server can no longer check that a move between groups was applied to both lists; a faulty client can list a person twice on one date.

## Spec changes for security (pull request 0)

1. Roster kind `recovery_key` carrying `crk.pk` (decision 3); roster entry signature over `"getu/v1/roster|" || club_id || canonical(entry)`.
2. A wrap to the club recovery key signs 16 zero bytes as `account_id` (§6.2).
3. Standard invites carry no MAC: the server keeps only the token's hash, so no admin client could check one; standard mode is trust on first use (§6.3). Existing members set up keys without an invite, the same way.
4. Escrow signature over `"getu/v1/escrow|" || club_id || BLAKE2b-256(sealed_crk)`; the escrow public key is built into the web client (§7).
5. List fields are canonical JSON of lowercase hyphenated uuids, sorted, without duplicates (§5).
6. Migration from getu (§4.2): by the mailed `reset` link, never by sending the password at login; clients refuse Argon2id parameters below ops 3 and 64 MiB.
7. Each client checks that the roster's current key for its own account is its own key and warns otherwise (§6.3): the only check that catches a key the server put in for a member in standard mode, for an existing member, or as a `key` change.
8. Every wrapped key (`club_key_wrap`, `account_unlock`, the escrow box) starts with the suite byte (§4.1, §6.2, §7; G5).
9. The J+S number is normalised before the blind index as NFKC, then ASCII digits only, leading zeros kept, empty refused (§5.1); `bk_js` is never wrapped to the support key (§9).
10. A client opens each ciphertext it built before it writes it, during the reseal above all (§6.4).

## Decisions for Noah

Noah accepted all five recommendations on 2026-12-22.

1. **Leader functions.** A coach records Leitung, and the saved row copies the leader's function (ADR 0015 decision 4); a coach holds `club` and `people` only. Options: (a) `coach_function` and the function columns stay plaintext `structure`, nothing changes on the server; (b) seal them under `people`, the coach's client copies the function; (c) keep them `js` as the inventory says, coaches cannot copy it, so the snapshot of ADR 0015 decision 4 goes. The spec's `js` list (§3) does not name the function. **Recommended: (b).** Security review: (a) and (b) are both sound. The value is one of `leiter` and `hilfsleiter`, a code like `person.roles` (meta) and the absence kind (structure), so (b) hides one bit at the cost of three sealed columns, two new row ids and the server's `CHECK`; with (a) threat model §7 lists the function. (c) is not needed for confidentiality. With every option the ids of leaders and drivers stay plaintext, like the slots they held.
2. **Escrow and log pruning** (spec §13 question 5, Human todo 2a). **Recommended: escrow state outside the log** (`club_escrow`), so escrow ships with the keys in M6.2 and does not wait for M6.4's grant log. The other answer moves escrow to M6.4.
3. **Default paths only in M6.2.** The printed club recovery sheet without the Shamir option (spec §13 question 4), and standard invites without the verified mode (§13 question 3); both can come with M7 onboarding. **Recommended: yes.** Security review: acceptable only with spec change 7; until verified invites, every key, the second club_admin's included, is trust on first use, and a server that shows each admin a different roster from the start is caught only when admins compare key fingerprints in person.

4. **Proof of acceptance after account deletion.** Keep `privacy_acceptance` without a foreign key for 3 years after closure (record A2 as written), or delete it with the account. **Recommended: no foreign key**, the row holds only an account id, a version and a time.
5. **Roster retention after account deletion.** Keep the club's roster log intact while the club exists (its chain needs every entry) and delete it with the club. **Recommended: yes**, stated in record and `05` §2.

Spec §13 question 1 is settled by ADR 0018; question 2 (split `js`) can wait, since a fourth scope is additive.

## Not in this record

- Support grants, their logs, the anchor, support sessions and feedback sealing: [ADR 0024](0024-support-grants.md).
- Device keys and sealed push (§8): no push needs content.
- Passkey login (ADR 0008 A1): its own auth change; the PRF unlock rows work with any passkey for `getu.club`.
- Verified invites and Shamir: decision for Noah 3.
- A route to raise Argon2id parameters: they are stored per account and raised at the next password change.

## Residual risks (for the threat model)

- Before R1 every login sent the password; a server or edge that kept one can derive `unlock_key` of an account that chooses the same password again at the link, and with it `amk` and the account's club keys, for good.
- M6.2 store builds keep the old password flow on a device that has not yet seen `prelogin` answer, until the second minimum raise: a server can withhold `prelogin` from a fresh install and receive the password. Builds below the minimum are safe only if their first request, before the login screen, meets the 426.
- The edge and the server see the mailed link; whoever uses it first sets the password of a scrypt account and can set up a key, which spec change 7 shows to the member.
- Standard invites and existing members are trust on first use (spec change 3); verified invites wait for M7.
- Between a member's removal and the next club_admin client, writes still use the epoch the member holds.
- The `ad` binds the row id, not the row's plaintext columns.
- A deleted person's id stays inside sealed attendance and assignee lists until a client rewrites them.
- Anyone holding `bk_js` (current and removed js_coaches and admins, the club recovery key, escrow) can recover every J+S number from its index by trying all numbers.
- Plaintext for the platform (threat model §7): who led and who drove each group activity by member id; with decision 1 (a) the leader function; `present_count`.
- Until R3 plaintext is still served: a support grant's scopes and the two-admin gate bind only after R3.
- A session alone can replace or delete passkey and recovery rows (`/account/unlocks` asks no password), so a stolen session can silently retire a recovery sheet.

## Consequences

- The server keeps every rule on ids, codes, times and counts; names, free text, J+S data and who was present become ciphertext. NDS, pay and J+S course people run in the web only.
- Three server releases; old builds meet 426 three times (R1, the key build without the old flow, after M6.3), each time once a newer build is in the stores.
- One generic reseal route serves the one-time encryption and every later rotation.

## Alternatives

- One row per present person with a sealed `person_id`: no uniqueness, and the row count says as much as the list. Rejected for one list per group activity.
- Plaintext `attendance.person_id` like `participation`: contradicts threat model §7 («not who»). Rejected.
- A client-side `name_ct` next to first and last name: a third copy to keep in step. Rejected; clients derive it.
- Re-sealing the existing data through every v2 write route: dozens of routes and history only reachable by date. Rejected for `/club/reseal`.
- A table for the club recovery key: the server could swap the key outside the chain. Rejected for the roster entry.
- Separate API names (`sealed.name`) or a v3: ADR 0014 decision 11 says expand and contract inside v2.
- Keeping the scrypt hash until R3 so old builds log in: every such login would hand the server the password. Rejected for the minimum raise at R1.
- Upgrading a scrypt account with its password at login (`password_upgrade_required`, then `password`): a server that gives that answer for an upgraded account receives the password, hence `unlock_key`, `amk` and every club key of the account, and the code tells a prober which e-mails are not yet upgraded. Rejected for the mailed link.
