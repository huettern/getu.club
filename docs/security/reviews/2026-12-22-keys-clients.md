# Review: keys on Android and iOS (ADR 0020, PRs 4 and 5), 2026-12-22

Security agent, fresh session, against crypto spec draft 0.2 §3, §4, §6.1 to §6.3, §7, §12, ADR 0018, ADR 0020 decisions 1 to 3 and «Pull requests» 4 and 5, and `docs/security/threat-model.md` (T9). Scope: the uncommitted change. Android: `crypto/{Sodium,Keys,Roster,KeyFlow}.kt`, `KeyScreens.kt`, `AppViewModel.kt`, `Auth.kt`, `MainActivity.kt`, `GetuApp.kt`, `Api.kt`, `gradle/verification-metadata.xml`, tests `crypto/KeysTest.kt`, `screens/KeysScreenTest.kt`. iOS: `Crypto/{Keys,DeviceKey}.swift`, `App/KeyModel.swift`, `Screens/UnlockView.swift`, `ApiClient.swift` (`loginKeyed`), `project.yml`, test `GeTuTests/Logic/KeysTests.swift`. Server and contract: `Me.accountId` (`api/v2/auth.yaml`, `apps/api/src/auth.ts`, `me-account.test.ts`) and `LoginInput` in `api/v2/crypto-later.yaml`.

## Verdict

Changes needed: five major, ten minor. Four of the majors are on Android: the founding-entry rule, crashes on a malformed roster, libsodium not loaded on a cold start, and a device key with no user check. One is on iOS: `role_changed` keys are ignored. The server and contract piece passes. No finding is a blocker for these builds: nothing is sealed yet, and nothing reads the club keys before PRs 9 and 10. The spec is amended in the same change (below), so the remaining findings are code against spec.

## Findings

