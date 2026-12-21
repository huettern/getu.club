# Review: libsodium spike (ADR 0018), 2026-12-19

Security agent, fresh session, against `docs/security/crypto-spec.md` §2, §4.2 and §12. Scope: `crypto/` (generator, `v1/primitives.json`), the web, Android and iOS vector tests, the staging Argon2 screen, the dev-server timing page, the pinned libraries and the CI path filters. Two rounds: the first found the findings below, the second checked the fixes.

## Verdict

No blocker. The spike can be pushed once the maintainers approve it. Three items are gates for the real crypto code (M6.3), recorded in ADR 0018 «Gates before the real crypto code».

## Findings and resolution

| # | Where | Severity | Finding | Resolution |
|---|---|---|---|---|
| 1 | `apps/android/app/src/test/java/ch/getu/app/crypto/VectorsTest.kt`, `apps/android/app/src/staging/java/ch/getu/app/Argon2Activity.kt`, ADR 0018 decision 2 | major | The workaround for ionspin's `PasswordHash.pwhash` passed the password as a `String` to `sodiumJna.crypto_pwhash` with a UTF-8 byte length. JNA encodes `String` arguments with `jna.encoding`, which defaults to the locale's `native.encoding`. Under `LANG=C` the umlaut vector failed, and libsodium read past the end of JNA's buffer. | Fixed for the spike: both files set `jna.encoding=UTF-8` before `LibsodiumInitializer.initialize()` and check it afterwards. Re-run under `LANG=C LC_ALL=C`: 7 of 7 pass. JNA caches the encoding when the library loads, so the check reads only the property; the umlaut vector is what proves the encoding. ADR rule (line 67): the real code passes a UTF-8 `ByteArray` through its own JNA interface and never a `String`. |
| 2 | ADR 0018 decision 2 | minor | `PasswordHash.str`, `strVerify` and `strNeedsRehash` also pass `String.length` (UTF-16 units). | Fixed: the rule bans every `PasswordHash` String API (line 65). |
| 3 | `apps/web/argon2Bench.ts` | major | The page called `sodium.from_hex` before `await sodium.ready` and threw on load, so «Messen» did nothing and the web timing could not be measured. | Fixed: `await sodium.ready` comes first. Checked in headless Chrome on the dev server: the four vectors report OK, the 64 and 32 MiB timings are shown, and «Kopieren» appears. |
| 4 | `apps/web/argon2Bench.ts` | minor | `navigator.clipboard` does not exist on plain `http://` over the LAN, so «Kopieren» threw. | Fixed: the page falls back to selecting the text for a manual copy. |
| 5 | ADR 0018 decision 4 | minor | `vite --host` exposes the dev server on the LAN: the source tree, `/@fs` and the `/api` proxy to the local dev API. | Recorded: ADR line 96 says trusted network only, and to stop the server afterwards. |
| 6 | `crypto-spec.md` §2, ADR 0018 | major | ionspin 0.9.6 ships libsodium 1.0.20 in its Android `.so` (all four ABIs). Every other client has 1.0.22, and §2 asks for the current stable release. 1.0.21 fixed CVE-2025-69277 (`crypto_core_ed25519_is_valid_point`), which suite `0x01` does not use. | Gate 1 (ADR line 119): before M6.3, either an explicit per-platform minimum version is accepted with its reason, or M6.3 requires an ionspin build with 1.0.22. Open. |
| 7 | `crypto-spec.md` §4.2 | major | The spec does not say how a password is Unicode-normalised before Argon2id; the server password rule uses NFKC. The NFC and NFD forms of one password give different roots, so unlock fails across devices. | Gate 3 (ADR line 121): settled in the design step, with a vector where both forms give the same hash. The spec change belongs to `security`. Settled 2026-12-20: §4.2 NFKC, vector `pwhash_nfkc`. |
| 8 | `apps/android/gradle/libs.versions.toml`, `apps/ios/project.yml` | minor (gate for M6.3) | There is no Gradle dependency verification, and no committed `Package.resolved`. swift-sodium's `Clibsodium.xcframework` is a local binary target with no checksum, so `exactVersion` trusts a tag that can be moved. | Gate 2 (ADR line 120): `verification-metadata.xml` for ionspin, JNA and resource-loader; swift-sodium pinned at revision `19d6edbb70bce36891993518cd399a043153007a`. The SHA-256 values from this review are below so the enforcement step can compare against them. Settled 2026-12-20: `verification-metadata.xml` matches them and Maven Central; swift-sodium pinned by revision with a committed `Package.resolved`. |
| 9 | `apps/android/app/build.gradle.kts:180` | minor | On Android the staging app also gets `com.goterl:resource-loader` 2.0.2 (a desktop loader that Android does not use) and JNA's mips and armeabi `.so` files. | Accepted for the spike (staging only). Covered by gate 2's integrity check; M6.3 drops resource-loader on Android if ionspin runs without it. |
| 10 | `apps/web/argon2Bench.ts:31` | minor | The first 32 MiB run is reported as «kalt» but runs after the 64 MiB runs have already grown the WebAssembly memory, so it is not cold. | Open, no effect on the decision rule, which uses the 64 MiB median. Read the 32 MiB «kalt» value as warm. |

