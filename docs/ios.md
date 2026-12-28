# iOS app

Native iPhone and iPad app with the same scope as `apps/android`. Owner decisions (2026-11-28) are fixed below; agents implement without asking.

## Decisions

| Topic | Decision |
|---|---|
| Scope | The daily tasks the Android app has (plan with head-coach edit sheets, board, attendance, absences, element catalogue and lists, Meine Einsätze, feedback, notifications). Talks to `/api/v2`. No admin screens, NDS export, pay admin or calendar management: admin is in the web app. No `/plattform`. |
| Design | Native SwiftUI controls (TabView, NavigationStack/SplitView, List, Form, sheets, swipe actions, SF Symbols, `.searchable`, `ShareLink`, `UIPrintInteractionController`) styled with the colours, type, spacing and radii of `apps/web/src/tokens.css`. Screens, flows and German texts match Android; layout and controls follow the iOS conventions. |
| Devices | iPhone and iPad, iOS 17 minimum (owner decision 2026-11-29: support iPads stuck on iPadOS 17), portrait and landscape. iPad: `NavigationSplitView` where Android has list → detail (Elemente, Übungen und Listen); Trainingsplan Tabelle uses the full width. |
| Stack | Swift 6, SwiftUI, `@Observable` view models, `async/await`. Project from `apps/ios/project.yml` via XcodeGen (`.xcodeproj` is generated, gitignored). |
| API client | Generated at build time from `api/v2/openapi.yaml` (via the symlink `GeTu/Api/openapi.yaml`) by Apple's `swift-openapi-generator` (SPM build plugin) + `swift-openapi-runtime` + `swift-openapi-urlsession`. No hand-written models except where Android has a `shortcut:` workaround (same gaps, same comment). |
| Session | The session cookie is at rest only in the Keychain (`Api/SessionStore.swift`: readable after the first unlock, this device only); at run time it lives in the memory-only cookie storage of the app's one `URLSession`, never in the shared one. Images via the same session (`AsyncImage` with a shared-session loader). SVG (club logo) through a small `WKWebView` view, PNG through `UIImage`. |
| Push | APNs directly, no Firebase. API: `apps/api/src/apns.ts` next to `fcm.ts` (ES256 JWT from a `.p8`, HTTP/2 to `api.push.apple.com` / sandbox), selected per device by `platform`. Contract: `platform: [android, ios]`. Tapping a notification opens Anwesend at the newest open day, like Android. |
| Version | Every request sends `X-Client: ios/<version>` (`ApiClient.swift`). Resource codes and names come from the bundled `packets/getu/manifest.json`, not from the API. A 426 `client_outdated` shows an update banner above the current screen; unsaved input stays. |
| Distribution | Test app «GeTu Test» (`<bundle id>.staging`) against the test server through TestFlight (internal group) and the store app «GeTu.club» (scheme `GeTuStore`), both uploaded by the release tooling outside this repository. |
| Tests | XCTest: every daily-task Android logic module (`apps/android/.../logic/*.kt`) ported to `apps/ios/GeTu/Logic/*.swift` with **the same test cases** (`GeTuTests/Logic/*Tests.swift`). Screen renders with `swift-snapshot-testing` (they only check that a screen renders: no image is compared, so a broken layout passes; PNGs written only by `ios:screens`, to look at) for the screens Android's Roborazzi tests cover (`apps/android/app/src/test/java/ch/getu/app/screens/`). One XCUITest smoke against the dev stack: login `lea@getu.test` → Start → Trainingsplan → logout. |
| Parity rule | After this build, every user-facing change of a daily task lands in web, Android **and** iOS; admin changes land in web only. Logic tests are mirrored in all clients. |
| Commits | New scope `ios` (`.githooks/commit-msg`). One commit per scope as before. |

## Environments

