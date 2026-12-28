# Crypto test vectors

Shared test vectors for the crypto spec (`docs/security/crypto-spec.md`, §12). Every client loads the same files; the design is in [ADR 0018](../../docs/adr/0018-libsodium-spike.md).

## Format

`v1/primitives.json` holds the suite `0x01` primitives of spec §2:

- Top level: `suite`, `libsodium` (the `sodium_version_string()` of the generator), `generator`, then one array of cases per primitive (`aead_xchacha20poly1305_ietf`, `box_seal`, `sign_ed25519`, `pwhash_argon2id13`, `kdf_blake2b`, `generichash_blake2b`, `pad_iso7816`), plus `pwhash_nfkc` for the password normalisation of spec §4.2.
- `pwhash_nfkc`: `password` is the text as typed, `password_utf8` its bytes, `normalised_utf8` the UTF-8 of its NFKC form. The client checks both byte strings, then runs Argon2id on `normalised_utf8`; all cases give the same `hash`.
- Each case has a `name`. All bytes are lowercase hex. Passwords and the KDF `context` are also JSON strings; nothing else is text.
- A case with `"fails": true` must be rejected by the client (wrong AD, invalid padding).
- `ad` and `key` are `null` where the case has none.
- Every input is derived from the case name with BLAKE2b (`getu/vectors/v1|<case>|<field>`); the file holds no randomness.
- A sealed box is built from its definition with a fixed ephemeral key pair, so the file is reproducible; each client also seals a box itself and opens it again.

## `v1/keys.json`

Keys, wraps, roster and recovery (spec §4.1, §4.2, §6.2, §6.3, §7; [ADR 0020](../../docs/adr/0020-encryption-schema.md)). Same conventions as above: hex everywhere, inputs derived from case names, no randomness and no date; a `"fails": true` case must be rejected. Every key here is public and test-only; no build may contain one. Sections:

