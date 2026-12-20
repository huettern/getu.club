# Contributing

## Layout

- The API contract: `api/openapi.yaml` is v1, frozen for the released apps; v2 is written in `api/v2/*.yaml` and `packets/<id>/openapi.yaml` and joined by `pnpm api:bundle` into `api/v2/openapi.yaml` (never edit the bundle). Change the contract first; server and clients follow it.
- `apps/api`: Fastify + PostgreSQL (TypeScript). `apps/web`: React + Vite (TypeScript). `apps/android`: Kotlin + Jetpack Compose. `apps/ios`: Swift + SwiftUI, XcodeGen (`docs/ios.md`).
- Decisions are recorded as ADRs in `docs/adr/`.

## Rules

- Feature parity: every user-facing change lands in web, Android and iOS in the same piece of work; client logic modules with tests are mirrored with the same test cases. Platform administration (`/plattform`) is web only.
- UI text is German, Swiss spelling («ss», never «ß»), informal «du». Code, comments and docs are English.
- Colours, type, spacing and radii come only from `apps/web/src/tokens.css`, which is generated from `brand/tokens.json` (`node brand/scripts/tokens.mjs`; edit the JSON, never the CSS). No native `<select>` in the web app: 2 to 3 options use `Segmented`, more use `Select`.
- Wording: «Turner:innen» for gymnasts; a gymnast is a `person` with role `gymnast` and a group.
- Databases: dev, test and production are separate. Every database carries a marker row in `app_environment`; the API and all scripts refuse to run when it differs from `APP_ENV`. Seed and reset refuse production; tests refuse anything but `test`.
- Anonymity: no real club, person, hall or event names and no real data. Examples and fixtures use «TV Musterdorf» and invented first names. CI scans for it.
- Keep changes small: the smallest complete change, with a test for new non-trivial logic.
- Clock: API business rules that decide a date or deadline read `now()` from `apps/api/src/clock.ts`, never `new Date()` or the database `now()`; API tests pin it in `test/helpers.ts` (`NOW`, `ymd`), so no test reads today's date.

## Comments

Write comments for a reader who knows the language but neither this code nor Swiss youth sport.

- Explain why, not what: the reason, the constraint, the outside rule, the bug a line avoids. If code needs a comment to say what it does, rename or simplify it instead.
- One line, a full sentence in plain English: a capital letter, a verb, a full stop.
- Name the source of an outside rule so a reader can look it up: «STV Weisungen 2.11.1.5», a J+S or NDS document, a URL. A bare «[2.11.1.5]» is not enough.
- Spell out abbreviations and domain terms the first time a file uses them, or use the term exactly as `docs/glossary.md` defines it. German words are fine in quotes when they name what the user sees («Speichern»).
- Refer to other code by path («same rule as `apps/web/src/pay.ts`»), not by platform or memory («like Android»).
- No commented-out code and no `TODO`, `FIXME`, `XXX` or `HACK` markers: open work goes to an issue. CI rejects the markers. A known limit is written as `shortcut: <the limit>, <when to upgrade>.`
- No names of people, chats, agents or work packages in comments.
- A comment stays true: the commit that changes the code updates or removes its comment.

## Git flow

1. One short-lived branch per task from `main` (`feat/`, `fix/`, `docs/`).
2. One change per pull request. Its title is the commit subject on `main` and follows the commit rules: a scope prefix (`api:`, `web:`, `android:`, `ios:`, `docs:`, `tools:`, `seed:`, `infra:`, `ci:`, `test:`, `crypto:`, `packet-<name>:`), no work-package names. Commits on the branch follow the same rules. `.githooks/commit-msg` checks commits locally; CI checks the commits and the title.
3. Signed commits on the branch; GitHub signs the squash commit on `main`.
4. Pull request using the template. All required checks green; changes under `crypto/`, auth, permissions, migrations and `docs/legal/` also need the code owner.
5. The maintainer merges with «Squash and merge» (or enables auto-merge). GitHub signs the squash commit; its body keeps the branch's commit messages. A branch behind `main` merges without a rebase; only a conflict needs one.

Releases: server and web get calendar version tags (`2027.1.0`); mobile builds are cut from `release/android-*` and `release/ios-*` branches.

## Conduct

Be kind, assume good intent, keep discussion about the work. Harassment of any kind is not tolerated; the maintainer may remove comments, commits or contributors that break this.
