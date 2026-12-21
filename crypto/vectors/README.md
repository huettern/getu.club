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

## Regenerate

```sh
pnpm --filter @getu/crypto-vectors generate   # writes v1/primitives.json
pnpm --filter @getu/crypto-vectors test       # fails unless the committed file matches the generator byte for byte
```

The generator is `generate.mjs` (`libsodium-wrappers-sumo`, pinned exactly). It checks every case back with `node:assert`.

## Argon2id timing

Median of five warm runs at `ops 3`, 32 bytes out, per memory size, measured with the harnesses of ADR 0018 section 4. The decision rule is there too.

| Device | SoC | RAM | Client | libsodium or browser | 64 MiB cold ms | 64 MiB median ms | 64 MiB max ms | 32 MiB cold ms | 32 MiB median ms | 32 MiB max ms | Failures |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Google Pixel 6 | Tensor | 7.4 GiB | Android app (staging 0.1.91-eb894f7) | libsodium 1.0.20 | 169 | 154 | 154 | 74 | 73 | 74 | none |
| Google Pixel 6 | Tensor | 7.4 GiB (browser: unknown) | Firefox 162, Android 17 | libsodium-wrappers-sumo (1.0.22, WebAssembly) | 298 | 200 | 202 | 100 | 99 | 100 | none |
