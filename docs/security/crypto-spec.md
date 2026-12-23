# getu.club crypto specification, draft 0.3

Status: draft for review by the security agent (decision 14: Claude only) · Date: 2026-12-23 (0.1: 2026-12-03; 0.2: ADR 0020 and 0021; 0.3: ADR 0023) · Owner: security agent, approval: the maintainers

This document is normative for all four clients (web, Android, iOS, server where it stores or checks). "MUST", "SHOULD" as in RFC 2119. Where this spec and an implementation disagree, the spec wins until it is changed by PR.

## 1. Goals and non-goals

Goals:

- G1. The platform operator (the maintainers as platform admins, anyone with the server, its database or its backups) cannot read club words or personal data without a club admin's time-limited, logged grant; every request made under the grant is logged for the club (§9).
- G2. The server can still run every rule that needs ids, codes and times (plan generation, clashes, slot claim and release, the 48-hour rule, reminders, permissions).
- G3. Removing a member or ending a grant stops access to everything written afterwards.
- G4. Each club can recover from lost devices without the platform, if it followed the recovery rules.
- G5. Cryptographic agility: every ciphertext and wrapped key names its suite, so a post-quantum suite can be added later without a migration day. Concretely: every envelope (§5), every `account_unlock.wrapped` (§4.1), every `club_key_wrap.wrapped` (§6.2) and the escrow box (§7) starts with the suite byte; `seal_amk` is named by `account_key.suite`.

Non-goals (accepted, documented in the threat model): hiding metadata (who is a member of which club, when, the shape of the schedule); protection against a malicious web build served by the platform (mitigated, not solved, §10); protection against a club member who leaks what they can read; post-quantum security (descoped by the maintainers, 3 Dec 2026).

## 2. Primitives and library

All clients use **libsodium** (current stable release, pinned; libsodium.js sumo build on web, swift-sodium on iOS, a libsodium binding on Android chosen by spike against §12 vectors). No other crypto library for these operations.

| Use | Primitive | libsodium API |
|---|---|---|
| Symmetric field encryption | XChaCha20-Poly1305-IETF, 256-bit key, 192-bit random nonce | `crypto_aead_xchacha20poly1305_ietf_*` |
| Key wrapping to a public key | X25519 sealed box (X25519 + XSalsa20-Poly1305, ephemeral sender) | `crypto_box_seal` |
| Signatures | Ed25519 | `crypto_sign_detached` |
| Password hashing / key derivation | Argon2id v1.3 | `crypto_pwhash` (`ALG_ARGON2ID13`) |
| Subkey derivation | BLAKE2b-based KDF | `crypto_kdf_derive_from_key` |
| Hashing, MACs, blind indexes | BLAKE2b-256 (keyed for MAC) | `crypto_generichash` |
| Random | OS CSPRNG | `randombytes_buf` |
| Padding | ISO/IEC 7816-4 | `sodium_pad` / `sodium_unpad` |

Suite id `0x01` = exactly this table. A future suite `0x02` adds hybrid X25519 + ML-KEM-768 for wrapping and Ed25519 + ML-DSA-65 for signatures; symmetric parts stay.

## 3. Data classes

Every column and every API property has exactly one class (ADR 0001, `privacy/data-inventory.md`):

| Class | Stored as | Key scope |
|---|---|---|
| `meta` | plaintext | none (platform metadata: account e-mail, club slug, memberships, roles, enabled packets) |
| `structure` | plaintext | none (ids, weekdays, dates, times, resource codes, slot state, absence kind, counts) |
| `club_words` | envelope §5 | `club` |
| `personal` | envelope §5 | `people` |
| `js` | envelope §5 | `js` (J+S numbers, recognitions, pay rates and amounts, NDS course numbers) |

Entitlements: `coach` and `head_coach` get `club` and `people`; `club_admin` gets all three and `bk_js`; a member with the `js_coach` capability gets `js` and `bk_js` (§5.1). The server computes them from `person.roles`. Participant logins are refused from v2 (ADR 0001 decision 8).

## 4. Account keys

### 4.1 Key material

On first setup the client generates:

- `ik_x` X25519 key pair (receives wrapped keys),
- `ik_s` Ed25519 key pair (signs key wraps, roster entries and grants),
- `amk`, the 32-byte account master key.