- `password_derivation`: three passwords (and the NFD and compatibility forms of the second, `same_as`) to `root`, `auth_key`, `unlock_key` (Argon2id ops 3, 64 MiB, input the NFKC UTF-8 bytes).
- `account_key`, `seal_amk`: key pairs from seeds; `ik_s` secret is the 32-byte seed. `account_secrets = suite || ik_x.sk || ik_s seed` (65 bytes), `seal_amk = nonce(24) || XChaCha20-Poly1305(amk, account_secrets, ad)`, `ad = "getu/v1/account|" || account_id`. `sig` signs `"getu/v1/pk|" || account_id || ik_x.pk || ik_s.pk`.
- `account_unlock`: one `amk` wrap per method (`password`, `passkey`, `recovery`); `wrapped = suite || nonce || ciphertext`, `ad = "getu/v1/amk|" || account_id || method || method_id` (`method` ASCII, `method_id` the credential id for `passkey`, empty for `password` and `recovery`).
- `club_key_wrap`: `wrapped = suite || crypto_box_seal(ck)`, `sig` over `"getu/v1/wrap|" || club_id || scope (1 byte, stored as an integer: 0x02 people, 0x83 bk_js) || epoch (u32 big endian) || signed_id || BLAKE2b-256(wrapped)`, `signed_id` (hex, 16 bytes) is `account_id` for an account wrap and `crk.pk[0..16]` for `wrap_recovery_key` (`account_id: null`, [ADR 0023](../../docs/adr/0023-epoch-floor.md)); `wrap_recovery_zero_signed` signs 16 zero bytes and fails; `wrap_member` is sealed to the member's key of roster entry 5.
- `crk_s`: the signing half of the club recovery key (spec §7): `seed = crypto_kdf_derive_from_key(32, 1, "getuCRK_", crk_sk)`, `s_pk` of its `crypto_sign_seed_keypair`.
- `club_roster`: five entries, each `entry` (the object), `canonical` (sorted keys, no spaces, UTF-8), `sig` over `"getu/v1/roster|" || club_id || canonical`, `hash = BLAKE2b-256(prev_hash || canonical)`; `prev_hash` of entry 1 is 32 zero bytes. Entry 2 is kind `recovery_key` (`x_pk` = `crk.pk`, `s_pk` = `crk_s.s_pk`, zero uuid). `fork` is a second entry 5 on head 4 (flat entry, `fails`); a client holding `head` must refuse it. `cases` are chains of their own from a founder (`founder_two_roles`, `role_changed_new_keys`, `sheet_release`: a `key_changed` signed by `crk_s`, then an entry signed with the released key; `old_recovery_key`: a `recovery_key` entry of the old form, without `s_pk`, then one with it and a release): `entries`, `head`, and `own`, a list of `{account_id, x_pk, s_pk, own}` where `own` says whether those keys are the account's current ones after replay (own-key check). `refused` is a list of `{name, entries, fails}`: full chains from a founder whose last entry must be refused (spec §6.3).
- `club_key_wrap_signer` ([ADR 0021](../../docs/adr/0021-departing-admin.md)): a chain of its own (`entries`, `head`): founder, a second admin, a coach, then the second admin loses `club_admin` and changes key. Each case is a wrap to the coach with `scope`, `epoch`, `current_epoch` of its scope (2; scope 131 has 1, equal to its epoch), `signer_account_id` and `opens` (a `"fails": true` case is refused): the former admin's wrap of an older epoch and of scope 131 (epoch equal to current) opens; of the current epoch, of an epoch above it, signed with the key it got after the demotion (also for scope 131), and one signed by the coach are refused; the founder's current-epoch wrap opens. Also: a current admin's wrap of an epoch above the current one opens (first rule only); `current_epoch` 0 means `GET /club/keys` does not list the scope, and the founder's wrap of it opens (first rule); scope 4 is refused. `skip_warning` is true only where a client skips the wrap without the «not from an admin» warning: the former admin's current-epoch wrap (first rule refuses, the signature verifies under a key the signer held as admin).
- `recovery_sheet`: 52 Crockford base32 characters of the 32-byte secret (4 zero pad bits) in groups of 4, then 2 checksum characters (first 10 bits of BLAKE2b-256(`"getu/v1/recovery-sheet|" || secret`)). `sheet_typed` decodes (lower case, spaces, `l`, `o`) to `normalised`; `sheet_bad_checksum` fails.
- Negative cases (`"fails": true`): a `club_key_wrap` with `epoch`, `scope` or `account_id` changed under the same `sig`; one signed by a coach (valid signature, signer not a club_admin); one with suite byte 0x02; an `account_unlock` with suite byte 0x02 and the password wrap offered as `recovery`; `seal_amk` opened with another account's `ad`; roster `fork`, `entry_6_by_coach` and `refused`; `escrow_wrong_club`; `sheet_bad_checksum` and `sheet_nonzero_pad` (the last character holds 1 data bit and 4 pad bits, which must be zero).
- `escrow` (`test_escrow_pk` is a test key): `sealed_crk = suite || crypto_box_seal(crk.sk)` to the escrow key, `sig` over `"getu/v1/escrow|" || club_id || BLAKE2b-256(sealed_crk)`.

The spec wins; a vector that disagrees with it is a bug in the generator.

## `v1/support.json`

Support grants and their logs (spec §9, [ADR 0024](../../docs/adr/0024-support-grants.md)). Same conventions as `keys.json`; the keys of the admin, the second admin and the club are those of `keys.json`, and the support and feedback key pairs are test-only. Canonical JSON here sorts keys at every depth (a grant sits inside its log entry), no spaces, UTF-8 (the reason holds an umlaut). Sections:

- `grant`: `{grant_id, scopes, until, reason, support_pk}`, `canonical` (hex), `sig = Ed25519(admin.ik_s.sk, "getu/v1/grant|" || club_id || canonical)`. `grant_wrong_reason` and `grant_wrong_until` (a field changed under the same `sig`) and `grant_wrong_signer` (`signer_pk` is another key) fail.
- `grant_wrap`: `wrapped = 0x01 || crypto_box_seal(ck, support_pk)` (81 bytes), `sig` over `"getu/v1/grant-wrap|" || club_id || grant_id (16) || scope (1) || epoch (u32 BE) || BLAKE2b-256(wrapped)`; the support client opens it with `support_x_sk`. Failing: `epoch`, `scope` or `grant_id` changed under the same `sig`; `grant_wrap_as_member_wrap` (`member_context_message` is the §6.2 member-wrap message for the same wrap; `sig` must not verify over it); `grant_wrap_scope_131_refused` (valid signature, scope 131 is never wrapped).
- `grant_log` and `access_log`: `entries` (five rows each: `entry`, `canonical`, `hash = BLAKE2b-256(prev_hash || canonical)`, first `prev_hash` 32 zero bytes). Grant log entries are `grant` (with the nested signed `grant` and its `sig`) and `end` (`account_id` null for an expiry); access log entries carry `account_name`, `route` (matched pattern), `params`, sorted `query` names, `status`, `rows` (including a refused `POST` with status 403). `pruned`: the same log after deleting entries 1 and 2: `anchor {seq, hash}` (the last deleted entry) and the remaining `entries`, whose first `prev_hash` equals `anchor.hash`; `anchor_wrong_hash` fails. `fork` is a second entry 4 on head 3 (`fails`); a client holding head 4 must refuse it.
- `feedback` (ADR 0024 decision 5): `sealed = 0x01 || crypto_box_seal(plaintext, feedback_pk)` (`plaintext` + 49 bytes), for a text (`text` is the string) and a screenshot (`type` plaintext, `plaintext` the image bytes). `feedback_wrong_key` fails.

