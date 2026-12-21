# getu.club crypto specification, draft 0.1

Status: draft for review by the security agent (decision 14: Claude only) · Date: 2026-12-03 · Owner: security agent, approval: the maintainers

This document is normative for all four clients (web, Android, iOS, server where it stores or checks). "MUST", "SHOULD" as in RFC 2119. Where this spec and an implementation disagree, the spec wins until it is changed by PR.

## 1. Goals and non-goals

Goals:

- G1. The platform operator (the maintainers as platform admins, anyone with the server, its database or its backups) cannot read club words or personal data without a club admin's time-limited, logged grant; every request made under the grant is logged for the club (§9).
- G2. The server can still run every rule that needs ids, codes and times (plan generation, clashes, slot claim and release, the 48-hour rule, reminders, permissions).
- G3. Removing a member or ending a grant stops access to everything written afterwards.
- G4. Each club can recover from lost devices without the platform, if it followed the recovery rules.
- G5. Cryptographic agility: every ciphertext and wrapped key names its suite, so a post-quantum suite can be added later without a migration day.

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

Entitlements: `coach` and `head_coach` get `club` and `people`; `club_admin` gets all three; a member with the `js_coach` capability gets `js`. Participant logins are refused from v2 (ADR 0001 decision 8).

## 4. Account keys

### 4.1 Key material

On first setup the client generates:

- `ik_x` X25519 key pair (receives wrapped keys),
- `ik_s` Ed25519 key pair (signs key wraps, roster entries and grants),
- `amk`, the 32-byte account master key.

`ik_x` and `ik_s` secret keys are serialised as `account_secrets = suite || ik_x.sk || ik_s.sk` and stored on the server as `seal_amk = XChaCha20-Poly1305(amk, nonce, account_secrets, ad = "getu/v1/account|" || account_id)`. The public keys and a self-signature `sig = Ed25519(ik_s.sk, "getu/v1/pk|" || account_id || ik_x.pk || ik_s.pk)` are published in `account_key`.

`amk` itself is never stored in the clear. It is wrapped once per unlock method (`account_unlock` rows):

| Method | Wrap key | Notes |
|---|---|---|
| `password` | `unlock_key` (§4.2) | every account that has a password |
| `passkey` | `crypto_kdf_derive_from_key(32, 1, "getuPRF_", prf_output)` | per passkey credential id, only when PRF is available |
| `recovery` | `crypto_kdf_derive_from_key(32, 1, "getuREC_", recovery_secret)` | printed sheet, §7 |
| `device` | a key held in the Android Keystore or the iOS Secure Enclave, or a non-extractable WebCrypto key in IndexedDB | local convenience unlock, stored on the device only, never on the server |

Each wrap is `XChaCha20-Poly1305(wrap_key, nonce, amk, ad = "getu/v1/amk|" || account_id || method || method_id)`.

### 4.2 Password derivation