`ik_x` and `ik_s` secret keys are serialised as `account_secrets = suite || ik_x.sk (32) || ik_s.sk (32)`, `ik_s.sk` as its 32-byte Ed25519 seed (libsodium's 64-byte secret key is rebuilt with `crypto_sign_seed_keypair`), and stored on the server as `seal_amk = nonce (24) || XChaCha20-Poly1305(amk, nonce, account_secrets, ad = "getu/v1/account|" || account_id)`; its suite is `account_key.suite`. The public keys and a self-signature `sig = Ed25519(ik_s.sk, "getu/v1/pk|" || account_id || ik_x.pk || ik_s.pk)` are published in `account_key`.

`amk` itself is never stored in the clear. It is wrapped once per unlock method (`account_unlock` rows):

| Method | Wrap key | Notes |
|---|---|---|
| `password` | `unlock_key` (§4.2) | every account that has a password |
| `passkey` | `crypto_kdf_derive_from_key(32, 1, "getuPRF_", prf_output)` | per passkey credential id, only when PRF is available |
| `recovery` | `crypto_kdf_derive_from_key(32, 1, "getuREC_", recovery_secret)` | printed sheet, §7 |
| `device` | a key held in the Android Keystore or the iOS Secure Enclave, or a non-extractable WebCrypto key in IndexedDB | local convenience unlock, stored on the device only, never on the server |

The `device` wrap never leaves the device, so its format is the platform's (an AES-GCM Keystore key on Android, with `account_id` as associated data, is fine). The wrap key MUST be bound to this device (not exported, not in backups) and MUST be released only after the platform's biometric or device credential check (threat model T9): on Android a Keystore key with user authentication required, on iOS a Keychain item with `.userPresence` and a `…ThisDeviceOnly` accessibility (the access control is enforced by the Secure Enclave; the key itself need not be an enclave key). A build that cannot meet this does not offer the `device` method.

Each wrap is stored as `wrapped = suite (1) || nonce (24) || XChaCha20-Poly1305(wrap_key, nonce, amk, ad = "getu/v1/amk|" || account_id || method || method_id)` (73 bytes for suite 1). `method` is the ASCII method name; `method_id` is the passkey credential id (raw bytes) for `passkey` and empty for `password` and `recovery`. A client refuses a `wrapped` whose suite byte it does not know.

### 4.2 Password derivation

- The server keeps a random 16-byte `pw_salt` per account. `POST /auth/prelogin {email}` returns it with the account's Argon2id parameters; for an unknown e-mail it returns `BLAKE2b-128(key = server_prelogin_secret, email_lowercase)` and the default parameters, so the answer does not reveal whether the account exists. That holds only while every stored salt is 16 uniformly random bytes (no fixed bits, such as the version and variant bits of a uuid) and every stored parameter equals the default: every route that stores a verifier (password change, invite) accepts only the default parameters until a route to raise them exists (ADR 0020), and that route must keep the answer for unknown e-mails indistinguishable.
- Clients MUST refuse `prelogin` parameters below `ops = 3` or `mem = 64 MiB` and derive nothing: a server that lowered them would receive an `auth_key` that is cheaper to guess offline. Clients MAY also refuse parameters above `ops = 12` or `mem = 512 MiB`, so a hostile answer cannot exhaust the device's memory; a route that raises stored parameters keeps them at or below that cap.
- **Normalisation.** Before Argon2id the client MUST normalise the password to Unicode NFKC (UAX #15) and encode it as UTF-8; `password` below means those bytes. No lower-casing, trimming or other mapping. The same applies to every Argon2id input a person types: a new password at change (§4.4) and the export passphrase (§9). NFKC, not NFC: NFC merges only canonical forms (NFC and NFD of «ü»), while NFKC also folds compatibility characters a keyboard, IME or paste may produce on one device and not on another (no-break space U+00A0 and the other Unicode spaces to U+0020, fullwidth Latin, ligatures such as «ﬁ»); a missed fold is not a failed login only, it is a club key that cannot be unwrapped. NFKC also matches the server password rule (ADR 0016 decision 2) and NIST SP 800-63B. Accepted: NFKC merges a few visibly different characters with their plain forms («²» and «2»), a negligible loss of guessing entropy; a code point unassigned in one platform's Unicode version and given a compatibility decomposition in a later one normalises differently across those platforms (Unicode's stability policy fixes every assigned character, such additions are rare). Vector: `pwhash_nfkc` (§12).
- The client computes `root = Argon2id(password, pw_salt, ops = 3, mem = 64 MiB, out = 32)`. Parameters are stored per account (see above on raising them); mobile and web must stay under about 1 s on a mid-range phone (measured in phase 4, documented with the vectors).
- `auth_key = crypto_kdf_derive_from_key(32, 1, "getuAUTH", root)`, sent to the server at login. The server stores `crypto_pwhash_str(auth_key, opslimit = 2, memlimit = 19 MiB (19 922 944 bytes))` and compares with `crypto_pwhash_str_verify`, which reads the parameters from the stored string. The server cost adds little: every offline guess already pays the client's Argon2id; the verifier only keeps a database copy from yielding login keys, and the verify runs synchronously in the API's event loop, so it stays small.
- `unlock_key = crypto_kdf_derive_from_key(32, 2, "getuUNLK", root)`, never leaves the client.
- **Migration from getu**: a client never sends a password to the server, at login or anywhere else, so a server that asks for one learns nothing from a current client. An account that still has a scrypt hash answers an `auth_key` login with 401 `invalid_credentials` (the same answer and time as a wrong key), and the server sends it the `reset` mail. The account sets its password through that link (`acceptInvite` with a verifier: `pw_salt`, parameters, `auth_key`; the old password may be chosen again), which replaces the scrypt hash, and then sets up its account key (§4.1). Passwords sent before this flow (every login until ADR 0020 R1) went through the Cloudflare edge (ADR 0009 decision 2) and the server; the residual is in the threat model.

### 4.3 Passkey PRF

- PRF eval input: `SHA-256("getu.club/prf/v1")`, the same on every platform, so a synced passkey unlocks on every device.
- At enrolment the client checks `getClientExtensionResults().prf.enabled`; if PRF is missing the passkey is login-only and the device falls back to password or device unlock.

### 4.4 Password change and reset

- Change: the client unwraps `amk` with the old `unlock_key` and rewraps with the new one. Data stays readable.
- Reset by e-mail link (login only): the server deletes the `password` unlock row. Only a reset deletes it, never a request of the account itself: the missing row is what allows the account key to be replaced (`PUT /account/key`). The account logs in but cannot unlock until it uses the recovery sheet, another unlock method, or a club admin re-shares the club keys to a **new** account key pair (§6.4). The UI says so before the reset is confirmed.

## 5. Field envelope

```
envelope = suite (1) || scope (1) || epoch (4, big endian) || nonce (24) || ciphertext_with_tag (n + 16)
scope: 0x01 club, 0x02 people, 0x03 js
plaintext = sodium_pad(utf8(value), block)   block = 64 if utf8(value) is over 200 bytes, else 32
ad = "getu/v1/field|" || club_id (16) || table || "|" || row_id (16) || "|" || column || "|" || scope (1) || epoch (4, big endian)
```

- The key is the club's scope key for `epoch` (§6).
- Encoding of `ad`: the literal, `table`, `column` and each `|` are ASCII bytes; `club_id` and `row_id` are the uuid's 16 raw bytes; `scope` and `epoch` are the same bytes as in the envelope header (1 byte; 4 bytes big endian), as in the §6.2 signature.
- Padding: the length is counted in UTF-8 bytes of the value, for every field alike (text and lists): a 200-byte value pads to 224 bytes with block 32, a 201-byte value to 256 with block 64. The reader unpads with block 32 if the padded plaintext is at most 224 bytes, else with 64, and refuses a plaintext that `sodium_unpad` rejects.
- Opening: the client takes the field's scope from the table below (by `table` and `column`, never from the envelope) and refuses, before decrypting, an envelope shorter than 78 bytes, with a suite byte other than `0x01` or with a scope byte other than the field's. It takes `epoch` from the header, decrypts with `ck[scope][epoch]` and the `ad` built from the fixed names and the header's `scope` and `epoch`, then unpads, and for a list checks the list rule below. Any failure shows the field as an error, never a plaintext in its place.
- `ad` binds a ciphertext to its place, so the server cannot move it to another row, column or club without the client noticing on decrypt. `row_id` is the row's `id` (uuid, 16 bytes); the `ad` binds that id, not the row's plaintext columns, so the server can still relabel a row (an attendance list to another date) as it can edit any structure.
- `table` and `column` in `ad` are fixed names per sealed field (ASCII, lowercase, no `|`), set when the field is first sealed and taken from the final table names of ADR 0001 decision 2 (the result of the ADR 0014 move), not the live names. A rename after first sealing keeps them, so existing ciphertexts stay valid; a name is never reused for another field. The v2 baseline, cut later, keeps whatever live names exist then.
- The fixed names are the table below (ADR 0020 decision 4). The `column` in `ad` is the sealed column's name without `_ct`. `crypto/vectors/v1/fields-map.json` carries the same mapping machine-readable (§12); clients and the server's reseal registry load it from there, and the table here is checked against it.

| Scope | `table` | `column` | Sealed column | Value |
|---|---|---|---|---|
| club `0x01` | `training` | `name` | `name_ct` | text |
| club | `training_group` | `name` | `name_ct` | text |
| club | `training_group` | `level` | `level_ct` | text |
| club | `facility` | `name` | `name_ct` | text |
| club | `calendar_entry` | `label` | `label_ct` | text |
| club | `packet_getu_element_hint` | `body` | `body_ct` | text |
| club | `packet_getu_element_list` | `name` | `name_ct` | text |
| club | `packet_getu_element_list_item` | `note` | `note_ct` | text |
| people `0x02` | `person` | `first_name` | `first_name_ct` | text |
| people | `person` | `last_name` | `last_name_ct` | text |
| people | `person` | `coach_function` | `coach_function_ct` | text |
| people | `attendance_group` | `present` | `present_ct` | list of person ids |
| people | `attendance_leader` | `function` | `function_ct` | text |
| people | `js_course_function` | `function` | `function_ct` | text |
| people | `packet_getu_element_list` | `assignees` | `assignees_ct` | `{"groups":[…],"people":[…]}` |
| js `0x03` | `person` | `js_number` | `js_number_ct` | text, plus `js_number_bidx` (§5.1) |
| js | `js_course` | `name` | `name_ct` | text |
| js | `js_course` | `nds_number` | `nds_number_ct` | text |
| js | `js_course` | `place` | `place_ct` | text |
| js | `setting` | `value` | `value_ct` | pay rates `{"fahrt":…,"hilfsleiter":…,"leiter":…}`, only the row with key `payRates` |

- Base64url without padding in JSON (`Sealed` schema, ADR 0002); `bytea` in Postgres.
- Structured values (lists, JSON) are serialised as canonical JSON before padding: RFC 8785, which for the ASCII keys, strings and integers used here means keys sorted, no whitespace. A list of ids is an array of lowercase hyphenated uuid strings, sorted, without duplicates; the assignee object holds two such arrays. The assignee object has exactly the keys `groups` and `people`. The client checks the rule after decrypting and unpadding and treats a list that breaks it as a failed open; it never writes one.
- The pay rates are the object with exactly the keys `fahrt`, `hilfsleiter` and `leiter`, each a JSON integer: the rate in Rappen (CHF × 100), 0 to 10000000, in decimal digits without sign, fraction or exponent. CHF 0.70, 41 and 52.50 are `{"fahrt":70,"hilfsleiter":4100,"leiter":5250}`. Never a number with a fraction, whose JSON spelling differs between Kotlin, Swift and JavaScript; a client converts a two-decimal CHF value by rounding `CHF × 100` to the nearest integer. The client checks this rule like the list rule.
- Until the contract release (ADR 0020 R3) a response carries both the plaintext and its envelope, and a client shows the plaintext where the envelope is null; until then the server can substitute any value. A client seals the value exactly as the server stores it (trimmed where the API trims). Client builds made for the contract release never show a plaintext property of a sealed field, even if a response carries one: a null envelope is no value, and an error where the field is required.

### 5.1 Equality lookups (blind index)

Where the server must enforce uniqueness or match without reading (J+S number unique per club; e-mail stays `meta` and needs none), the client stores `bidx = crypto_generichash(32, normalised_value, key = bk_js)` (BLAKE2b-256, keyed, the 32 bytes stored as is). For the J+S number, `normalised_value` is the value normalised to NFKC, then every character that is not an ASCII digit `0`–`9` removed, leading zeros kept, as ASCII bytes; an empty result gets no index and the client refuses the value. NFKC folds fullwidth, superscript and subscript digits to ASCII digits, so they are kept («1²3» indexes as `123`); decimal digits of other scripts (Arabic-Indic) have no NFKC fold and are removed. `bk_js` is a separate random 32-byte key per club, created with the club and wrapped to entitled members and the club recovery key like a scope key (§6.2, scope id `0x83` = 131, epoch 1), never to the support key (§9), and **never rotated**, so equality survives rotation; it leaks only equality within the club, which the unique index needs anyway. A removed member keeps `bk_js` and could test guessed J+S numbers against indexes they can no longer decrypt; accepted, because the index alone reveals no name.

## 6. Club keys

### 6.1 Scope keys

One random 32-byte key per club, scope and epoch: `ck[scope][epoch]`. Created by the first admin's client when the club is set up, epoch 1.

### 6.2 Wrapping and the roster

- `club_key_wrap (club_id, scope, epoch, account_id, wrapped, signer_account_id, sig)`: `wrapped = suite (1) || crypto_box_seal(ck, ik_x.pk_of_recipient)`, `sig = Ed25519(signer.ik_s.sk, "getu/v1/wrap|" || club_id (16) || scope (1) || epoch (4, big endian) || account_id (16) || BLAKE2b-256(wrapped))`, the hash over the whole `wrapped` with its suite byte.
- A recipient opens a wrap of the current epoch of `club`, `people` or `js` (the epoch it writes with, from `GET /club/keys`) only when its signer is a club admin in the current state of the verified **roster** (§6.3) and the signature verifies under the `ik_s.pk` the roster lists for that account now. A wrap of an epoch below the current one, or of `bk_js`, also opens when the signature verifies under an `ik_s.pk` that an entry of the verified chain listing `club_admin` gave the signer (ADR 0021): a wrap carries no roster position, a departed admin already holds the keys of epochs from before they left, and for a later epoch a planted key opens only rows sealed under it (threat model T22). A wrap of `club`, `people` or `js` at an epoch above the current one, or of such a scope that `GET /club/keys` does not list (no current epoch), opens under the first rule only: it is a current admin's key, and the server reads the epochs and the wraps in two queries, so a rotation can land between them. A wrap of any other scope is refused. A client seals only with the key of the current epoch opened under the first rule, never with the newest epoch it can open, and never below its **epoch floor** (ADR 0023): per club and scope, the highest epoch of a wrap it opened under the first rule, stored on the device and kept across logouts, never lowered, never raised from the epochs `GET /club/keys` lists or from a wrap of the second rule. When the current epoch is below the floor, the client reloads `GET /club/keys` once and then keeps the scope read-only and warns (the reseal included) until a club load shows a current epoch at or above the floor. Nothing rotates by itself: a club_admin in the web uses «Schlüssel erneuern», which creates next epochs one at a time up to its floor; an admin on Android or iOS, which have no admin functions, sees the same warning as every member. A device without a floor (new install, cleared data) trusts the current epoch the server reports, so a server that reports an older one can still make it seal with a key a removed member holds (threat model T7). A wrap of the current epoch that the first rule refuses but whose signature verifies under an `ik_s.pk` of the second rule (an admin who left, lost the role or changed key) is skipped without a warning while its scope is marked for rotation (§6.4); every other refused wrap, at any epoch, keeps the warning.
- The club recovery key (§7) also gets a wrap for every scope and epoch, to the `crk.pk` of the verified roster (§6.3); its row has `account_id` null and its signature takes the first 16 bytes of that `crk.pk` in place of `account_id` (ADR 0023), so the server refuses a wrap to any `crk.pk` but the latest (409 `roster_stale`) and a client can tell which key a wrap is for.

### 6.3 Roster log

`club_roster` is an append-only, hash-chained log of membership facts: `{seq, prev_hash, kind (member_added, role_changed, member_removed, key_changed, recovery_key), account_id, ik_x.pk, ik_s.pk, roles, at}`, each entry signed by an admin, the first entry by the founding admin: `sig = Ed25519(signer.ik_s.sk, "getu/v1/roster|" || club_id (16) || canonical(entry))`, canonical as in §5. `hash = BLAKE2b-256(prev_hash || canonical(entry))`. The entry is a JSON object with the keys `seq` (integer), `prev_hash`, `kind`, `account_id`, `x_pk`, `s_pk` (`ik_x.pk`, `ik_s.pk`), `roles` (array of role codes) and `at` (RFC 3339 UTC, `Z`); binary values are lowercase hex, ids lowercase hyphenated uuids; the first entry's `prev_hash` is 32 zero bytes. An entry of kind `recovery_key` carries `crk.pk` (§7) as its `x_pk`, the nil uuid as `account_id`, `roles` empty and no `s_pk`; the latest such entry in the verified chain is the club recovery key, and a client takes `crk.pk` from nowhere else. An account's current keys and roles are the `x_pk`, `s_pk` and `roles` of its latest entry, whatever its kind (as the server checks below); an account whose latest entry is `member_removed` is not a member. Clients apply the server's rule for the first entry too: the signer's own `member_added` with `club_admin` among its roles, signed with the `s_pk` it lists. Every client verifies the chain from the last head it has seen (stored locally) and refuses to wrap keys to an account public key that is not in the verified roster. A fork or truncation (head not an extension of the stored head) is shown as a security warning to admins.

**Server checks.** The server appends an entry only if it is canonical, its `seq` and `prev_hash` extend the head, and the caller signed it with the `ik_s.pk` that the caller's latest entry lists, with `club_admin` among its roles and not `member_removed`; the first entry must be the caller's own `member_added` with `club_admin` and the caller's account keys. It stores wraps (§6.2) and the escrow box (§7) only under the same signer rule, and a member's wrap of any epoch only to an account whose latest entry is not `member_removed` and lists the account's current `ik_x.pk` (400 for the whole request otherwise): an admin client leaves an account whose key change is still in `todo` out of the wraps until its `key_changed` entry is in the chain. It refuses a `member_added` for an account whose latest entry is not `member_removed`, and a `role_changed` for a removed account or whose `ik_x.pk` or `ik_s.pk` differs from that entry's (400): only `key_changed` changes a key, so the rotation rule of §6.4 cannot be bypassed. Clients refuse anything else anyway; the check keeps one buggy client from appending an entry every client refuses, which the append-only log could never drop.

**Own-key check.** Every client checks that the roster's current key for its own account is its own key (`ik_x.pk` and `ik_s.pk`) and warns the member otherwise. It is the only check that catches a key the server put in for a member in standard mode, for an existing member, or as a `key_changed` entry.

**Join and the residual risk.** When a member accepts an invite, their client generates keys and uploads the public keys; an admin's client adds them to the roster. The server could swap the public key between upload and the admin's signature. Two invite modes:

- *Standard*: the invite link travels in the platform's e-mail. The public keys carry no MAC: the server keeps only the token's hash, so no admin client could check one, and the server that sent the mail knows the token anyway. This mode trusts the server at the moment of joining (trust on first use). Members who existed before key setup set up their keys without an invite, the same way. Any later key change is a signed roster entry that admins see, and the own-key check shows the member a key that is not theirs.
- *Verified* (not before M7 onboarding, ADR 0020 decision for Noah 3): the admin's client creates the invite secret and shows the link or a QR code for the admin to pass on by their own channel; the server never sees the secret (URL fragment). Recommended for admins and J+S coaches. Until it exists, every key, the second club_admin's included, is trust on first use, and admins compare key fingerprints in person to catch a server that shows each a different roster.

### 6.4 Rotation

A new epoch for a scope starts when: a member entitled to it is removed or loses the role; for `club`, `people` and `js`, a club admin is removed, loses the role or changes key, or the club recovery key is replaced (the server marks it when the roster entry lands, ADR 0021); a support grant on it ends; an admin requests it; or a key compromise is suspected. The next admin client that comes online (prompted at login) creates `ck[scope][epoch+1]`, wraps it to every entitled member and the recovery key, and from then on all clients write with the new epoch. The client that appends a roster entry which marks rotation creates the next epochs itself right after it, even where another epoch has appeared since (another admin client may have wrapped that one from a roster read before the entry, to a key the entry replaced); a client that gets 409 `key_epoch_stale` or `roster_stale` reads the roster and `GET /club/keys` again before it retries, with one exception: a `roster_stale` on a wrap to the club recovery key during a replacement of that key (§7), whose own `recovery_key` entry is no longer the latest, stops with the void-sheet message of §7 and rebuilds nothing (ADR 0023). Old rows are re-encrypted by an admin client in batches through `/club/reseal`; when a write leaves no ciphertext of an old epoch, the server deletes every wrap of that epoch, the club recovery key's included, in the same transaction.

A member entitled to a scope receives wraps of every epoch of it that still holds ciphertext, not only the current one: an admin client that wraps the current epoch to a member also wraps every older epoch it holds whose wrap to the club recovery key is still stored. The server accepts a wrap of an epoch below the current one only while that epoch's wrap to the club recovery key is stored, only to a member account entitled to the scope now whose account key is the one in the roster (never to the support key; to the club recovery key only as the replacement of §7), and only under the signer rule of §6.3; recipients check it like any wrap (§6.2). An older epoch seals only values written before the rotation and not yet re-sealed, which the reseal would give the same member under the current epoch; a removed member is not entitled and gets none, so G3 holds.

A client opens every ciphertext it built (same key, same `ad`) before it writes it, and writes nothing if that fails; above all in the reseal, which removes the plaintext or the old epoch: the server cannot check the `ad`. The reseal, the member wraps above and the wraps to a new club recovery key (§7) take an older epoch's key from a wrap opened under either rule of §6.2: once one admin client re-wraps a key with its own signature, other clients cannot tell where it came from, and a narrower rule would leave every epoch that only a former admin wrapped unresealed and away from a new club recovery key for good. A key planted for an older epoch opens only the rows sealed under it, and the reseal moves those into the current epoch (threat model T22).

## 7. Recovery

- Every club needs **two admins with completed key setup** before the server accepts `personal` or `js` ciphertext for it: until two club_admins have an account key and a wrap of the current `people` epoch, it answers 409 `key_setup_required`.
- **Recovery sheet** per account: `recovery_secret` = 32 random bytes, shown once as 13 groups of 4 Crockford base32 characters (the 256 bits and 4 zero bits) plus a 2-character checksum (the first 10 bits of `BLAKE2b-256("getu/v1/recovery-sheet|" || recovery_secret)`), printable as a PDF with a QR code (web client; the native apps show the text and may hand it to the platform's share sheet). It wraps `amk` (§4.1). A reader of a typed sheet ignores case, whitespace and hyphens and reads `O` as `0`, `I` and `L` as `1`.
- **Club recovery key** `crk`: an X25519 key pair per club, published as a roster entry of kind `recovery_key` (§6.3); every scope key epoch and `bk_js` are also wrapped to `crk.pk`. `crk.sk` is kept by the club in one of these forms, chosen at club setup in the web client:
  - printed on the admins' club recovery sheet (default; the only form until M7, ADR 0020 decision for Noah 3), which encodes `crk.sk` (the 32-byte X25519 secret key as `crypto_box_keypair` returns it, not a seed) like the account sheet; a client accepts a typed sheet only when `crypto_scalarmult_base(crk.sk)` equals the roster's `crk.pk`, or
  - split 2-of-3 with Shamir's secret sharing over GF(2^8) between two admins and a trustee the club names (optional, not before M7). Shamir is implemented once, in the web client only, with its own test vectors; there is no libsodium function for it.
- **Platform escrow** (decision 2: opt-in; off by default): after an explicit club decision, a club_admin's client stores `club_escrow (club_id, sealed_crk, signer_account_id, sig)` with `sealed_crk = suite (1) || crypto_box_seal(crk.sk, escrow_pk)` and `sig = Ed25519(signer.ik_s.sk, "getu/v1/escrow|" || club_id (16) || BLAKE2b-256(sealed_crk))`, the signer a club admin in the roster. The escrow state lives in that row, outside every log, so it is not subject to log pruning (§9). `escrow_pk` is built into the web client, never taken from an API response. Turning escrow off (ADR 0021): the platform may have kept the box, so the admin client creates a new `crk` (a new `recovery_key` entry and a new club recovery sheet), wraps every stored epoch of every scope and `bk_js` that it holds to the new `crk.pk`, creates the next epochs of `club`, `people` and `js` (§6.4), and deletes the row last. A row that is still there, with a `recovery_key` entry newer than it, means the switch-off is unfinished, and any admin client continues it. A `recovery_key` entry that replaces an earlier one makes the server mark those three scopes for rotation in the same transaction; from then on a wrap to the club recovery key of an epoch that has one replaces it, with a new `created_at`, if the stored wrap is older than that entry, and is dropped otherwise, so the wrap that marks an older epoch as holding ciphertext (§6.4) is replaced, never deleted. The same steps without the delete replace the club recovery key for any other reason, but only while escrow is off: with escrow on, the client switches it off as above and the club may switch it on again with the new key, so a row older than the latest `recovery_key` entry always means an unfinished switch-off. A client whose `recovery_key` entry is no longer the latest when it starts the wraps (two admins replaced the key at once) stops and tells its admin that its sheet is void; the server refuses a recovery-key wrap to any `crk.pk` but the latest (§6.2), so a late wrap to the void key cannot be stored. Data written before stays readable to the escrow key, and so does `bk_js`, which never rotates.
- A club that loses all admin keys and its recovery material loses its encrypted data; structure (plaintext) remains. This is stated in the terms of use and the processing agreement.

## 8. Devices and push

- Each app installation has an X25519 `device_key`; its public key is registered with the push token.
- A push body that needs content is `crypto_box_seal(json, device_key.pk)` in the data payload; the visible notification is a fixed text («Neue Mitteilung») replaced by the app after decrypting (Android data message, iOS Notification Service Extension). Today's texts (counts only) stay plaintext.

## 9. Support grants

- The platform has a support key pair `sk_support` (X25519 + Ed25519); the private key is kept offline by the maintainers (hardware token or paper) and loaded into the web client only while a support session runs.
- A club admin creates a grant: scopes, duration (default 24 h, max 7 days), reason. The admin's client wraps the current epoch of each chosen scope key to `sk_support.pk` (as in §6.2, suite byte first) and signs the grant; `bk_js` is never wrapped to the support key. The server stores the grant and its end in `club_grant_log` (hash-chained like the roster, readable by every club admin) and the wraps in `club_grant_wrap`, outside the log, so the log stays append-only; it deletes the wraps at expiry.
- At expiry, or when the admin ends the grant, the scopes rotate (§6.4): a key once shown cannot be unseen, so only future writes are protected.
- **Support session.** A support person signs in with their own platform account and opens a session for one grant of one club. The server serves that club's routes to the session only while the grant is active (not expired, not ended), and no other club's routes; every request under it names the grant. Support sessions are read-only: the server refuses every request other than `GET` with 403 `forbidden` before any handler runs, and logs the refusal.
- **Access log.** Every request under a support session, allowed or refused (including every refused non-`GET`), writes one row to `club_support_access_log` in the same transaction as the request; if the row cannot be written, the request fails. Row: `{seq, prev_hash, grant_id, account_id (the support person; the club's log view shows that account's name), at (server time), method, route pattern (e.g. `GET /persons/:personId`), path parameters (the object ids), names of the query parameters, response status, number of rows returned}`. Never logged: request or response bodies, plaintext, ciphertext, query parameter values (they can carry blind-index values or tokens), headers. `hash = BLAKE2b-256(prev_hash || canonical(row))`, chained per club; admin clients keep the last head they saw and show a fork or truncation as a security warning, as in §6.3.
- The table has a `club_id`, RLS with `FORCE ROW LEVEL SECURITY`, and is read through the API by the club's admins only; `getu_app` gets `INSERT, SELECT` only, `UPDATE` and `DELETE` are revoked in its migration, as for every log table (ADR 0003 S1, S2). `club_grant_log` gets the same.
- **Retention.** Each entry of `club_grant_log` and `club_support_access_log` is kept 2 years from its `at`, then deleted; both logs are part of the club export and are deleted with the club if it is deleted earlier. The deletion is a scheduled job run by the owner role, never `getu_app`. Per club and log it deletes only a prefix (every entry with `seq` up to some `n`, all older than 2 years) and, in the same transaction, upserts `club_log_anchor (club_id, log, seq, hash)` with the `seq` and `hash` of the last deleted entry. A pruned chain stays verifiable: the first remaining entry's `prev_hash` must equal the anchor's `hash`, and the API returns the anchor with the log. A client whose stored head is at or after the anchor `seq` verifies as before; a client whose stored head is older can no longer check the pruned part, accepts the anchor as its new start and shows «ältere Einträge gelöscht» (not a fork warning). Residual: a server could hide a fork older than 2 years behind an anchor. The anchor table has the same RLS and grants as the logs. Escrow state is not in these logs (§7), so nothing holds pruning back.
- **What the access log can and cannot show.** It records what the server sees: each API request the support session makes, which object ids it names and how many rows it returned. It cannot see what the support client then decrypts or shows from those rows, nor a second look at data already loaded. It does not cover reads that bypass the API: anyone holding `sk_support.sk` and a copy of the database, a backup or the wraps (A5, A6) can decrypt offline with no log row; and because the server writes the rows, a malicious server can leave one out; the chain only detects changes to rows a client has already seen.
- **Club export**: the web client decrypts the club's data and writes a ZIP (JSON plus CSV per entity); optionally the ZIP is encrypted with a passphrase (Argon2id + XChaCha20-Poly1305, documented format). The platform's own backups hold ciphertext only.

## 10. Web client integrity

The web app is code the platform or the TLS-terminating edge (Cloudflare, ADR 0009 decision 2) serves; a changed build can exfiltrate keys, and the edge can change the build, its SRI hashes, the CSP header and the verify page together. Required mitigations: reproducible build; release digests published in the public repository; Subresource Integrity on all scripts; CSP without inline scripts; libsodium loaded from the same origin with a pinned hash; keys only in memory or wrapped in IndexedDB; a "verify this build" page. Native apps remain the stronger path for daily use; against the edge only native apps and digests checked out of band hold.

- **Digest.** `build.json` in the build output lists the SHA-256 (hex) of every file of the output except itself, by path relative to the output root. The bundle digest is SHA-256 over the lines `<file sha256>  <path>\n` (two spaces), sorted by the byte order of the UTF-8 path. Shell equivalent, in the output root: `find . -type f ! -name build.json | sed 's|^\./||' | LC_ALL=C sort | while read f; do printf '%s  %s\n' "$(shasum -a 256 "$f" | cut -d' ' -f1)" "$f"; done | shasum -a 256`.
- **Reproducible.** The digest depends on the commit and on the build inputs `APP_ENV`, `APP_VERSION` and `PUBLIC_URL`; production builds with `APP_VERSION` set to the release tag. The release digest MUST come from the same build recipe as the production image (the web `Dockerfile`), and the production deploy MUST compare the served `/build.json` digest with the release digest and stop on a mismatch, so that the published value is one users can actually meet.
- **Published.** For each release tag, CI builds from the tag and attaches `build.json` to the GitHub release of the public repository, with the digest in the notes; the repository uses immutable releases, and the attached `build.json` is the authority (notes stay editable). github.com is outside the getu.club edge and host, so this is out of band against A9 and A10. It is not against A5, who controls both the repository and the server; against A5 (and a compromised CI, A7) what holds is that anyone can rebuild the public tag and get the same digest.
- **SRI.** Every `<script>`, stylesheet and `modulepreload` link in `index.html` carries `integrity` (sha384). Every JavaScript chunk that `index.html` does not name (dynamic `import()`, e.g. libsodium) gets a `<link rel="modulepreload" integrity>` in `index.html`, so the import reuses the verified module; this needs modulepreload with integrity (Chrome 66, Firefox 115, Safari 17), and older browsers load such chunks unverified. An inline import map would carry integrity for `import()` too, but the CSP forbids inline scripts.
- **CSP** (set by the proxy): `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`, styles and images as the UI needs, no other origin. HTML-rewriting edge features (script injection, e-mail obfuscation, Rocket Loader) stay off; they would change the digest and the CSP blocks them.
- **Verify page** (`/build-pruefen`). It hashes the files the server serves to its own requests and compares them with the `build.json` served alongside. It runs inside the code it checks and comes from the same server and edge, so a modified build can show any value there, including the published one; it detects only partial or accidental changes (a stale cache, a half-finished deploy) and MUST say so. It MUST NOT tell users that comparing its value with the release protects them. The check that holds against A9 and A10 is the digest computed outside the browser (the shell line above, over files fetched with a tool of one's own, with the file list taken from the release's `build.json`, never from the server's) compared with the release; it covers only what was served to that request.

## 11. Review and assurance (decision 14)

No outside cryptographer or audit firm reviews this spec (maintainers, 3 Dec 2026). Assurance comes from: (a) this spec being public; (b) a review by the security agent in a fresh session against spec and vectors, findings published under `docs/security/reviews/`; (c) cross-platform test vectors (§12) in CI on all four platforms; (d) using only libsodium high-level APIs, no custom primitives except Shamir (§7), which gets its own vectors and a property test (any 2 of 3 shares reconstruct, 1 share reveals nothing distinguishable from random in a statistical test). The residual risk of no independent human review is recorded in the threat model.

## 12. Test vectors

`crypto/vectors/v1/*.json` in the public repository, generated by a reference script with fixed keys and nonces (a test-only nonce hook, compiled out of release builds), covering: §4.2 derivations for three passwords and the NFKC step (one password as NFC, NFD and with compatibility characters, one hash), §4.1 `seal_amk` and one wrap per unlock method, §5 envelopes for each scope including padding edges (0, 31, 32, 33 bytes, and 200 and 201 bytes at the block switch), wrong-AD failures, refusals before opening (unknown suite, scope byte not the field's) and after it (padding, a list that breaks the list rule) and a list field, §5.1 blind index with the J+S normalisation, §6.2 wrap and signature, also to the recovery key, §6.3 a five-entry roster with a `recovery_key` entry and a fork case, §7 recovery sheet encoding and checksum, the escrow signature and Shamir splits, §8 sealed push, §9 a grant and a three-entry access-log chain with a truncation case and a pruned chain with its anchor, the §5 fixed-name mapping with an envelope that stays valid after a rename. Every client test suite loads the same files.

## 13. Open questions for the security review

1. Argon2id memory of 64 MiB on low-end Android in a WebView or Custom Tab: measure; lower bound 32 MiB.
2. Whether `js` should be split further (pay vs. J+S numbers) so a J+S coach without the pay task does not read pay.
3. Settled (ADR 0020 decision for Noah 3): standard invites only until M7, with the own-key check (§6.3); verified invites come with M7 onboarding, and whether they become the default for everyone is decided then.
4. Settled for now (ADR 0020 decision for Noah 3): no Shamir before M7, so the club recovery sheet is the only form; the implementation source is decided with M7.
5. Settled (ADR 0020 decision for Noah 2): escrow state lives outside the log, in `club_escrow` (§7).
6. Settled (ADR 0021): wraps signed by an admin who is removed, demoted or re-keyed are not re-signed. A current-epoch wrap needs a current admin, an older epoch's or `bk_js`'s an admin of the verified chain (§6.2); the server marks `club`, `people` and `js` for rotation when such a roster entry lands (§6.4).
7. Settled (ADR 0023): a client never seals below the highest epoch it has opened from a current admin (§6.2), and a recovery-key wrap signs the first 16 bytes of `crk.pk` (§6.2). A device that never saw the newer epoch stays open to T7; a signed rotation entry in the roster would close that and is not planned for v1.
