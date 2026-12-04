# ADR 0005: Android app

Status: proposed · Date: 2026-12-03 · Reviewed by: architect, security, reliability

## Context

Kotlin, Jetpack Compose, Retrofit/OkHttp, kotlinx.serialization, client generated from the contract (openapi-generator), minSdk 26, targetSdk 37, about 12,300 lines. JVM screen tests with Roborazzi and logic tests mirrored from web. FCM push. The session cookie is kept in private SharedPreferences (`PersistentCookieJar`); cleartext traffic is off in release.

Problems: the app carries full admin screens (`Admin*Screen.kt`, `PayScreens.kt`, `NdsImport.kt`); released builds crash on unknown enum values (no `coerceInputValues`, the SSB case in TODO); the `applicationId` names the real club and is written in `app/build.gradle.kts`, which would make the public repository non-anonymous; the session cookie is stored unencrypted; no crypto layer.

## Decision

1. **Reuse, cut to the daily tasks** (decision 4): Start, Trainingsplan, Kalender, Leiterplanung (claim, release, absence), Anwesenheit, Meine Einsätze, and the GeTu element catalogue (later each packet's catalogue). Every admin screen is removed; an «Im Browser verwalten» entry opens the web app in a Custom Tab with a one-time handoff (ADR 0008).
2. **Tolerant decoding**: `Json { ignoreUnknownKeys = true; coerceInputValues = true }` plus an `Unknown` case in every enum the contract marks extensible; the `X-Client` header and a blocking «Bitte aktualisieren» screen on `426` (ADR 0002).
3. **Keep the existing `applicationId` and Play listing** (decision 11), but read it from a Gradle property (`getu.applicationId`) that the internal repository supplies; the public tree holds a neutral default (`club.getu.app.dev`). Same for the staging suffix and the Firebase project.
4. **Crypto** with libsodium through the Kotlin Multiplatform bindings (`com.ionspin.kotlin:multiplatform-crypto-libsodium-bindings`) or Lazysodium; the choice is made by a spike against the shared test vectors in phase 4. The account private key is wrapped by a key held in the Android Keystore (StrongBox where available) and unlocked with a passkey PRF or the password (crypto spec §4).
5. **Session token** moves from SharedPreferences to EncryptedFile/Keystore-wrapped storage.
6. Push payloads carry no text with names (ADR 0012); the app shows a fixed text or decrypts a sealed body locally.

## Consequences

- A large share of the Android code (admin screens and their tests) is deleted, not ported.
- The parity rule in AGENTS.md is rewritten: parity applies to the daily tasks only.
