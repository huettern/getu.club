# ADR 0024: Support grants, support sessions, their logs and sealed feedback

Status: accepted (2026-12-23, stealth phase: Noah's standing approval) · Date: 2026-12-23 · Deciders: the maintainers (approve crypto, auth and migrations) · Source of truth: [crypto spec](../security/crypto-spec.md) §9 · Builds on: [ADR 0020](0020-encryption-schema.md) (keys, roster, signer rule, reseal), [ADR 0012](0012-server-written-text.md) decision 5 (feedback) · Reviews needed: security, privacy, reliability (in the final v1 review)

## Context

- Crypto spec §9 fixes the support key pair, grants with wraps to the support key, read-only support sessions, a hash-chained access log written in the request's transaction, the anchor and 2-year pruning by the owner role. ADR 0020 left it to this record («Not in this record»). This record turns §9 into tables, columns, routes, migrations and pull requests for M6.4 (`docs/TODO.md`).
- The roster's canonical JSON, the §6.2 wrap format and the signer rule («the caller's latest roster entry lists `club_admin` and the caller's `s_pk`») exist since ADR 0020 pull request 2a; grants reuse them.
- Platform admins (`Me.platformAdmin`) are the support team; their accounts are not members of the clubs they help.
- `feedback.text` and `feedback.screenshot` are plaintext today, readable by club admins (`GET /feedback`) and the platform (`/platform/feedback`, `/feedback-export` for `pnpm feedback:pull`), and the feedback mail carries the text and the sender's name. ADR 0012 decision 5 seals them to a platform key with M6.4.
- A background job on the owner connection exists (`purgeClosedAcceptances`, hourly, `server.ts`); so do workers on the app connection that loop clubs with `withClub` (mail, reminders).

## Decision

### 1. Support key

- One X25519 key pair `support`. The Ed25519 half of §9 is not created: nothing the support team does is signed (decision for Noah 2; pull request 0 drops it from §9).
- The public key is configured like the escrow public key: the web build variable `VITE_SUPPORT_PK` (hex, empty hides «Supportzugriff erlauben»), and the server variable `SUPPORT_PK` (hex), which `POST /club/grants` compares with the grant's `support_pk`, so a web build with a stale key gets 400 instead of wrapping to a key nobody holds.
- The secret key is kept offline by Noah, printed in the club recovery sheet encoding of spec §7 (13 groups of 4 Crockford base32 characters plus checksum), so the web reuses its sheet reader; the web checks `crypto_scalarmult_base(sk) == VITE_SUPPORT_PK` before using it and holds it in memory for one support session only (never IndexedDB). Noah creates the pair once on an offline machine with `pnpm --filter @getu/web support-key` (prints the hex public key and the sheet; pull request 4).

### 2. Grants

- A club_admin's web client builds the grant `{grant_id, scopes, until, reason, support_pk}` as canonical JSON (spec §5 rules: sorted keys, no spaces; `grant_id` a random lowercase uuid, `scopes` sorted from 1, 2, 3, `until` RFC 3339 UTC with `Z`, `reason` the trimmed text, `support_pk` hex) and signs `"getu/v1/grant|" || club_id (16) || grant`.
- One wrap per scope at its current epoch: `wrapped = 0x01 || crypto_box_seal(ck, support_pk)` (81 bytes), `sig = Ed25519(admin.ik_s.sk, "getu/v1/grant-wrap|" || club_id (16) || grant_id (16) || scope (1) || epoch (4, big endian) || BLAKE2b-256(wrapped))`. Its own context string keeps a grant wrap from ever passing as a member wrap (§6.2). Scope 131 is never wrapped; older epochs are not wrapped (§6.4), so values not yet re-sealed stay unreadable to support.
- Duration 1 hour to 7 days (the web offers 1 h, 24 h (default), 3 days, 7 days); the server accepts `until` up to 7 days and 1 minute ahead. Several grants may be active at once.
- A grant ends when an admin ends it (`DELETE /club/grants/{id}`) or at `until`. Ending appends an `end` entry, deletes the wraps and sets `club_scope.rotate` for its scopes, in one transaction; the next admin client rotates them (§6.4). Access is refused from `until` on whether or not the end has been written: a worker on the app connection writes the `end` entries of expired grants once a minute (`account_id` null).
- `reason` is plaintext `meta`: it is written for the platform team. The dialog says so and asks for no names (`swiss`).

### 3. Logs, chain and anchor

- `club_grant_log` and `club_support_access_log`, one chain each per club, hash-chained like the roster: `entry` is the canonical JSON the server builds, `hash = BLAKE2b-256(prev_hash || entry)` (libsodium `crypto_generichash`, already a dependency of `@getu/api`), the first `prev_hash` 32 zero bytes. The server serialises appends per club and log with `pg_advisory_xact_lock` and reads the head in the same transaction.
- Grant log entry keys: `seq`, `prev_hash` (hex), `kind` (`grant` or `end`), `grant_id`, `account_id` (the admin who granted or ended; null for an expiry), `at`, and for `grant` also `grant` (the signed grant as a nested object, so `canonical(grant)` is the signed text) and `sig` (hex).
- Access log entry keys (spec §9 row): `seq`, `prev_hash`, `grant_id`, `account_id`, `account_name` (the support person's name as `platform_audit.actor` records it, so the club sees who read without a lookup; added to §9 by pull request 0), `at` (RFC 3339 UTC with milliseconds, `Z`), `method`, `route` (the matched route with its parameter names, as `request_count_day` records it), `params` (path parameter names to values), `query` (sorted query parameter names, never values), `status`, `rows` (length of a JSON array response, else 1 for a 2xx and 0 otherwise). Never a body, plaintext, ciphertext, query value or header.
- The API returns the stored `entry` bytes (base64url) with `seq`; clients parse and hash those bytes, so time precision cannot break a chain. Admin clients keep the last head they checked per club and log (`localStorage` `getu.logHead.<clubId>.grant` and `.access`, `seq:hash`) and show a fork or truncation as a security warning; a stored head below the anchor's `seq` is replaced by the anchor with «ältere Einträge gelöscht», as spec §9 says.
- `club_log_anchor (club_id, log, seq, hash)`: the last pruned entry per club and log.
- Retention: an hourly job on the owner connection, per club with `withClub` (row-level security is forced, so the owner sets the club too), per log: `n` = the highest `seq` such that every entry up to it has `at` older than 2 years (`at` follows the server clock, which can step back; spec §9); deletes `seq <= n` and upserts the anchor with entry `n`'s `seq` and `hash`, in one transaction. `getu_app` has `SELECT, INSERT` on both logs and `SELECT` on the anchor; `UPDATE` and `DELETE` are revoked in the migration (ADR 0003 S1, S2). Both logs and the anchor are part of the club export and are deleted with the club.

### 4. Support sessions

- `login_session` gains `support_grant_id`. `POST /support/session` (platform admin only) sets it and the session's club to the grant's club; `DELETE /support/session` clears both. Ending a grant clears the club of every session bound to it.
- Under a binding the request pipeline, in this order, before any handler: (1) allow-list: operations that need a chosen club, `GET /me`, `GET`/`DELETE /support/session`, `DELETE /auth/session`, else 403 `forbidden`; (2) methods other than `GET` and `HEAD` 403 `forbidden`, except the two `DELETE` routes; (3) the grant ended or expired: club operations 403 `support_inactive` (new `Problem` code); `GET /club/reseal` stays 403 `forbidden` (ADR 0020 decision 1). The session acts as role club_admin, plus js_coach when the grant has scope 3; its person id is null, so no handler may need one on a `GET` (the server tests call every `GET` of the v2 route table under a support session and expect no 500).
- Access log row: a `preSerialization` hook counts the rows; an `onSend` hook appends the row in its own transaction before the response leaves, and a failed append replaces the response by 500 `internal` without a body. A `GET` has nothing else to commit, so «the same transaction as the request» (§9) holds: no response without its committed row. `DELETE /support/session` and `DELETE /auth/session` append their row in their own transaction, so the unbinding or logout and its row commit together. Refused requests are logged the same way; a refusal in step (1) or (2) never reaches a handler.
- What the log cannot show stays as spec §9 says (offline decryption with the secret key and a copy of the database, a server that leaves rows out).

### 5. Feedback sealed (ADR 0012 decision 5)

- Feedback is sealed to its own key pair, the feedback sealing key (`feedback_pk`, `feedback_sk`; not the `gtfk_` token of `feedback-export`), not the support key (decision for Noah 1): triage runs daily (`pnpm feedback:pull`, the platform feedback page), while the support secret key stays offline and is loaded only during a support session. `feedback_pk` is configured like the support key: `VITE_FEEDBACK_PK`, the Android Gradle property `getu.feedbackPk` (BuildConfig), the iOS build setting `GETU_FEEDBACK_PK` (Info.plist), and the server's `FEEDBACK_PK`. `feedback_sk` lives in `~/.config/getu/feedback.key` on the maintainer's machine for `feedback:pull`, and is loaded into the web's platform feedback page per visit (in memory only).
- Each client seals `text` as `0x01 || crypto_box_seal(utf8(text), feedback_pk)` and an opted-in screenshot as `0x01 || crypto_box_seal(image bytes, feedback_pk)` with `type` plaintext (the suite byte first, spec §1 G5), after a visible notice that the GeTu.club team reads the message; the screenshot checkbox is off by default and warns that it may show other people's data (`swiss`).
- Contract deltas, written into `core.yaml` and `platform.yaml` by pull request 3 (the architect's text here):
    - `POST /feedback`: `text` becomes optional and deprecated; new `textSealed` (`Bytes`, 50 to 20 050 bytes decoded, first byte `0x01`, `x-data-class: personal`); exactly one of `text` and `textSealed` (400 `validation`). `screenshot` becomes deprecated; new `screenshotSealed` (`{type, data}`, `data` the sealed box as base64url, at most 1 MiB plus 49 bytes decoded, first byte `0x01`). The server cannot check a sealed image's type.
    - `Feedback`: `text` deprecated, `""` when sealed; new `textSealed` (`[string, 'null']`, Optional, always sent by the server); `hasScreenshot` unchanged. `GET /feedback/{id}/screenshot` (club) answers 404 for a sealed screenshot and is deprecated; the platform screenshot routes return the sealed box as `application/octet-stream` when sealed.
    - Club admins keep the list with kind, page, time, sender and status, but no longer read text or screenshots (decision for Noah 3).
- The feedback mail never carries the text, a screenshot or the sender's name (ADR 0012 decision 3): «Neues Feedback (<Art>, <Seite>) – lesen auf der Plattform-Seite Feedback», `Reply-To` unchanged.
- While `FEEDBACK_PK` is set the server never stores plaintext feedback: a plaintext `text` or `screenshot` from an older client is sealed by the server before the insert, and a one-time step at start seals every stored plaintext row and nulls it. The server sees what old clients send in clear until the contract; new clients seal on the device.

## Tables

Migrations number globally across core and packets (ADR 0020 «Migrations»); `047` (packet) and `048` (core) are taken, so these start at `049` (`050` went to contests). If another file lands first, each takes the next free number at merge.

- `club_grant_log (club_id, seq bigint, kind text CHECK IN ('grant','end'), grant_id uuid, account_id uuid NULL, scopes smallint[] NULL, until timestamptz NULL, at timestamptz, entry text, hash bytea)`, primary key `(club_id, seq)`; `kind`, `grant_id`, `account_id`, `scopes`, `until` are filled from `entry` for queries; index `(club_id, grant_id)`. No foreign key to `account`.
- `club_grant_wrap (club_id, grant_id, scope smallint CHECK IN (1,2,3), epoch int, wrapped bytea, sig bytea, signer_account_id uuid, created_at)`, primary key `(club_id, grant_id, scope)`, foreign key `(club_id, scope)` to `club_scope`. Not a log: `getu_app` has `SELECT, INSERT, DELETE`.
- `club_support_access_log (club_id, seq bigint, grant_id uuid, account_id uuid, at timestamptz, entry text, hash bytea)`, primary key `(club_id, seq)`, index `(club_id, grant_id)`.
- `club_log_anchor (club_id, log text CHECK IN ('grant','access'), seq bigint, hash bytea)`, primary key `(club_id, log)`.
- `login_session.support_grant_id uuid NULL` (global table, no foreign key: grants live in club tables).
- `feedback.text_sealed bytea NULL`, `feedback.screenshot_sealed bytea NULL`; `feedback.text` becomes nullable; `CHECK (text IS NOT NULL OR text_sealed IS NOT NULL)`.
- Club tables keep the club pattern (`club_id` default, `ENABLE` and `FORCE ROW LEVEL SECURITY`, `club_isolation`, explicit grants); every column gets its class comment.

## Data classes

| Column or property | Class | Why |
|---|---|---|
| `club_grant_log.*` (all ten) | meta | the club's decision to let the platform read, with the granting admin's account id and the reason written for the platform (data inventory «grant log») |
| `club_grant_wrap.club_id`, `grant_id`, `scope`, `epoch`, `signer_account_id`, `sig`, `created_at` | meta | key bookkeeping, as `club_key_wrap` |
| `club_grant_wrap.wrapped` | meta | sealed box to the support key |
| `club_support_access_log.club_id`, `seq`, `grant_id`, `at`, `hash` | structure | ids, times and a hash (data inventory «club_support_access_log») |
| `club_support_access_log.account_id`, `entry` | meta | the support person's account id and name, the route and the object ids it read; no content |
| `club_log_anchor.*` | meta | as the data inventory row |
| `login_session.support_grant_id` | meta | which grant a platform admin's session is bound to |
| `feedback.text_sealed`, `screenshot_sealed` | personal | as their plaintext columns; sealed to the feedback sealing key |
| API (`support.yaml`): `grantId`, `personId` | structure | ids |
| API (`support.yaml`): every other property | meta | as the columns above |
| API (`core.yaml`): `Feedback.textSealed`, `POST /feedback` `textSealed`, `screenshotSealed` | personal | as the columns |
| API (`core.yaml`, ADR 0020 contract additions of 2026-12-23): `PlanPreview.skipped[].calendarEntryId`, `trainingId`; `Clash.groups[].trainingId`, `groupId`; `PlanItem.trainingId`, `groups[].groupId`; `CoachName.personId`; `AttendanceDay.groups[].courseFunctions[].personId`, `rowId` | structure | ids of rows the client already lists |
| API (`core.yaml`, same): `AttendanceDay.groups[].courseFunctions[].function`, `functionCt` | personal | `js_course_function.function` and its `_ct` (ADR 0020 decision for Noah 1 (b)), now served to the coaches of that attendance day, who already see the copied function of saved leaders |
| Device: web `localStorage` `getu.logHead.<clubId>.grant`, `.access` | meta | copies of a log head, for fork detection |

## Migrations: expand, migrate, contract

1. **`049_support_grants.sql`** (core, pull request 2; only adds): the four club tables, `login_session.support_grant_id`, comments, grants and revokes.
2. **`051_feedback_sealed.sql`** (core, pull request 3; only adds): the two `feedback` columns, `text` nullable, the check.
3. **`<n>_feedback_plaintext_drop.sql`** (core, pull request 8, the next free number then): a precondition that raises while any row has `text` or `screenshot` set; then drops `feedback.text` and `feedback.screenshot` and makes `text_sealed` `NOT NULL`.

| Step | Ships in | Schema | Wire | Released apps see |
|---|---|---|---|---|
| Grants | the server release of pull request 2, with the web of pull request 4 | `049` | `support.yaml` joined; `support_inactive` | nothing: new routes only; the web hides the grant button while `VITE_SUPPORT_PK` is empty |
| Feedback, expand | the server release of pull request 3 (with `FEEDBACK_PK` set on the hosts first) | `051` | `textSealed`, `screenshotSealed`; plaintext deprecated | old builds keep sending plaintext; the server seals it before storing; club admins no longer see text |
| Feedback, migrate | web (pull request 5) with that release, then the Android and iOS builds of pull requests 6 and 7; then `minAndroidVersion` and `minIosVersion` raised to them | none | none | after the raise, older builds: 426 |
| Feedback, contract | pull request 8, after the raise and after the start-up step reports no plaintext row | `<n>` | `text` and `screenshot` removed from `POST /feedback` and `Feedback`, the club screenshot route removed | below the minimum: 426 |

- Rollback: `049` and `051` only add, the previous tag runs on them (a previous tag stores plaintext feedback again, which the start-up step re-seals after the roll forward). `<n>` drops columns: once it has run, the ADR 0014 decision 9 dump restore; its precondition stops the start with the schema intact.

## Web screens

- **Admin › System › Supportzugriff** (wireframe `docs/wireframes/Supportzugriff-Handy.dc.html`, club_admin): the active grants with «Zugriff beenden»; «Supportzugriff erlauben» opens the dialog (scopes as «Vereinstexte und Pläne» 1, «Personen und Kontaktangaben» 2, «J+S-Angaben» 3; duration; reason, required); the list of grants (Aktiv, Abgelaufen, Beendet) from the verified grant log, each with its reads from the verified access log («Support (<account_name>) las <Seite>», the page named from the route; query values are never logged, so no week or date range); the chain check runs on each visit and shows a fork as a security warning. The wireframe's «Einstellung … Plattform-Hinterlegung» line is not shown: escrow state stays outside these logs (ADR 0020 decision for Noah 2).
- **Support mode** (platform admins only): the platform page «Support» lists `GET /support/grants`; «Sitzung öffnen» asks for the support sheet, checks it against `VITE_SUPPORT_PK`, calls `POST /support/session`, verifies the grant and each wrap against the club's verified roster (§6.2 first rule for the signer; trust on first use for the roster, no stored head), opens the wraps and runs the normal club screens read-only: a fixed banner «Supportsitzung <Verein> · nur lesen · bis <Zeit>» with «Sitzung beenden», every write control hidden, fields of scopes not granted shown as «nicht freigegeben». A reload asks for the sheet again (`GET /support/session`); `support_inactive` ends the mode with a notice.
- **Platform › Feedback**: asks for `feedback_sk` once per visit, opens `textSealed` and sealed screenshots in memory.

## Pull requests

In this order; each names its owner, files and check. Checks always include the CLAUDE.md set for the touched areas. Stealth phase: one light review per change, the full review before v1.

0. **Spec 0.4** (`security`, Opus, docs only). `docs/security/crypto-spec.md` §9: decisions 1 to 4 (no Ed25519 support half, grant and grant-wrap formats and contexts, log entry keys with `account_name`, the session allow-list and pipeline order), the feedback sealing key in §9 and §3; `docs/security/threat-model.md`: the residual risks below. Check: `zensical build --strict`.
1. **Support vectors** (coder-web, Sonnet). Owns `crypto/vectors/generate.mjs`, new `crypto/vectors/v1/support.json`, `crypto/vectors/README.md`: a grant and its signature, a grant wrap and its signature, a five-entry grant log and a five-entry access log with hashes, the same logs after pruning two entries with the anchor, a sealed feedback box. Check: generate twice without `git diff`; `pnpm test`; one changed hex digit fails it.
2. **Grants on the server** (coder-api, Sonnet). Owns `apps/api/migrations/049_support_grants.sql`, new `apps/api/src/support.ts` (the routes of `support.yaml`, the chain append, the expiry worker, the pruning job), `auth.ts` (the support branch of the session and role check), `app.ts` (the pipeline of decision 4 and the two hooks), `features.ts`, `server.ts` (start the worker on the app pool and the job on the owner pool), `compose.yaml` (`SUPPORT_PK`), `package.json` (`api:bundle` joins `api/v2/support.yaml`), `api/v2/core.yaml` (`support_inactive` in `Problem`), `api/v2/openapi.yaml`, tests. Check: `pnpm stack:test-db && pnpm test`; redocly lint of both contracts and `support.yaml`; `node tools/contract-subset.mjs`; `pnpm api:bundle` leaves no diff. Tests: a non-`GET` under a support session is 403 before the handler and logged; every `GET` of the v2 route table under a support session is not 500 and writes one row; a failing log insert gives 500 without a body; an expired grant is refused before the worker ran; ending a grant deletes its wraps, sets `rotate` and unbinds sessions; a wrap at an old epoch 409 `key_epoch_stale`; a grant signed by a non-admin 403; a `support_pk` other than `SUPPORT_PK` 400; the chain verifies after concurrent requests; pruning leaves a verifiable chain from the anchor; `getu_app` has no `UPDATE` or `DELETE` on the logs and no write on the anchor; a non-platform-admin cannot open a session; a support session sees no other club and no platform route.
3. **Feedback sealed on the server** (coder-api, Sonnet). Owns `apps/api/migrations/051_feedback_sealed.sql`, `feedback.ts` (sealed fields, server sealing of plaintext, the mail without text and name), `platform.ts` (export and screenshots), the start-up sealing step, `compose.yaml` (`FEEDBACK_PK`), the deltas of decision 5 in `api/v2/core.yaml` and `api/v2/platform.yaml`, `api/v2/openapi.yaml`, tests. Check: as 2; tests: with `FEEDBACK_PK` no row keeps plaintext; the mail has no text or name; the club list has no text.
4. **Grants in the web** (coder-web, Sonnet; `swiss`). Owns the Supportzugriff screen, support mode, `apps/web/src/crypto/` (grant building, chain check, support keyring), the `support-key` script, `VITE_SUPPORT_PK`. Check: `pnpm test` (with `support.json`), `pnpm build`.
5. **Feedback sealed in the web** (coder-web, Sonnet; `swiss`). The feedback form's notice, opt-in screenshot, sealing; the platform feedback page with the key. Check: `pnpm test`, `pnpm build`.
6. **Feedback sealed on Android** (coder-android, Sonnet; `swiss`) and 7. **on iOS** (coder-ios, Sonnet; `swiss`): notice, opt-in screenshot, sealing, the build setting. Check: `pnpm android:test`, `pnpm ios:test`, each with the sealed-box case of `support.json`.
8. **Feedback contract** (coder-api, Sonnet). Owns `<n>_feedback_plaintext_drop.sql`, the plaintext removed from contract and server, the migration test (a plaintext row stops the start, schema intact). Check: as 2.

Outside the code repository: `pnpm feedback:pull` opens `textSealed` and sealed screenshots with `~/.config/getu/feedback.key`; `SUPPORT_PK` and `FEEDBACK_PK` go to the hosts' env files before pull requests 2 and 3 deploy; the production web build gets `VITE_SUPPORT_PK` and `VITE_FEEDBACK_PK` (the escrow key is wired: build input `ESCROW_PK`, set in production since 2026-12-27).

Privacy items: inventory rows for the tables above (written with this record); record (`docs/legal/06`): a new activity «Supportzugriff» (purpose, the access log, 2-year retention) and the feedback activity (sealed, club admins no longer read it); `05` §2 and §3 (what the platform sees under a grant; grant reason and access log), `code/docs/transparency.md`.

## Decisions for Noah

Accepted by default under the standing approval; each can be reversed before its pull request.

1. **Feedback sealing key.** Its own key pair (recommended), or the support key as ADR 0012 decision 5 says. The support key would have to be on disk for `feedback:pull` every day, against spec §9 («kept offline»). The code is the same; only the configured value differs.
2. **No Ed25519 half of the support key.** Nothing is signed by support; a half that exists unused is one more secret to keep.
3. **Club admins lose feedback text.** Feedback is addressed to the platform (`webmasterEmail` is a platform setting); sealing it also to the club's `people` key would keep the club's feedback page but show members' messages to every club admin. Recommended: platform only.

## Not in this record

- Wraps of older epochs to the support key, and new wraps after a rotation during a grant: an admin creates a new grant.
- Shamir or hardware-token storage of the support secret key; a separate «support» flag beside `platformAdmin`.
- Escrow state in these logs (ADR 0020 decision for Noah 2).
- The club export ZIP of §9: its own record with M7 account deletion.

## Residual risks (for the threat model)

- Anyone with the support secret key and a database copy, backup or the wraps reads offline without a log row; a malicious server can leave rows out; the chain only detects changes to rows a client has already seen; a fork older than 2 years can hide behind an anchor (spec §9).
- Until the admin client rotates after the end, writes still use the epoch the support key holds.
- Until R3 plaintext is still served, so a grant's scopes bind only after R3 (ADR 0020).
- `reason` and `account_name` are plaintext; an admin may type a name into the reason.
- Until pull request 8, old builds send feedback in clear and the server seals it.

## Alternatives

- The admin's client signs each log entry, like the roster: every append would need the head, and the expiry has no admin to sign. Rejected for server-built entries with the signed grant nested.
- Grant state in its own mutable table: a second source beside the log. Rejected; the log plus `club_grant_wrap` is the state.
- One active grant per club: a rule and an error code for nothing the support flow needs. Rejected.
- Logging in the handler's own transaction: every handler would change. Rejected for the hooks; a `GET` has nothing else to commit.
- Sealing feedback on the server only: the server would read every message. Rejected; the server seals only what old builds send in clear.