## Checked without finding

- **Vectors against §2 and §4.2:** every vector was re-derived without libsodium (Python `hashlib` and `cryptography`, with HChaCha20, HSalsa20 and XSalsa20 written by hand), and all match. Argon2id was checked separately with OpenSSL 4.1.1 (`ARGON2ID`, `lanes:1`): all four match. The password bytes are UTF-8 with a precomposed `ü`. Parameters: ops 3, 64 MiB and 32 MiB, 32 bytes out, 16-byte salt. KDF ids and contexts: `getuAUTH`/1, `getuUNLK`/2.
- **Sealed box:** the generator's construction `epk || crypto_box_easy(m, BLAKE2b-192(epk || pk), pk, esk)` reproduces libsodium's byte for byte (independent implementation), and libsodium's `crypto_box_seal_open` opens it.
- **Failure cases are real:**
  - the wrong-AD case differs from the valid case only in its AD;
  - the invalid padding block has no `0x80` marker;
  - the wrong recipient and the flipped message are both checked by the generator and by every client.
- **No nonce reuse:** each case derives its own key and nonce from its name.
- **Generator determinism:** regenerating gives a byte-identical file, and `--check` passes.
- **npm:** the lockfile integrity for `libsodium-wrappers-sumo@0.8.4` and `libsodium-sumo@0.8.4` matches the registry. Single maintainer (the libsodium author), no install scripts, and CI installs with `--frozen-lockfile`.
- **No release build carries libsodium:**
  - `releaseRuntimeClasspath` and `debugRuntimeClasspath` contain neither ionspin nor JNA;
  - the output of `pnpm --filter @getu/web build` contains no `sodium`, `argon2` or `pwhash`;
  - the iOS app binary has no sodium symbols, and `primitives.json` is only in the test bundle.
- **The harnesses show only device data, OK/FEHLER and timings:** no hash, key or password beyond the public vector inputs.

## SHA-256 of the pinned artifacts (Gradle cache, 2026-12-19)

| Artifact | SHA-256 |
|---|---|
| `multiplatform-crypto-libsodium-bindings-jvm-0.9.6.jar` | `5581ca5ee3539433aced72ac6f584f65b935fb6d3a49406f94c400f952298675` |
| `multiplatform-crypto-libsodium-bindings-android-debug` 0.9.6 `.aar` | `a4769780f2d9eda1d4a7c183dbb13a367a9445376b4e7c8a6c5759d580c919ed` |
| `jna-5.18.1.jar` | `260c4b1e22b1db9e110ee441c4f13ce115f841fa48c41d78750986214b395557` |
| `jna-5.18.1.aar` | `7f053e3ec99e14dd71259c82c1c8a02738d64a13c31226b2acc170f3060951e0` |
| `resource-loader-2.0.2.jar` | `b2b482975158a38162d7eecbc1c105f4f187fe6fded1784004906f9dc941ba11` |

## Test runs (second round)

```
crypto:  primitives.json matches the generator
web:     ✓ src/crypto/vectors.test.ts (23 tests)   Tests 23 passed (23)
android: VectorsTest tests 7 failures 0 errors 0 (default locale)
         VectorsTest tests 7 failures 0 errors 0 (LANG=C LC_ALL=C)
ios:     CryptoVectorsTests: Executed 7 tests, with 0 failures  ** TEST SUCCEEDED **
```

Not covered: the Android `.so` on a real phone, the phone timings, and the 16 KB page alignment of JNA's `libjnidispatch.so`.