## `v1/fields.json` and `v1/fields-map.json`

Sealed fields (spec §5, §5.1; [ADR 0020](../../docs/adr/0020-encryption-schema.md) decision 4). Same conventions as `keys.json`. `fields-map.json` is the fixed `table` and `column` of every sealed field (`fields[]`: `scope` 1 club, 2 people, 3 js; `table`, `column`, `sealed_column` = `column` + `_ct`, `value` kind, `bidx_column` for the J+S number, `only_key` for `setting`); its order and names are those of the spec §5 table, which the web test compares. `fields.json` sections:

- `envelope` and `rename`: `envelope = suite(1) || scope || epoch(4, BE) || nonce(24) || XChaCha20-Poly1305(pad(value, block), ad)`, `ad = "getu/v1/field|" || club_id || table || "|" || row_id || "|" || column || "|" || scope (1 byte) || epoch (4 bytes, BE)`; `ad` is given as hex and is built from `club_id`, `table`, `row_id`, `column`, `ad_scope`, `ad_epoch`. `value` is the text, `block` 64 for a value over 200 UTF-8 bytes, else 32 (a reader picks it from the padded length: over 224 bytes, 64). Padding edges 0, 31, 32, 33 bytes at club and js scope, 200 and 201 bytes at the block switch, a people case with epoch 258, and `env_ad_*` cases with `"fails": true`: the envelope of `env_ad_ok` offered with another row, column, table, club, scope or epoch in its `ad`. `rename_fixed_names` opens, `rename_live_names` (the live names of a renamed table) fails.
- `blind_index`: `bidx = BLAKE2b-256(key = bk_js, digits)`, `digits` = NFKC, then every character outside ASCII `0`-`9` removed, leading zeros kept. `bidx_empty` and `bidx_no_digits` fail (no index, value refused).
- `list`: list fields as envelopes (`value` is the plaintext JSON). `list_present`, `list_present_empty`, `list_assignees` are canonical; `list_bad_*` open fine but break the rule (unsorted, duplicate, uppercase, no hyphens, whitespace, assignee keys in the wrong order) and have `"fails": true, "fails_after_open": true`: the client refuses them after opening.
- `refuse`: every client refuses these. `refuse_suite_2` (suite byte 2) and `refuse_scope_not_field` (scope byte 3 in the people field `person.first_name`) have `"refuse_before_open": true`: refused from the header, before decrypting. `refuse_no_padding` opens (its raw `plaintext` is given) but `sodium_unpad` rejects it: `"fails_after_open": true`.

## Regenerate

```sh
pnpm --filter @getu/crypto-vectors generate   # writes v1/primitives.json, keys.json, support.json, fields.json and fields-map.json
pnpm --filter @getu/crypto-vectors test       # fails unless the committed files match the generator byte for byte
```

The generator is `generate.mjs` (`libsodium-wrappers-sumo`, pinned exactly). It checks every case back with `node:assert`.

## Argon2id timing

Median of five warm runs at `ops 3`, 32 bytes out, per memory size, measured with the harnesses of ADR 0018 section 4. The decision rule is there too.

| Device | SoC | RAM | Client | libsodium or browser | 64 MiB cold ms | 64 MiB median ms | 64 MiB max ms | 32 MiB cold ms | 32 MiB median ms | 32 MiB max ms | Failures |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Google Pixel 6 | Tensor | 7.4 GiB | Android app (staging 0.1.91-eb894f7) | libsodium 1.0.20 | 169 | 154 | 154 | 74 | 73 | 74 | none |
| Google Pixel 6 | Tensor | 7.4 GiB (browser: unknown) | Firefox 162, Android 17 | libsodium-wrappers-sumo (1.0.22, WebAssembly) | 298 | 200 | 202 | 100 | 99 | 100 | none |