- `apps/android/app/src/main/java/ch/getu/app/crypto/Roster.kt:58`: major: the first entry must have `roles == setOf("club_admin")` exactly. The server (`crypto.ts:399`), iOS (`Keys.swift:204`) and spec §6.3 accept `club_admin` among the roles. A founder stored with `["club_admin","head_coach"]` makes every Android client refuse the whole chain, and the append-only log can never drop that entry. Fix: `"club_admin" !in roles`. Test: a founding entry with two roles verifies.
- `apps/android/app/src/main/java/ch/getu/app/crypto/KeyFlow.kt:216`, `:218`, `:221`, `crypto/Roster.kt:53`–`55`: major: only `CryptoRefused` and `ApiError` are caught. Bad base64 (`unb64`), bad hex (`hexToByteArray`), a non-primitive value (`jsonPrimitive`), a `seq` such as `1e0` (canonical check passes, `.int` throws), or an empty roster while the club has scopes (`hashes.last()`) each throw out of `loadClub`. They reach the `viewModelScope` collector and crash the app. After a restart, the device unlock and `loadClub` run again, so the app crash-loops and the person cannot even log out. Fix: in `verify`, turn any exception into `CryptoRefused`, and in `loadClub` treat an empty chain as `ROSTER_BAD` and catch `Exception` → `ROSTER_BAD`. Test: a malformed entry and an empty roster each show the warning and do not crash.
- `apps/android/app/src/main/java/ch/getu/app/crypto/KeyFlow.kt:133`, `:146` (and `loadClub`): major: `Sodium.init()` runs only in `derive` and `setup`. On a cold start with a session, `restore` calls `open` → `Sodium.aeadOpen` before libsodium is loaded (`sodiumJna` is lateinit). `runCatching` swallows that, so the device method never works after a process restart. The recovery sheet path then fails into `Failed` (`Sodium.hash`). `KeysScreenTest.kt:36` (`init { Sodium.init() }`) hides it. Fix: call `Sodium.init()` at the top of `guarded` and `loadClub`, or once at app start off the main thread, and remove the test's own init. Test: `restartUnlocksWithTheDeviceKey` and `unlockWithTheRecoverySheet` without the test-level init, in a fresh fork (`forkEvery` for that class).
- `apps/android/app/src/main/java/ch/getu/app/crypto/KeyFlow.kt:62`, `:197`: major: the Keystore key has no user authentication, so any cold start with a session opens `amk`, then `account_secrets`, then every club key, with no biometric or PIN. That breaks threat model T9 («Device unlock needs the platform's biometric or PIN») and spec §4.1 as amended. iOS does it right (`.userPresence`). Fix, smallest first: do not offer the device method on Android yet (drop `remember()` and the restore branch; the password unlocks on each cold start). Or: `setUserAuthenticationRequired(true)` with `setUserAuthenticationParameters(0, AUTH_BIOMETRIC_STRONG or AUTH_DEVICE_CREDENTIAL)` (API 30+; `setUserAuthenticationValidityDurationSeconds` plus `KeyguardManager.createConfirmDeviceCredentialIntent` below 30), and `setUnlockedDeviceRequired(true)`.
- `apps/ios/GeTu/Crypto/Keys.swift:208`–`210`: major: `role_changed` updates the roles but keeps the old `xPk`/`sPk`. The server (`lockSigner`, `rosterTodo`) and Android take the keys of the latest entry. So a `role_changed` entry that carries a key the server put in the admin's `todo` passes the iOS own-key check, while Android warns, and iOS checks wraps against a different signer key than the server. That is the case spec §6.3 says only the own-key check catches. Fix: for every kind except `recovery_key` and `member_removed`, set `xPk`, `sPk` and `roles` from the entry (spec §6.3 now says so). Test: a `role_changed` with a new `x_pk` makes `isOwn` false for the old key. Also add that case and a two-role founder to `keys.json` (`crypto/vectors/generate.mjs`, coder-web) so every platform runs it.
- `apps/android/app/src/main/java/ch/getu/app/crypto/KeyFlow.kt:112`, `:190`: minor: `pendingPassword` is set from any typed password, including one on the unlock screen that no server ever checked (cold start, no `password` row after a reset). The recovery unlock then stores a `password` row under a mistyped password, so a later password unlock fails while login works. Fix: set `pendingPassword` only in `login` (where the server accepted `authKey`). Test: a wrong password on the unlock screen, then the sheet, sends no `PUT /account/unlocks`.
- `apps/android/app/src/main/java/ch/getu/app/crypto/KeyFlow.kt:172`: minor: 409 `password_upgrade_required` from `PUT /account/key` ends in `Failed` with no way forward. ADR 0020 decision 2 says the client asks for the reset mail (iOS does, `KeyModel.swift:79`). Fix: as iOS, call `requestPasswordReset` and show the mail text.
- `apps/android/app/src/main/java/ch/getu/app/crypto/Keys.kt:38`: minor: no upper cap. A hostile `prelogin` can ask for terabytes of memory, and `crypto_pwhash` then fails or the process is killed. iOS caps at ops 12 and 512 MiB. Spec §4.2 now names that cap (MAY). Fix: the same cap on Android, refused as `CryptoRefused`.
- `apps/android/app/src/main/java/ch/getu/app/crypto/Keys.kt:119`: minor: the opened club key's length is not checked (iOS checks `ck.count == 32`). Fix: refuse unless 32 bytes.
- `apps/android/app/src/main/java/ch/getu/app/crypto/Keys.kt:45`, `apps/ios/GeTu/Crypto/Keys.swift:68`: minor: the Argon2id `root` stays in memory after both subkeys are derived. Fix: `root.fill(0)` (Android) and `sodium.utils.zero(&root)` (iOS) after the two `kdf` calls. The password itself is accepted as not zeroed (see judged shortcuts below).
- `apps/ios/GeTu/Crypto/Keys.swift:201`–`202`, `:212`: minor: `x_pk`/`s_pk` length is not checked, and the shape of a `recovery_key` entry (nil uuid, empty roles, no `s_pk`) is not checked either. Android checks both (`Roster.kt:55`, `:61`). Fix: same checks; refuse otherwise.
- `apps/ios/GeTu/App/KeyModel.swift:119`: minor: `DeviceKey.save` runs only when no item exists, and the item is not per account. After a key replacement (new `amk`), or for a second account on the device, the stale blob stays and the device method fails forever. Fix: in `opened`, save unless the open came from the device method. `save` already clears first.
- `apps/ios/GeTu/App/KeyModel.swift:137`: minor: after a recovery unlock on an account without a `password` row (after a reset), iOS does not put the password row back, which Android does and the contract allows. The account stays sheet-only, and in the state where `PUT /account/key` may replace the key. Fix: as Android, but only with a server-checked `unlock_key` from `login`.
- `apps/ios/GeTu/Crypto/Keys.swift:157`: minor: the sheet reader strips only spaces and hyphens. A sheet pasted from a password manager with a newline or tab is refused as «stimmt nicht». Spec §7 now says whitespace. Fix: `filter { !$0.isWhitespace && $0 != "-" }`.
- `apps/android/app/src/test/java/ch/getu/app/screens/KeysScreenTest.kt`, `apps/ios/GeTuTests/Logic/KeysTests.swift`: minor (tests): the downgrade rule has no flow test. Android has none for a 404 after a 200 was seen. iOS has no flow test at all: old flow only while never seen, downgrade refused, weak parameters refused before any request to `/auth/session`. Fix: Android `preloginGoneAfterSeenSendsNoPassword` (404 after `preloginSeen`: error text, no `POST /auth/session`). iOS: a `URLProtocol` stub in the test target and the same three cases on `KeyModel`.

## Spec changes made in this review

- §4.1: the `device` wrap is platform-local in format, bound to the device, and released only after the platform's biometric or device credential (T9). A Keychain item with `.userPresence` and `…ThisDeviceOnly` meets «Secure Enclave», so the iOS shortcut is accepted. A build that cannot meet this does not offer the method.
- §4.2: clients MAY refuse parameters above ops 12 or 512 MiB, and a raise route stays within that.
- §6.2: «admin in the roster at that time» could not be checked, because a wrap carries no roster position. It now reads: admin in the current verified roster, with the key listed now, failing closed. §13 question 6 asks the architect who re-wraps an admin's wraps after removal, demotion or a key change.
- §6.3: an account's current keys and roles are those of its latest entry, any kind. Clients apply the server's founding-entry rule.
- §7: the PDF with QR code is the web's. The native apps show and share the text. The reader ignores whitespace.

## Judged shortcuts

- Android password as a JNA `String` via ISO-8859-1: correct byte for byte (every byte maps to one char and back, the length is the UTF-8 byte count, an embedded NUL survives). `Sodium.init` checks the encoding, and a failed check fails safe (no old flow). The password is already an immutable `String` in Compose, so not zeroing it, or JNA's native copy, adds nothing. Accepted with its `shortcut:` comment.
- Wrap signer checked against the final roster (both platforms): accepted, and now the spec's rule (§6.2). It fails closed. A wrap checked against an older roster would let a removed admin and the server inject a club key they know.
- Roster fetched and verified whole from seq 1 on every club change: stronger than the spec's incremental check. Head per club stored locally, and fork or truncation detected (`extends`). Accepted.
- iOS device method as a Keychain item: accepted (spec §4.1 amended).
- Sticky `preloginSeen` flag: set on any 200, before the parameter check, so refused parameters do not fall back either. After that, a 404 refuses (iOS `downgrade`, Android error) and the only password-sending call (`Auth.kt:62`, `KeyModel.swift:64`) is reached only on 404-and-never-seen. A server that answered `prelogin` once cannot get the password from that device. The flag resets with app data (`allowBackup="false"`; iOS UserDefaults go with uninstall), so a fresh install remains the residual that ADR 0020 and the threat model already record.
- iOS caps (ops 12, 512 MiB): accepted and written into §4.2. Android should match (minor above).
- `amk` under the device key: fine on iOS. Android only after the T9 fix (major above).
- Scope keys in memory only: as spec §10 asks for the web, fine.
- No passkey PRF UI: nothing on the native apps enrols PRF rows yet (passkey login is outside ADR 0020), so there is nothing to unlock. A scope gap for ADR items 4 and 5, not a crypto defect.
- Recovery sheet as text only: not a blocker. The encoding, checksum and pad-bit refusal match §7 and the vectors on both platforms. The PDF with QR belongs to the web (PR 3), and the spec now says so. The share button sends the secret to any app the person picks: their choice, and the screen tells them to share it with no one.

## Checked without finding

- Floor refusal before any derivation: Android checks in `prelogin` and again in `Keys.derive`. iOS builds `KdfParams` only through `checkParams`, inside `prelogin`, and both `login` and `unlock` go through it. Android test `preloginBelowTheFloorIsRefusedAndNothingIsSent` asserts that no `POST /auth/session` is sent.
- §4.1 formats: `seal_amk` = nonce ‖ AEAD over `suite ‖ x_sk ‖ s_seed` with `getu/v1/account|` ‖ account id. Unlock wraps are `suite ‖ nonce ‖ AEAD`, with `getu/v1/amk|` ‖ id ‖ method ‖ method_id. Suite refused before opening. Self-signature over `getu/v1/pk|`. iOS also verifies the self-signature and that `seal_amk` holds the published keys. Android gets the same from the own-key check.
- §4.2: NFKC, then UTF-8, then Argon2id13, then `getuAUTH`/1 and `getuUNLK`/2. Only `authKey` and the e-mail go to `POST /auth/session` (`KeyLoginRequest`, `loginKeyed`). `unlock_key` never leaves the client.
- §6.2: the wrap message is club 16 ‖ scope 1 ‖ epoch BE32 ‖ own account id 16 ‖ BLAKE2b-256(whole `wrapped`). The signer is a current admin, the suite is checked, only wraps addressed to the caller are used, and the club id is the chosen club's.
- §6.3: the canonical form is re-serialised and compared byte for byte (Android: sorted keys, no whitespace, literals kept; iOS: `JSONSerialization` `.sortedKeys` and `.withoutEscapingSlashes`, which for this key set gives the same order as byte order). `seq` and `prev_hash` must extend the chain, and unknown kinds are refused. The signer is the founder for entry 1, else a current admin. The own-key check runs on both. The five-entry vector chain, the fork, the truncation, the coach-signed entry 6 and a flipped byte all behave as expected on both platforms.
- Secret comparisons: none. Only public keys and checksums are compared.
- Logs: no key, password, `authKey` or sheet reaches a log (Android `Log.w` only for network and serialization exceptions; no OkHttp logging interceptor; no `print` or `os_log` on iOS).
- Dependency: the new `multiplatform-crypto-libsodium-bindings-android` 0.9.6 entries match Maven Central byte for byte. `.module` is `660d3189…ef1f` (the published `.sha256` agrees), and the aar, which Gradle names `multiplatform-crypto-libsodium-bindings-release.aar` from the module's variant, is `2b3f4bf8…91fa`, the same value as the `.module`'s own `sha256` for the file and the published `.sha256`. It bundles `libsodium.so` for the four ABIs. A PGP signature exists (key `830004571BB06CFF`), not checked against a trusted key.
- Server and contract: `Me.accountId` is v2 only, from the session's account, `meta`, required. The test covers with club, without club, and v1 without. `LoginInput` has `additionalProperties: false` and `required [login, authKey]`, so a `password` property cannot pass once it is joined.

## Test run

`JAVA_HOME=… pnpm android:test` in `code/`. The first two runs died with `NoSuchFileException …/in-progress-results-generic.bin` while another Gradle run used the same build directory (all 228 tests had passed in the XML). The third run, alone, exited 0:

```
BUILD SUCCESSFUL in 1m 17s
35 actionable tasks: 15 executed, 20 up-to-date
tests 228 skipped 0 failures 0 errors 0
ch.getu.app.crypto.KeysTest tests="10" failures="0" errors="0"
ch.getu.app.crypto.VectorsTest tests="7" failures="0" errors="0"
ch.getu.app.screens.KeysScreenTest tests="9" failures="0" errors="0"
```

`pnpm ios:test` in `code/`. The first run's output was interleaved with another `xcodebuild` on the same simulator («Test crashed with signal kill»). The second run, alone, exited 0:

```
Test Case '-[GeTuTests.KeysTests testAccountKeyAndSealAmk]' passed (0.003 seconds).
Test Case '-[GeTuTests.KeysTests testClubKeyWraps]' passed (0.006 seconds).
Test Case '-[GeTuTests.KeysTests testOwnKeyCheck]' passed (0.003 seconds).
Test Case '-[GeTuTests.KeysTests testParametersBelowTheFloorAreRefused]' passed (0.004 seconds).
Test Case '-[GeTuTests.KeysTests testPasswordDerivation]' passed (0.838 seconds).
Test Case '-[GeTuTests.KeysTests testRecoverySheet]' passed (0.003 seconds).
Test Case '-[GeTuTests.KeysTests testRosterChain]' passed (0.003 seconds).
Test Case '-[GeTuTests.KeysTests testRosterRefusesAForkAndAForeignSigner]' passed (0.009 seconds).
Test Case '-[GeTuTests.KeysTests testUnlockWraps]' passed (0.001 seconds).
	 Executed 245 tests, with 0 failures (0 unexpected) in 18.464 (18.630) seconds
** TEST SUCCEEDED **
```

The API test `me-account.test.ts` was not run here: it needs the test database, and the server change touches no vector. Several app files changed while this review ran (`Auth.kt`, `KeyScreens.kt`, `UnlockView.swift`, last at 17:44:53). The review is of the state after that.

## Fix round, 2026-12-22

Verdict: pass for the crypto once `KeyModelTests.swift:100` is green. Every finding above is fixed, except the shared vectors (below). Four new minors may be fixed without another security round. The red iOS test blocks the push until it is fixed.

- Android founding entry: `"club_admin" !in roles` (`Roster.kt:59`). Tested with a two-role founder (`founderWithTwoRolesVerifiesAndGarbageIsRefused`). Fixed.
- Android malformed roster: `verify` refuses an empty chain (`Roster.kt:42`) and turns any exception of an entry into `CryptoRefused` (`:71`). `loadClub` catches `Exception` → `ROSTER_BAD` and rethrows `CancellationException` (`KeyFlow.kt:197`–`201`). A stored head that cannot be parsed ends in the same warning. Tested (`rosterWithAMalformedEntryWarns` with `"seq":1e0`, `emptyRosterWarns`). Fixed.
- Android libsodium on a cold start: `Sodium.init()` at the top of `guarded` and `loadClub` (`KeyFlow.kt:160`, `:180`), and still in `derive`. Every path that touches libsodium (restore, password, sheet, login, club check) goes through one of the three. The test-level init (`KeysScreenTest.kt:37`) and the missing forked test are accepted. The device path that bypassed init is gone, `Sodium.ready` is per JVM, so without a fork a test without the init would prove nothing more than reading the three calls does, and `coldStartUnlocksWithThePassword` covers the restore flow. Fixed.
- Android device key without a user check: the device method is removed. No Keystore key, no `BiometricPrompt`, no `remember()`; every cold start asks for the password or the sheet (`KeyFlow.kt:48`, `:96`–`102`). `amk`, `account_secrets`, the club keys and `pendingPassword` live only in fields of `KeyFlow` (memory) and are dropped in `lock()` (logout, 401). SharedPreferences hold only `preloginSeen` and the roster heads. This meets T9 and spec §4.1 («a build that cannot meet this does not offer the method»). Fixed.
- iOS `role_changed`: every kind except `member_removed` and `recovery_key` takes `xPk`, `sPk` and `roles` from its entry (`Keys.swift:209`–`212`). Tested (`testARoleChangeCarriesTheKeysOfItsEntry`). Fixed. Still open: the `role_changed` and two-role-founder cases are not in `crypto/vectors/v1/keys.json` (`generate.mjs`, coder-web), so web and server do not run them. Minor, test only.
- Android `pendingPassword`: set only in `login` after the server accepted `authKey` (`KeyFlow.kt:90`), cleared after any unlock and in `lock()`. Tested: a wrong password on the unlock screen, then the sheet, sends no `PUT /account/unlocks` (`unlockWithTheRecoverySheet`). Fixed.
- Android 409 `password_upgrade_required`: asks for the reset mail and shows the text, for login and unlock alike (`KeyFlow.kt:163`–`166`). Tested. Fixed.
- Android cap: ops 12, 512 MiB, refused as `ParamsRefused` (`Keys.kt:21`, `:50`). Tested (unit and flow). Fixed.
- Android club key length: refused unless 32 bytes (`Keys.kt:131`). Fixed.
- `root` zeroed: Android `root.fill(0)` after both `kdf` (`Keys.kt:58`), iOS `defer { sodium.utils.zero(&root) }` (`Keys.swift:69`). Fixed.
- iOS key lengths and `recovery_key` shape: `x_pk` 32, `s_pk` 32 or absent, `recovery_key` with the nil uuid, no roles and no `s_pk` (`Keys.swift:202`–`204`, `:217`). Tested. Fixed.
- iOS device item: `opened` saves it unless the open came from the device (`KeyModel.swift:120`–`124`). `save` clears first. A stale item of another account fails the published-key check in `unlockDevice` and does not open. Fixed.
- iOS password row: restored after a sheet unlock only with `checkedUnlockKey` from this session's login (`KeyModel.swift:69`, `:144`), cleared in `lock()` and after the sheet unlock. Fixed (no test; a test would be good on both platforms, see below).
- iOS sheet reader: any whitespace and hyphens (`Keys.swift:158`). Tested. Fixed.
- Downgrade flow tests: Android `preloginGoneAfterSeenSendsNoPassword`. iOS `StubURLProtocol` with `testPrelogin404OnAFreshDeviceKeepsTheOldFlow`, `testParametersBelowTheFloorSendNothingMore`, `testPrelogin404AfterAnAnswerIsADowngradeAndSendsNoPassword`. Fixed. Also checked: the `key_missing` code (`KeyModel.swift:81`, `testAnotherNotFoundIsNotAMissingKey`), one `prelogin` per Android login (`KeyFlow.kt:85`, asserted in `coldStartUnlocksWithThePassword`), Android key errors after login never block (`aKeyErrorAfterLoginDoesNotBlockTheApp`), `ParamsRefused` and `Downgrade` texts on both Android screens (`Auth.kt`, `KeyScreens.kt:49`–`50`).

New findings:

- `apps/ios/GeTuTests/Logic/KeyModelTests.swift:100`: blocker (for the push, not for the crypto): `testKeyLoginWithoutAKeySetsOneUp` fails every run (twice here, alone too): the `PUT /account/key` body recorded by `StubURLProtocol` is empty. The generated client's transport sends the body in a form the stub's `httpBodyStream` loop does not read. The code under test behaves: the paths, `sheet`, `locked` and `unlocked` asserts before it pass. Fix: read the stream without `hasBytesAvailable` (loop on `read` until `<= 0`), or, if the transport uploads out of band, check the PUT in the handler closure, which gets the body. Then the `currentAuthKey` assert runs.
- `apps/ios/GeTu/Crypto/Keys.swift:212`: minor: a `role_changed` or `key_changed` after `member_removed` keeps the member removed. Spec §6.3 («latest entry, whatever its kind»), the server (`crypto.ts:217`, `:229`) and Android (`Roster.kt:67`) make the account a member again. A removed admin who is re-promoted this way has their later entries refused on iOS only, so iOS refuses the whole chain. It fails closed, but the platforms disagree. Fix: `removed: false` for every kind but `member_removed`. Test: removed, then `role_changed` with `club_admin`, then an entry signed by that account verifies.
- `apps/android/app/src/main/java/ch/getu/app/crypto/KeyFlow.kt:144`: minor: on a cold start with no `password` row (after a reset), the password on the unlock screen does nothing and shows no text, because `unlock` returns with the phase unchanged and the form clears its error. Not a leak (no row is written), but the person does not learn to use the sheet. Fix: throw a `CryptoRefused` there, so the screen says the password cannot unlock and the sheet below is the way.
- `apps/api/src/crypto.ts:400`: minor (server, outside this change): the server appends `role_changed`, `key_changed` and `member_removed` for an account with no earlier entry, but both clients refuse such a chain (`Roster.kt:63`, `:66`; `Keys.swift:211`, `:214`). One buggy admin client can then append an entry that every client refuses forever. That is the case the «Server checks» of spec §6.3 exist for. Fix: refuse every kind but `member_added` and `recovery_key` unless `roster.get(e.account_id)` exists. Test: `role_changed` for an unknown account is 400.
- Tests, both platforms: minor: no test for the positive password-row refill (login with no `password` row, then the sheet, sends one `PUT /account/unlocks` that opens with the login's `unlock_key`). Add it in `KeysScreenTest` and `KeyModelTests`.

Test run. `JAVA_HOME=… pnpm android:test` in `code/`, alone, exit 0:

```
BUILD SUCCESSFUL in 22s
35 actionable tasks: 15 executed, 20 up-to-date
tests 236 skipped 0 failures 0 errors 0
ch.getu.app.crypto.VectorsTest 7 0 0
ch.getu.app.screens.KeysScreenTest 15 0 0
ch.getu.app.crypto.KeysTest 12 0 0
```

`pnpm ios:test` in `code/`, after the Android run, exit 65. `KeysTests` (11) passed; `KeyModelTests` 5 of 6. Running `-only-testing:GeTuTests/KeyModelTests` alone gives the same:

```
KeyModelTests.swift:100: error: -[GeTuTests.KeyModelTests testKeyLoginWithoutAKeySetsOneUp] : XCTUnwrap failed: threw error "Error Domain=NSCocoaErrorDomain Code=3840 "Unable to parse empty data." ..."
Test Case '-[GeTuTests.KeyModelTests testKeyLoginWithoutAKeySetsOneUp]' failed (0.433 seconds).
	 Executed 253 tests, with 2 failures (2 unexpected) in 11.874 (11.964) seconds
** TEST FAILED **
```

(Both failures are the two error lines of the one assert.)

## Last round, 2026-12-22

Verdict: pass. The push blocker is gone, and so are all four minors of the fix round. Still open, test only, none of them block the push:

- `apps/ios/GeTuTests/Logic/KeyModelTests.swift:100`: fixed. The stub reads the body stream until `read` returns `<= 0`, and the `currentAuthKey` assert runs and passes.
- `apps/ios/GeTu/Crypto/Keys.swift:212`: fixed. Every kind except `member_removed` writes a new `Member` with `removed` false. Tested: after removed, `key_changed` makes `isOwn` true again (`KeysTests.swift:185`–`189`).
- `apps/android/app/src/main/java/ch/getu/app/crypto/KeyFlow.kt:145`: fixed. A password on the unlock screen with no `password` row throws `CryptoRefused` (interactive, so the screen shows its text). At login it still goes on to the unlock screen. The refill PUT runs inside `runCatching` (`:151`).
- `apps/api/src/crypto.ts:403`: fixed. The server refuses `role_changed`, `key_changed` and `member_removed` (400) for an account that has no roster row. The query is scoped by RLS like the head query above it. Tested (`crypto.test.ts`, «refuses role_changed, …»).
- iOS `lock()` clears `sheet` and `checkedUnlockKey`. `restore` shows `NOT_READY` when the call fails (tested). `KeyFailure` has the new cases with their texts (tested in `ErrorTextsTests`). The banner is in `RootView` (`ShellView.swift`). Fixed.
- Refill tests: `testASheetUnlockRefillsAMissingPasswordRowOnce` (iOS) and `loginWithoutPasswordRowThenSheetPutsThePasswordRowOnce` (Android) each assert one `PUT /account/unlocks`. Fixed, with the open item below.

Open (minor, test only):

- `apps/ios/GeTuTests/Logic/KeyModelTests.swift:185`, `apps/android/app/src/test/java/ch/getu/app/screens/KeysScreenTest.kt:240`: minor: the refill tests count the PUT but do not check that its `wrapped` opens with the login's `unlock_key` (AD `password`, this account). Fix: unwrap the recorded body with the derived `unlockKey` and compare it to `amk`.
- `apps/android/app/src/main/java/ch/getu/app/crypto/KeyFlow.kt:145`: minor: no screen test for the password-without-row text. Fix: in `KeysScreenTest`, restore with `withPassword = false`, type the password, and expect the «stimmt nicht» text.
- Shared vectors (`role_changed`, a two-role founder in `crypto/vectors/v1/keys.json`): still open, tracked in `docs/TODO.md`.

Test runs in `code/`, one after the other, all exit 0:

```
pnpm ios:test
Test Suite 'KeyModelTests' passed at 2026-12-22 20:40:30.540.
Executed 11 tests, with 0 failures (0 unexpected)   (KeysTests)
Executed 257 tests, with 0 failures (0 unexpected) in 12.897 (12.982) seconds
** TEST SUCCEEDED **

JAVA_HOME=… pnpm android:test
BUILD SUCCESSFUL in 22s
ch.getu.app.crypto.VectorsTest 7 0 0
ch.getu.app.screens.KeysScreenTest 16 0 0
ch.getu.app.crypto.KeysTest 12 0 0
tests 237 skipped 0 failures 0 errors 0

pnpm stack:test-db && pnpm --filter @getu/api exec vitest run test/crypto.test.ts
 ✓ test/crypto.test.ts (32 tests) 5752ms
 Test Files  1 passed (1)
      Tests  32 passed (32)
```