| Config | Bundle id | API | Signing |
|---|---|---|---|
| Debug | `<bundle id>.dev` | `http://localhost:8080` (simulator shares the Mac's network; no `adb reverse`) | none (simulator) |
| Staging | `<bundle id>.staging` | the test server; the internal repo supplies the `GETU_API_URL` / `GETU_STAGING_API_URL` build settings (Android: `getu.apiUrl` / `getu.stagingApiUrl` Gradle properties), empty in this repository; the Staging apps also get the production URL and can switch to it on the login screen | automatic, App Store Connect API key |
| Release (scheme `GeTuStore`, archives it) | `<bundle id>` | `GETU_API_URL`, production only, no server switch; production APNs | automatic, App Store Connect API key |

Feedback is sealed to the feedback public key (crypto spec §9) when the build has one: `GETU_FEEDBACK_PK` for production and `GETU_STAGING_FEEDBACK_PK` for the test server, 64 hex or empty (default: sent unsealed); a Release build fails without `GETU_FEEDBACK_PK`, as it does without `GETU_API_URL`. `GeTu/PrivacyInfo.xcprivacy` declares the collected data (no tracking) and `UserDefaults`; change it with what the app sends.

ATS: Debug allows `localhost` only (`NSAllowsLocalNetworking`); Staging and Release are https only. Version: `CFBundleShortVersionString` = `0.1.<commit count>`, `CFBundleVersion` = build minute since 2026-01-01 (same rule as Android).

## Layout

```
apps/ios/
  project.yml                 XcodeGen: targets GeTu, GeTuTests, GeTuUITests; configs Debug, Staging, Release
  GeTu/
    App/                      GeTuApp, AppModel (session, me, club, features), AppDelegate (APNs)
    Api/                      openapi-generator-config.yaml, symlink openapi.yaml → ../../../../api/v2/openapi.yaml, ApiClient.swift, Values.swift
    Design/Tokens.swift       values ported from tokens.css
    Logic/                    ports of apps/android/.../logic/*.kt
    Screens/                  one file per daily-task screen (Login, ClubSelect, Start, Plan, Leitung, Meine, Anwesend, Elemente, Element, Uebungen, Uebung, Print, Feedback, Notifications, EmailStep, Forgot)
    Resources/                Assets (AppIcon from brand/, brand symbol), packets/getu/manifest.json (bundled, see project.yml), strings inline in German like Android
  GeTuTests/                  Logic/*Tests.swift, Screens/*SnapshotTests.swift, TokensTests.swift
  GeTuUITests/SmokeTests.swift
```

`TokensTests` parses `apps/web/src/tokens.css` at test time and fails when a ported value drifts.

## Commands (root `package.json`)

- `ios:gen`: `cd apps/ios && xcodegen`
- `ios:build`: gen, then `xcodebuild -scheme GeTu -configuration Debug -destination 'generic/platform=iOS Simulator' build`
- `ios:test`: gen, then `xcodebuild test -scheme GeTu -destination 'platform=iOS Simulator,name=iPhone 17'` (logic + snapshots; the smoke test is skipped unless `GETU_SMOKE=1`)
- `ios:screens`: same with snapshot recording on (plain `ios:test` only renders each screen and compares nothing; the PNGs are gitignored); PNGs under `apps/ios/GeTuTests/Screens/__Snapshots__/` (iPhone 360-pt-class and iPad sizes, light mode, 200 % Dynamic Type for one screen each)
- `ios:smoke`: `GETU_SMOKE=1` UI test against `pnpm stack:dev`
- `ios:staging "<notes>"`: release script (outside this repository): archive Staging, export with `destination: upload` (ExportOptions.plist, `-allowProvisioningUpdates -authenticationKeyPath/-ID/-IssuerID`), set the TestFlight «What to test» text to the notes via the App Store Connect API. Refuses with a clear message while the account files below are missing.

## Package pins

`apps/ios/Package.resolved` is committed and `gen.sh` copies it into the generated project, where Xcode reads it. swift-sodium is pinned by commit in `project.yml` (`revision:`), so a moved tag cannot change the crypto code (ADR 0018, gate 2). To update it: check the new commit against the release tag on GitHub, put the hash into `project.yml`, run `pnpm ios:build` and copy `apps/ios/GeTu.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved` over `apps/ios/Package.resolved`. Other packages: change the version in `project.yml` and copy the file the same way.

## Prerequisites

1. Install Xcode from the App Store (about 20 GB) and open it once.
2. In a terminal: `sudo xcode-select -s /Applications/Xcode.app/Contents/Developer && sudo xcodebuild -license accept && xcodebuild -downloadPlatform iOS`
3. `brew install xcodegen`.

Signing and TestFlight uploads need an Apple Developer Program account and are done by the maintainer's release tooling, which is not part of this repository.

## Not built yet

App Store listing and review, production APNs key, Android-to-iOS shared code, widgets, Apple Watch, Sign in with Apple, dark mode beyond what the tokens define, localisation other than German.
