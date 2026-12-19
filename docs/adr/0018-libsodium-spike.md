# ADR 0018: libsodium spike, shared primitive vectors and Argon2id timing

Status: proposed · Date: 2026-12-19 · Deciders: the maintainers · Noah approved starting the spike · Reviews needed: security (crypto), reviewer

## Context

- The crypto spec (`docs/security/crypto-spec.md`) fixes libsodium for every client (§2), the Argon2id parameters `ops = 3, mem = 64 MiB` with 32 MiB as the lower bound (§4.2, §13 question 1) and shared test vectors under `crypto/vectors/v1/` (§12).
- Two choices are still open:
    - the Android binding (§2; ADR 0005 decision 4 names ionspin or Lazysodium);
    - whether Argon2id at 64 MiB stays under about 1 s on a mid-range phone (§4.2).
- This spike settles both. It is not the crypto design (account keys, `account_key`, `_ct` columns): no schema, no contract and no user-facing change, and no user release carries any of it.
- Argon2id parameters are stored per account (§4.2), not per client: the same password must give the same `root` on every client. So the slowest client the account uses (the web app in a mid-range phone's browser, WebAssembly) bounds them, not the native apps.

## Decision

### 1. Primitive vectors

- One file, `crypto/vectors/v1/primitives.json`, suite `0x01` primitives only (§2 table). The §12 vectors for derivations, envelopes, roster, grants and the rest come with the crypto design and land beside it in `crypto/vectors/v1/`.
- Contents, each case with a `name`:

| Key | Cases | Each client checks |
|---|---|---|
| `aead_xchacha20poly1305_ietf` | empty plaintext with AD; 33 bytes with AD; 33 bytes without AD (`ad` null); one `wrong_ad` case (`fails: true`) | encrypt with the given key and nonce gives `ciphertext`; decrypt gives `plaintext`; decrypt with `wrong_ad` fails |
| `box_seal` | two messages (0 and 40 bytes) to one recipient key pair made from a seed | seed gives the public key; `crypto_box_seal_open` gives the plaintext; a box sealed by the client itself to that key opens again (round trip); opening with a second key pair fails |
| `sign_ed25519` | two messages (0 and 64 bytes), key pair from a seed | seed gives the public key; detached signature equals `signature`; verify passes; verify of the message with its first byte flipped fails |
| `pwhash_argon2id13` | three passwords (`correct horse`, `Grüezi Turnhalle 🤸` with a precomposed `ü`, empty) at `ops 3, mem 67108864`; the first again at `mem 33554432`; one fixed 16-byte salt; 32 bytes out | the UTF-8 bytes of `password` equal `password_utf8`; `crypto_pwhash` gives `hash` |
| `kdf_blake2b` | 32-byte key; subkey 1 with context `getuAUTH`; subkey 2 with `getuUNLK`; 32 bytes out | `crypto_kdf_derive_from_key` gives `subkey` |
| `generichash_blake2b` | unkeyed 32 bytes of `""` and of `abc`; keyed (32-byte key) 32 bytes; keyed 16 bytes (the §4.2 prelogin shape) | `crypto_generichash` gives `hash` |
| `pad_iso7816` | block 32, lengths 0, 31, 32, 33 (padded 32, 32, 64, 64 bytes); one invalid block of 32 zero bytes (`fails: true`) | `sodium_pad` gives `padded`; `sodium_unpad` gives the input back; unpad of the invalid block fails |

- Format:
    - JSON, top level `{ "suite": 1, "libsodium": "<sodium_version_string() of the generator>", "generator": "crypto/vectors/generate.mjs", <key>: [cases] }`.
    - All bytes as lowercase hex. Passwords and the KDF context also as JSON strings; nothing else is text.
    - Hex instead of the API's base64url: the file is read by humans in diffs, and every platform decodes hex (libsodium.js `from_hex`, Kotlin `hexToByteArray()`, a three-line Swift helper).
- Every input is derived, not typed: `crypto_generichash(len, "getu/vectors/v1|" + case name + "|" + field)`. No randomness anywhere.
- `crypto_box_seal` is random (ephemeral key). The generator builds the sealed box by its definition with an ephemeral key pair from a fixed seed: `epk || crypto_box_easy(m, nonce = BLAKE2b-192(epk || pk), pk, esk)`, and asserts that `crypto_box_seal_open` opens it. So the file stays reproducible, and the round trip in each client covers the real `crypto_box_seal`. Checked by the architect with libsodium.js 0.8.4.
- Reference generator: `crypto/vectors/generate.mjs`, Node, `libsodium-wrappers-sumo` pinned exactly at `0.8.4` (libsodium 1.0.22). After writing each case it checks it back (opens, verifies, unpads) with plain `node:assert`; that is its self-test.
- `crypto/` becomes a pnpm workspace package (`crypto/package.json`, name `@getu/crypto-vectors`, private):
    - `pnpm --filter @getu/crypto-vectors generate` writes the file (`JSON.stringify(v, null, 2) + "\n"`);
    - its `test` script runs `node vectors/generate.mjs --check`: it regenerates in memory and fails with a diff hint unless the committed file matches byte for byte, including the `libsodium` version line.
- `pnpm test` (`pnpm -r test`) therefore checks the file on every machine and in the CI `api-web` job, which already runs for any change under `crypto/`.
- CI: the `android` and `ios` path filters in `.github/workflows/ci.yml` get `crypto/`, so a vector change runs all clients.
- `crypto/vectors/README.md` describes the format, how to regenerate and the timing results (§4 below).

### 2. Libraries, pinned

| Client | Library and pin | libsodium inside | Licence (read from) | With AGPL-3.0 |
|---|---|---|---|---|
| Reference, web | `libsodium-wrappers-sumo@0.8.4` (+ `libsodium-sumo@0.8.4` via the lockfile) | 1.0.22 (`sodium_version_string()`) | ISC (npm metadata and `LICENSE` in the tarball) | compatible |
| iOS | `swift-sodium` 0.12.0 (SPM, `exactVersion`, released 2026-11-23), product `Sodium` (and its `Clibsodium` for the fixed-nonce encrypt) | 1.0.22 (`Clibsodium.xcframework` `version.h`) | ISC (`LICENSE` at the tag) | compatible |
| Android | `com.ionspin.kotlin:multiplatform-crypto-libsodium-bindings` 0.9.6 (released 2026-11-12, Kotlin 2.4.21 like ours) | 1.0.20 in the Android `.so`, 1.0.22 in the `-jvm` jar (strings in the binaries) | Apache-2.0 (POM and `LICENSE`); deps JNA 5.18.1 (Apache-2.0 or LGPL-2.1-or-later, POM), `com.goterl:resource-loader` 2.0.2 (MIT, POM) | compatible (Apache-2.0 into AGPL-3.0; JNA taken under Apache-2.0) |

Android candidates compared:

| | ionspin 0.9.6 | Lazysodium (`lazysodium-android`/`-java`) 5.2.0 | libsodium-jni 2.0.2 |
|---|---|---|---|
| Last release | 2026-11-12, repo active in December 2026 | 2025-05-30, no release since | 2019 |
| Licence | Apache-2.0 | MPL-2.0 | GPL-3.0 |
| Native size (`arm64-v8a`) | 280 KB `.so`, 127 KB classes | 333 KB `.so`, 96 KB classes | not checked |
| 16 KB page alignment (Play, Android 15+) | yes, all four ABIs | yes, all four ABIs | not checked |
| API coverage of the §2 table | all: JNA interface binds `crypto_aead_xchacha20poly1305_ietf_*`, `crypto_box_seal(_open)`, `crypto_box_seed_keypair`, `crypto_sign_detached`, `crypto_sign_seed_keypair`, `crypto_pwhash`, `crypto_kdf_derive_from_key`, `crypto_generichash`, `sodium_pad`/`sodium_unpad` | not checked in detail | not checked |
| JVM unit tests | a `-jvm` artifact with the same classes and desktop libsodium (macOS universal, Linux x86-64 and arm64) | `lazysodium-java` uses another entry class (`SodiumJava` instead of `SodiumAndroid`) and the same packages, so test code differs from app code | none |

- **Pick: ionspin 0.9.6.** Maintained, Apache-2.0, smallest native library, full coverage, and the JVM tests run the very Kotlin classes the app will run.
- **Rule: never call ionspin's `PasswordHash` String APIs** (`pwhash`, `str`, `strVerify`, `strNeedsRehash`). In 0.9.6 they pass `String.length` (UTF-16 units) as the byte length, so any non-ASCII password hashes wrong (the vector `pwhash_umlaut_emoji_64` failed on it).
- Calling `sodiumJna.crypto_pwhash` directly still passes a `String`, which JNA encodes with `jna.encoding` (the locale default), not UTF-8: under `LANG=C` the test failed and libsodium read past the buffer. The spike sets `jna.encoding=UTF-8` and checks it before the first call; that is a spike workaround only.
- **Rule for the real code:** the password reaches native code as a UTF-8 `ByteArray` with its byte length, through our own small JNA interface with `byte[] passwd` (which also lets us `sodium_memzero` it), never as a `String`. A vector with a non-ASCII password stays in every vector file: wrapper bugs like these are what the shared vectors exist to catch.
- The spike confirmed the pick (see «Spike results»); the Lazysodium fallback was not needed.

### 3. Where each test lives, and what each proves

Smallest footprint: no release build of any client carries libsodium after this spike.

| Client | Test and harness | Dependency scope | Runs in | Proves |
|---|---|---|---|---|
| Reference | `crypto/vectors/generate.mjs --check` | devDependency of `@getu/crypto-vectors` | `pnpm test` | the file is exactly what the pinned reference produces |
| Web | `apps/web/src/crypto/vectors.test.ts` (vitest, Node), reads the file with `node:fs` | devDependency of `@getu/web`; not imported by the app, so the production bundle is unchanged | `pnpm test` | the test harness, round trip and failure cases with the same JS/WASM build the browser loads. It is the same library as the reference, so it cannot catch a libsodium.js bug; the native clients can |
| Android, JVM | `apps/android/app/src/test/java/ch/getu/app/crypto/VectorsTest.kt`, plain JUnit 4 (no Robolectric), file on the test classpath via `sourceSets["test"].resources.directories.add(".../crypto/vectors/v1")` | `testImplementation` of the `-jvm` artifact and JNA 5.18.1 (needed at compile time) | `pnpm android:test` | the ionspin Kotlin/JNA API and our use of it, over desktop libsodium 1.0.22. Not the Android `.so` |
| Android, device | the staging-only Argon2id screen (§4) also runs the `pwhash_argon2id13` cases and shows pass or fail | `stagingImplementation` of the root coordinate (resolves to the Android artifact) and the JNA 5.18.1 `aar` | Noah's phone via `pnpm android:staging` | the Android `.so` loads on a real arm64 phone and computes Argon2id (and its BLAKE2b) correctly. The other primitives run the same `.so` through the same classes as the JVM test |
| iOS | `apps/ios/GeTuTests/Logic/CryptoVectorsTests.swift`, file as a test-bundle resource (`{ path: ../../crypto/vectors/v1/primitives.json, buildPhase: resources }`) | package `swift-sodium` on the `GeTuTests` target only | `pnpm ios:test` | swift-sodium and the simulator slice of `Clibsodium` 1.0.22. The device slice is the same source built for another architecture |

- swift-sodium's XChaCha20 encrypt always draws its own nonce, so the iOS test calls `crypto_aead_xchacha20poly1305_ietf_encrypt` from `Clibsodium` for the fixed-nonce case and uses `Sodium` for everything else.
- The libsodium versions differ (1.0.20 in the Android `.so`, 1.0.22 elsewhere). The outputs of these primitives are fixed by their specifications; the device check shows it for Argon2id, and for the other primitives it rests on that. The version string is printed on the device screen and recorded.
- M6.3 moves each library to a real dependency (`dependencies`, `implementation`, the app target).

### 4. Argon2id timing on a phone

An agent cannot measure a phone; Noah does, with two small harnesses that ship in no user build.

- **Android, staging-only screen.**
    - `apps/android/app/src/staging/AndroidManifest.xml` declares `Argon2Activity` with its own launcher entry «Argon2 messen», so it appears only in the «GeTu Test» app.
    - `apps/android/app/src/staging/java/ch/getu/app/Argon2Activity.kt` (Compose, one screen) runs on `Dispatchers.Default` after a «Messen» button, reads the vectors from assets (`sourceSets["staging"].assets.directories.add(".../crypto/vectors/v1")`).
    - Noah installs it with `pnpm android:staging "Argon2 messen: Icon «Argon2 messen» öffnen, Messen tippen, Ergebnis kopieren und schicken"`.
- **Web, dev-server-only page** (covers the WebAssembly path, which bounds the parameters, and Safari on an iPhone, so iOS gets a number now).
    - `apps/web/argon2.html` with `apps/web/argon2Bench.ts` next to it, outside `src/` (the web Docker image copies only `src/`). Vite builds only `index.html`, so the page is served by the dev server and never lands in `dist/`.
    - Noah runs `pnpm --filter @getu/web dev --host` and opens `http://<Mac on the LAN>:5173/argon2.html` on the phone, in Chrome (Android) and in Safari (iPhone). `--host` exposes the dev server (source, `/@fs`, the `/api` proxy) to the LAN: trusted network only, stop it afterwards.
- **Both run the same protocol**: Argon2id `ops 3`, 32 bytes out, fixed salt, at 64 MiB and at 32 MiB, each one cold run (the first Argon2id after start, timed before anything else) and five warm runs, then the `pwhash_argon2id13` vectors (pass or fail). Both show the result as one text block with a «Kopieren» button.
- **What is recorded**, per device and client:
    - device: maker, model, SoC (`Build.SOC_MODEL` on Android 12+), OS version, total RAM (`ActivityManager.MemoryInfo.totalMem`; `navigator.deviceMemory` on the web where present), CPU cores;
    - build: app version name (with the commit), libsodium version, or the browser user agent;
    - per memory size: cold ms, median ms, max ms of the five warm runs, and any failure (out of memory, tab reload).
- **Where results go**: a table in `crypto/vectors/README.md` («Argon2id timing»), added by the coordinator from Noah's pasted block. This is the «documented with the vectors» of §4.2.
- **How the numbers decide**:
    - if the web on the mid-range phone has a median of 1 s or less at 64 MiB, §4.2 stays;
    - if not but 32 MiB is, `security` proposes the spec change (32 MiB with more passes, or 32 MiB alone);
    - if 32 MiB is too slow too, it goes back to Noah and `security`, since 32 MiB is the floor.
- The native iOS number waits for `pnpm ios:staging` (Apple account). The browser on the same iPhone is the slower path, so it is the bound that matters.
- Both harnesses are spike code: the first M6.3 change deletes them (or turns the Android screen into the real unlock code).

## Spike results (2026-12-19)

- Web: 23 vector tests pass in `pnpm test`; `dist/` holds no libsodium.
- Android: `pnpm android:test` passes once the test calls `crypto_pwhash` through `sodiumJna` (decision 2 rule); the `-jvm` artifact resolves on the unit-test classpath; JNA is needed at compile time, in test and staging only; release and debug runtime classpaths hold neither ionspin nor JNA.
- iOS: 7 of 7 vector tests pass in `pnpm ios:test`; `Sodium` is on `GeTuTests` only.
- Still open: the device run on Noah's phone (Android `.so` vectors and timing) and the web timing page on the phones.

## Gates before the real crypto code (M6.3)

1. **libsodium version.** ionspin 0.9.6 ships libsodium 1.0.20 in its Android `.so` (all ABIs); spec §2 asks for the current stable release, pinned. 1.0.21 fixed CVE-2025-69277 (`crypto_core_ed25519_is_valid_point`, not used by suite `0x01`). Before M6.3, either this record accepts an explicit minimum version per platform with its reason, or M6.3 requires an ionspin build with 1.0.22. Open for Noah and `security`.
2. **Dependency integrity.** There is no Gradle dependency verification and no committed iOS `Package.resolved` or xcframework checksum. M6.3 adds `apps/android/gradle/verification-metadata.xml` for ionspin, JNA and resource-loader, and pins swift-sodium 0.12.0 at revision `19d6edbb70bce36891993518cd399a043153007a` with a committed `Package.resolved`. SHA-256 recorded at enforcement time.
3. **Password normalisation.** §4.2 does not normalise Unicode before Argon2id (the server password rule uses NFKC), so the NFC and NFD forms of one password give different roots. To be settled in the design step, with a vector.

## Data classes

No new column, API property or stored field. The vector file holds only synthetic values derived from fixed labels and is public. The timing table holds device models and timings, no personal data.

## Releases

No expand, migrate or contract. Release builds of web, Android and iOS are unchanged; the libraries are test, dev-server or staging dependencies only. Old app versions see nothing.

## Consequences

- ADR 0005 decision 4 is settled for ionspin once this record is accepted; the spec owner (`security`) then names the binding in §2 and the file in §12.
- Every later vector file follows this format and generator, and the `--check` keeps all of them reproducible.
- The web `pnpm build` must keep libsodium out of `dist/` until M6.3; task 2 checks it.

## Alternatives

- Instrumented `androidTest` on a cabled phone: needs androidTest setup and a cable; the staging screen reaches the phone through the existing App Distribution flow. Rejected.
- libsodium as a real dependency now: grows the release builds before anything uses it. Rejected.
- Lazysodium: no release since May 2025, and its JVM test class differs from the Android one. Rejected; the fallback was not needed.
- libsodium-jni: last release 2019, GPL-3.0. Rejected.
- Tink or Bouncy Castle: not libsodium (§2). Rejected.
- Our own JNI binding: native code to build and maintain. Rejected.
- Random sealed boxes stored once in the generator: the file could not be regenerated identically. Rejected for the deterministic construction.
- Robolectric for the vector test: no Android API is needed. Rejected.
- Base64url in the vector file: harder to read in diffs. Rejected for hex.
- A timing page in the production web build (`public/` or a hidden route): ships to users. Rejected for the dev-server page.
- An iOS timing screen now: no TestFlight yet; Safari on an iPhone measures the bounding path today. Deferred.

## Tasks for coders

1. **Generator and vectors** (coder-web, Sonnet).
    - Owns `crypto/package.json`, `crypto/vectors/generate.mjs`, `crypto/vectors/v1/primitives.json` (generated), `crypto/vectors/README.md` (format, regenerate, empty timing table), `pnpm-workspace.yaml` (adds `crypto`), `pnpm-lock.yaml`, the `android` and `ios` path filters in `.github/workflows/ci.yml` (add `crypto/`), and the nav line for this ADR in `mkdocs.yml`.
    - Implements decision 1 exactly; the cases and keys of the table, no more.
    - Check: `pnpm --filter @getu/crypto-vectors generate` twice gives no `git diff`; `pnpm test` passes; editing one hex digit in the file makes `pnpm test` fail; `node tools/licence-check.mjs`; `zensical build --strict`.
2. **Web vector test and timing page** (coder-web, Sonnet), after task 1.
    - Owns `apps/web/package.json` (devDependency `libsodium-wrappers-sumo` exactly `0.8.4`), `apps/web/src/crypto/vectors.test.ts`, `apps/web/argon2.html`, `apps/web/argon2Bench.ts`.
    - Implements decisions 3 (web row) and 4 (web page, protocol, recorded fields).
    - Check: `pnpm test`, `pnpm build`, then `grep -rl sodium apps/web/dist` finds nothing; the page opens on `pnpm --filter @getu/web dev` and shows a result block.
3. **Android vector test and staging screen** (coder-android, Sonnet), after task 1.
    - Owns `apps/android/gradle/libs.versions.toml` (ionspin 0.9.6, root and `-jvm` coordinates), `apps/android/app/build.gradle.kts` (`testImplementation` `-jvm`, `stagingImplementation` root, the two `directories.add` lines), `app/src/test/java/ch/getu/app/crypto/VectorsTest.kt`, `app/src/staging/AndroidManifest.xml`, `app/src/staging/java/ch/getu/app/Argon2Activity.kt`.
    - Implements decisions 2, 3 (Android rows) and 4 (Android screen).
    - Check: `pnpm android:test`; `./gradlew assembleStaging -Pgetu.applicationId=club.getu.app -Pgetu.stagingApiUrl=https://staging.invalid` builds; `./gradlew :app:dependencies --configuration releaseRuntimeClasspath` and `--configuration debugRuntimeClasspath` show no `ionspin` and no `jna`. Then the coordinator runs `pnpm android:staging` for Noah.
4. **iOS vector test** (coder-ios, Sonnet), after task 1.
    - Owns `apps/ios/project.yml` (package `swift-sodium` `exactVersion: 0.12.0`, on `GeTuTests` only; the vector file as a `GeTuTests` resource) and `apps/ios/GeTuTests/Logic/CryptoVectorsTests.swift`.
    - Implements decision 3 (iOS row).
    - Check: `pnpm ios:test`; the `GeTu` app target has no `Sodium` dependency in `project.yml`.
5. **Reviews.** `security` (separate session) reads the generator, the vector file against §2 and §4.2, and all three tests; `reviewer` reads the whole change. Crypto change: Noah approves before the push.

## Open questions for Noah

1. Which phone counts as mid-range? If your phone is a recent flagship, a measurement on an older or cheaper Android phone (about 4 GB RAM) is needed as well, or the result is too optimistic.
2. Is a second launcher icon «Argon2 messen» in the GeTu Test app acceptable until the crypto design replaces it?
3. Report the `PasswordHash` length bug upstream (`pwhash`, `str`, `strVerify`, `strNeedsRehash` all pass `String.length`; a public issue on ionspin/kotlin-multiplatform-libsodium with the failing input, no project data)? Recommended: it silently gives wrong hashes for every user of the wrapper. Our code does not depend on the fix.
4. Gates 1 (libsodium version) and 3 (password normalisation) above, with `security`.
