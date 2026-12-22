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
- `club_key_wrap`: `wrapped = suite || crypto_box_seal(ck)`, `sig` over `"getu/v1/wrap|" || club_id || scope (1 byte, stored as an integer: 0x02 people, 0x83 bk_js) || epoch (u32 big endian) || account_id || BLAKE2b-256(wrapped)`; `wrap_recovery_key` has `account_id: null` and the signature takes 16 zero bytes; `wrap_member` is sealed to the member's key of roster entry 5.
- `club_roster`: five entries, each `entry` (the object), `canonical` (sorted keys, no spaces, UTF-8), `sig` over `"getu/v1/roster|" || club_id || canonical`, `hash = BLAKE2b-256(prev_hash || canonical)`; `prev_hash` of entry 1 is 32 zero bytes. Entry 2 is kind `recovery_key` (`x_pk` = `crk.pk`, zero uuid). `fork` is a second entry 5 on head 4 (flat entry, `fails`); a client holding `head` must refuse it.
- `recovery_sheet`: 52 Crockford base32 characters of the 32-byte secret (4 zero pad bits) in groups of 4, then 2 checksum characters (first 10 bits of BLAKE2b-256(`"getu/v1/recovery-sheet|" || secret`)). `sheet_typed` decodes (lower case, spaces, `l`, `o`) to `normalised`; `sheet_bad_checksum` fails.
- Negative cases (`"fails": true`): a `club_key_wrap` with `epoch`, `scope` or `account_id` changed under the same `sig`; one signed by a coach (valid signature, signer not a club_admin); one with suite byte 0x02; an `account_unlock` with suite byte 0x02 and the password wrap offered as `recovery`; `seal_amk` opened with another account's `ad`; roster `fork` and `entry_6_by_coach`; `escrow_wrong_club`; `sheet_bad_checksum` and `sheet_nonzero_pad` (the last character holds 1 data bit and 4 pad bits, which must be zero).
- `escrow` (`test_escrow_pk` is a test key): `sealed_crk = suite || crypto_box_seal(crk.sk)` to the escrow key, `sig` over `"getu/v1/escrow|" || club_id || BLAKE2b-256(sealed_crk)`.

The spec wins; a vector that disagrees with it is a bug in the generator.

## Regenerate

```sh
pnpm --filter @getu/crypto-vectors generate   # writes v1/primitives.json and v1/keys.json
pnpm --filter @getu/crypto-vectors test       # fails unless the committed files match the generator byte for byte
```

The generator is `generate.mjs` (`libsodium-wrappers-sumo`, pinned exactly). It checks every case back with `node:assert`.

## Argon2id timing

Median of five warm runs at `ops 3`, 32 bytes out, per memory size, measured with the harnesses of ADR 0018 section 4. The decision rule is there too.

| Device | SoC | RAM | Client | libsodium or browser | 64 MiB cold ms | 64 MiB median ms | 64 MiB max ms | 32 MiB cold ms | 32 MiB median ms | 32 MiB max ms | Failures |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Google Pixel 6 | Tensor | 7.4 GiB | Android app (staging 0.1.91-eb894f7) | libsodium 1.0.20 | 169 | 154 | 154 | 74 | 73 | 74 | none |
| Google Pixel 6 | Tensor | 7.4 GiB (browser: unknown) | Firefox 162, Android 17 | libsodium-wrappers-sumo (1.0.22, WebAssembly) | 298 | 200 | 202 | 100 | 99 | 100 | none |