- The server keeps a random 16-byte `pw_salt` per account. `POST /auth/prelogin {email}` returns it; for an unknown e-mail it returns `BLAKE2b-128(key = server_prelogin_secret, email_lowercase)`, so the answer does not reveal whether the account exists.
- **Normalisation.** Before Argon2id the client MUST normalise the password to Unicode NFKC (UAX #15) and encode it as UTF-8; `password` below means those bytes. No lower-casing, trimming or other mapping. The same applies to every Argon2id input a person types: a new password at change (§4.4) and the export passphrase (§9). NFKC, not NFC: NFC merges only canonical forms (NFC and NFD of «ü»), while NFKC also folds compatibility characters a keyboard, IME or paste may produce on one device and not on another (no-break space U+00A0 and the other Unicode spaces to U+0020, fullwidth Latin, ligatures such as «ﬁ»); a missed fold is not a failed login only, it is a club key that cannot be unwrapped. NFKC also matches the server password rule (ADR 0016 decision 2) and NIST SP 800-63B. Accepted: NFKC merges a few visibly different characters with their plain forms («²» and «2»), a negligible loss of guessing entropy; a code point unassigned in one platform's Unicode version and given a compatibility decomposition in a later one normalises differently across those platforms (Unicode's stability policy fixes every assigned character, such additions are rare). Vector: `pwhash_nfkc` (§12).
- The client computes `root = Argon2id(password, pw_salt, ops = 3, mem = 64 MiB, out = 32)`. Parameters are stored per account and can be raised; mobile and web must stay under about 1 s on a mid-range phone (measured in phase 4, documented with the vectors).
- `auth_key = crypto_kdf_derive_from_key(32, 1, "getuAUTH", root)`, sent to the server at login. The server stores `crypto_pwhash_str(auth_key)` (its own Argon2id with server parameters) and compares with `crypto_pwhash_str_verify`.
- `unlock_key = crypto_kdf_derive_from_key(32, 2, "getuUNLK", root)`, never leaves the client.
- **Migration from getu**: an existing account logs in once with the old scrypt flow over TLS. TLS ends at the Cloudflare edge (ADR 0009 decision 2), so the edge sees that password. The server checks scrypt against the password as sent (not normalised, ADR 0016); the client derives `root` from the NFKC form and then registers `pw_salt`, `auth_key` verifier and the `password` unlock row in the same request, and the scrypt hash is deleted.

### 4.3 Passkey PRF

- PRF eval input: `SHA-256("getu.club/prf/v1")`, the same on every platform, so a synced passkey unlocks on every device.
- At enrolment the client checks `getClientExtensionResults().prf.enabled`; if PRF is missing the passkey is login-only and the device falls back to password or device unlock.

### 4.4 Password change and reset

- Change: the client unwraps `amk` with the old `unlock_key` and rewraps with the new one. Data stays readable.
- Reset by e-mail link (login only): the server deletes the `password` unlock row. The account logs in but cannot unlock until it uses the recovery sheet, another unlock method, or a club admin re-shares the club keys to a **new** account key pair (§6.4). The UI says so before the reset is confirmed.

## 5. Field envelope

```
envelope = suite (1) || scope (1) || epoch (4, big endian) || nonce (24) || ciphertext_with_tag (n + 16)
scope: 0x01 club, 0x02 people, 0x03 js
plaintext = sodium_pad(utf8(value), block = 32)  (64 for free text over 200 bytes)
ad = "getu/v1/field|" || club_id (16) || table || "|" || row_id (16) || "|" || column || "|" || scope || epoch
```

- The key is the club's scope key for `epoch` (§6).
- `ad` binds a ciphertext to its place, so the server cannot move it to another row, column or club without the client noticing on decrypt.
- `table` and `column` in `ad` are fixed names per sealed field (ASCII, lowercase, no `|`), set when the field is first sealed and taken from the final table names of ADR 0001 decision 2 (the result of the ADR 0014 move), not the live names. A rename after first sealing keeps them, so existing ciphertexts stay valid; a name is never reused for another field. The v2 baseline, cut later, keeps whatever live names exist then.
- The fixed names are a table in this section, added with the first sealed column (none is sealed yet). `crypto/vectors/v1/` carries the same mapping machine-readable (§12); clients load it from there, and the table here is checked against it.
- Base64url without padding in JSON (`Sealed` schema, ADR 0002); `bytea` in Postgres.
- Structured values (lists, JSON) are serialised as canonical JSON (sorted keys, no spaces) before padding.

### 5.1 Equality lookups (blind index)

Where the server must enforce uniqueness or match without reading (J+S number unique per club; e-mail stays `meta` and needs none), the client stores `bidx = BLAKE2b-256(key = bk_js, normalised_value)`. `bk_js` is a separate random 32-byte key per club, created with the club and wrapped to entitled members like a scope key (§6.2, scope id 0x83), but **never rotated**, so equality survives rotation; it leaks only equality within the club, which the unique index needs anyway. A removed member keeps `bk_js` and could test guessed J+S numbers against indexes they can no longer decrypt; accepted, because the index alone reveals no name.

## 6. Club keys

### 6.1 Scope keys

One random 32-byte key per club, scope and epoch: `ck[scope][epoch]`. Created by the first admin's client when the club is set up, epoch 1.

### 6.2 Wrapping and the roster

- `club_key_wrap (club_id, scope, epoch, account_id, wrapped, signer_account_id, sig)`: `wrapped = crypto_box_seal(ck, ik_x.pk_of_recipient)`, `sig = Ed25519(signer.ik_s.sk, "getu/v1/wrap|" || club_id || scope || epoch || account_id || BLAKE2b(wrapped))`.
- A recipient decrypts only wraps signed by an account that is a club admin in the **roster** (§6.3) at that time.
- The club recovery key (§7) also gets a wrap for every scope and epoch.

### 6.3 Roster log

`club_roster` is an append-only, hash-chained log of membership facts: `{seq, prev_hash, kind (member_added, role_changed, member_removed, key_changed), account_id, ik_x.pk, ik_s.pk, roles, at}`, each entry signed by an admin, the first entry by the founding admin. `hash = BLAKE2b-256(prev_hash || canonical(entry))`. Every client verifies the chain from the last head it has seen (stored locally) and refuses to wrap keys to an account public key that is not in the verified roster. A fork or truncation (head not an extension of the stored head) is shown as a security warning to admins.

**Join and the residual risk.** When a member accepts an invite, their client generates keys and uploads the public keys; an admin's client adds them to the roster. The server could swap the public key between upload and the admin's signature. Two invite modes:

- *Standard*: the invite link travels in the platform's e-mail. The invitee's client MACs its public keys with the invite secret from the link; the admin's client checks the MAC. Because the server sent the mail, it knows the secret; this mode trusts the server at the moment of joining (trust on first use). Any later key change is a signed roster entry that admins see.
- *Verified*: the admin's client creates the invite secret and shows the link or a QR code for the admin to pass on by their own channel; the server never sees the secret (URL fragment). Recommended for admins and J+S coaches.

### 6.4 Rotation

A new epoch for a scope starts when: a member entitled to it is removed or loses the role; a support grant on it ends; an admin requests it; or a key compromise is suspected. The next admin client that comes online (prompted at login) creates `ck[scope][epoch+1]`, wraps it to every entitled member and the recovery key, and from then on all clients write with the new epoch. Old rows are re-encrypted in the background by an admin client in batches; when none remains, wraps of old epochs are deleted.

## 7. Recovery

- Every club needs **two admins with completed key setup** before the server accepts `personal` or `js` data for it (enforced on the server by counting roster admins with keys).
- **Recovery sheet** per account: `recovery_secret` = 32 random bytes, shown once as 13 groups of 4 Crockford base32 characters plus a 2-character checksum, printable as a PDF with a QR code. It wraps `amk` (§4.1).
- **Club recovery key** `crk`: an X25519 key pair per club; every scope key epoch is also wrapped to `crk.pk`. `crk.sk` is kept by the club in one of these forms, chosen at club setup in the web client:
  - printed on the admins' club recovery sheet (default), or
  - split 2-of-3 with Shamir's secret sharing over GF(2^8) between two admins and a trustee the club names (optional). Shamir is implemented once, in the web client only, with its own test vectors; there is no libsodium function for it.
- **Platform escrow** (decision 2: opt-in): `crk.sk` sealed to the platform escrow public key, after an explicit club decision recorded in the club's grant log. Off by default.
- A club that loses all admin keys and its recovery material loses its encrypted data; structure (plaintext) remains. This is stated in the terms of use and the processing agreement.

## 8. Devices and push

- Each app installation has an X25519 `device_key`; its public key is registered with the push token.
- A push body that needs content is `crypto_box_seal(json, device_key.pk)` in the data payload; the visible notification is a fixed text («Neue Mitteilung») replaced by the app after decrypting (Android data message, iOS Notification Service Extension). Today's texts (counts only) stay plaintext.

## 9. Support grants

- The platform has a support key pair `sk_support` (X25519 + Ed25519); the private key is kept offline by the maintainers (hardware token or paper) and loaded into the web client only while a support session runs.
- A club admin creates a grant: scopes, duration (default 24 h, max 7 days), reason. The admin's client wraps the current epoch of each chosen scope key to `sk_support.pk` and signs the grant. The server stores the grant and its end in `club_grant_log` (hash-chained like the roster, readable by every club admin) and the wraps in `club_grant_wrap`, outside the log, so the log stays append-only; it deletes the wraps at expiry.
- At expiry, or when the admin ends the grant, the scopes rotate (§6.4): a key once shown cannot be unseen, so only future writes are protected.
- **Support session.** A support person signs in with their own platform account and opens a session for one grant of one club. The server serves that club's routes to the session only while the grant is active (not expired, not ended), and no other club's routes; every request under it names the grant. Support sessions are read-only: the server refuses every request other than `GET` with 403 `forbidden` before any handler runs, and logs the refusal.
- **Access log.** Every request under a support session, allowed or refused (including every refused non-`GET`), writes one row to `club_support_access_log` in the same transaction as the request; if the row cannot be written, the request fails. Row: `{seq, prev_hash, grant_id, account_id (the support person; the club's log view shows that account's name), at (server time), method, route pattern (e.g. `GET /persons/:personId`), path parameters (the object ids), names of the query parameters, response status, number of rows returned}`. Never logged: request or response bodies, plaintext, ciphertext, query parameter values (they can carry blind-index values or tokens), headers. `hash = BLAKE2b-256(prev_hash || canonical(row))`, chained per club; admin clients keep the last head they saw and show a fork or truncation as a security warning, as in §6.3.
- The table has a `club_id`, RLS with `FORCE ROW LEVEL SECURITY`, and is read through the API by the club's admins only; `getu_app` gets `INSERT, SELECT` only, `UPDATE` and `DELETE` are revoked in its migration, as for every log table (ADR 0003 S1, S2). `club_grant_log` gets the same.
- **Retention.** Each entry of `club_grant_log` and `club_support_access_log` is kept 2 years from its `at`, then deleted; both logs are part of the club export and are deleted with the club if it is deleted earlier. The deletion is a scheduled job run by the owner role, never `getu_app`. Per club and log it deletes only a prefix (every entry with `seq` up to some `n`, all older than 2 years) and, in the same transaction, upserts `club_log_anchor (club_id, log, seq, hash)` with the `seq` and `hash` of the last deleted entry. A pruned chain stays verifiable: the first remaining entry's `prev_hash` must equal the anchor's `hash`, and the API returns the anchor with the log. A client whose stored head is at or after the anchor `seq` verifies as before; a client whose stored head is older can no longer check the pruned part, accepts the anchor as its new start and shows «ältere Einträge gelöscht» (not a fork warning). Residual: a server could hide a fork older than 2 years behind an anchor. The anchor table has the same RLS and grants as the logs. Pruning stops before an entry that records an escrow decision still in force (§7), so the prefix waits behind it (open question 5).
- **What the access log can and cannot show.** It records what the server sees: each API request the support session makes, which object ids it names and how many rows it returned. It cannot see what the support client then decrypts or shows from those rows, nor a second look at data already loaded. It does not cover reads that bypass the API: anyone holding `sk_support.sk` and a copy of the database, a backup or the wraps (A5, A6) can decrypt offline with no log row; and because the server writes the rows, a malicious server can leave one out; the chain only detects changes to rows a client has already seen.
- **Club export**: the web client decrypts the club's data and writes a ZIP (JSON plus CSV per entity); optionally the ZIP is encrypted with a passphrase (Argon2id + XChaCha20-Poly1305, documented format). The platform's own backups hold ciphertext only.

## 10. Web client integrity

The web app is code the platform or the TLS-terminating edge (Cloudflare, ADR 0009 decision 2) serves; a changed build can exfiltrate keys, and the edge can change the build, its SRI hashes, the CSP header and the verify page together. Required mitigations: reproducible build; release digests published in the public repository; Subresource Integrity on all scripts; CSP without inline scripts; libsodium loaded from the same origin with a pinned hash; keys only in memory or wrapped in IndexedDB; a "verify this build" page that shows the running bundle's digest. Native apps remain the stronger path for daily use; against the edge only native apps and digests checked out of band hold.

## 11. Review and assurance (decision 14)

No outside cryptographer or audit firm reviews this spec (maintainers, 3 Dec 2026). Assurance comes from: (a) this spec being public; (b) a review by the security agent in a fresh session against spec and vectors, findings published under `docs/security/reviews/`; (c) cross-platform test vectors (§12) in CI on all four platforms; (d) using only libsodium high-level APIs, no custom primitives except Shamir (§7), which gets its own vectors and a property test (any 2 of 3 shares reconstruct, 1 share reveals nothing distinguishable from random in a statistical test). The residual risk of no independent human review is recorded in the threat model.

## 12. Test vectors

`crypto/vectors/v1/*.json` in the public repository, generated by a reference script with fixed keys and nonces (a test-only nonce hook, compiled out of release builds), covering: §4.2 derivations for three passwords and the NFKC step (one password as NFC, NFD and with compatibility characters, one hash), §4.1 wraps, §5 envelopes for each scope including padding edges (0, 31, 32, 33 bytes) and wrong-AD failures, §5.1 blind index, §6.2 wrap and signature, §6.3 a five-entry roster with a fork case, §7 recovery sheet encoding and Shamir splits, §8 sealed push, §9 a grant and a three-entry access-log chain with a truncation case and a pruned chain with its anchor, the §5 fixed-name mapping with an envelope that stays valid after a rename. Every client test suite loads the same files.

## 13. Open questions for the security review

1. Argon2id memory of 64 MiB on low-end Android in a WebView or Custom Tab: measure; lower bound 32 MiB.
2. Whether `js` should be split further (pay vs. J+S numbers) so a J+S coach without the pay task does not read pay.
3. Whether the standard invite (§6.3) is acceptable for coaches, or verified invites should be the default for everyone.
4. Shamir implementation source: write from the paper with vectors, or vendor a small audited JS library (licence must be AGPL-compatible).
5. Escrow decisions in `club_grant_log` (§7) outlive the 2-year retention while escrow stays on, and block pruning behind them: restate the decision as a fresh entry every 2 years, or keep escrow state outside the log.
