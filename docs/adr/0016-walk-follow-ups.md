# ADR 0016: Platform users, password rule, names, «nicht erfasst», catch-up list

Status: proposed · Date: 2026-12-11, revised 2026-12-12 after review and re-review · Deciders: the maintainers (approve migrations) · Reviewed by: security (change first, applied), reliability (revise, applied), privacy (approve with changes, applied) · Noah decided the open points on 2026-12-11 and 2026-12-12 (section «Decided by Noah»)

## Context

Five requests from the walk on the test server. What exists today:

- **Platform.** `/plattform` (web only, CONTRIBUTING) lists clubs, a club's members with login (`GET /platform/clubs/{id}/members`, `PlatformMember` with e-mail and highest role), the platform admins, and looks up one account by exact e-mail (`GET /platform/accounts`). `account` is global (e-mail, login state, `platform_admin`); a person is per club (`person.name`, `roles`, `account_id`). The platform scope reads `account` but not the club tables, so club data is read club by club in `withClub` (as `allFeedback` in `platform.ts` does).
- **Passwords** are set in one place only: `POST /auth/invites/{token}` (`acceptInvite`, purposes `invite` and `reset`; «Passwort vergessen» sends a `reset` link). There is no change-password route. The only rule is length ≥ setting `passwordMinLength` (platform setting, 8 to 128, default 10), answered with 400 `validation`; the body allows up to 1000 characters. Only the web has the invite page. The invite token leaking into the request log (security review finding 2) is fixed separately in the commit «api: request logs carry the route pattern, not invite or device tokens», which also ships the Caddy error-log filter.
- **Names.** `person.name` is one free-text field per person and club (class `personal`, sealed in phase 4). The seed uses first names only. The NDS sheet splits it (`splitName` in `nds.ts`: first word, rest), mails greet the first word, and web, Android and iOS cut `name` at the first space in a few places («Hoi Lea», «Erfasst von Lea»). The NDS import (`/people/js-numbers/import`) reads first and last names from the NDS file and matches them against `name`. The account has no name of its own (`accountName` in `clubs.ts`).
- **Attendance state.** `attendance_group` has one row per date and group when the group is recorded. `empty` (migration `020`) means «Kein Training / niemand da». No row means not recorded: the group is a gap (`gaps()` in `attendance.ts`: last `GAP_DAYS` = 14 days, ended sessions), it is in the push reminders (`reminders.ts`), in the calendar's `open` count and in the J+S preview's `not_recorded` warning. `empty` groups are left out of the NDS file (`buildAwk`), of the J+S preview counts (`js.ts`) and of pay (`pay.ts`), and the sheet export shows them as «kein Training».
- **Tasks.** `GET /me/tasks` is head_coach only and lists the gaps of the last 14 days with `mine`; the head coach's start screen shows its count. Plain coaches record attendance too (`/attendance` is role coach).
- v1 is frozen (ADR 0014 decisions 4 and 11): no new v1 path, field or enum value. These features use v2 only. Released v1 Android builds keep working. Their v1 answers only change content (decision 3). The v2 native apps carry the daily tasks only, so they have no admin screens and no invite page.
- The previous server tag must keep running on the new schema for a rollback (ADR 0014 decision 9). Both migrations here are written so that it does (decisions 3, 4 and «Rollback»).

## Decision

### 1. Plattform › «Benutzer»

`GET /platform/users`, platform admin only. It returns every `account` row, sorted by e-mail (accounts without one last, by id): `{ accountId, email, platformAdmin, login, clubs: [{ clubId, clubName, personId, role }] }`. There is no name, no last login and no creation time (decided by Noah).

- `login`: `locked`, `active` (has a password), `invited` (an open invite of purpose `invite` or `reset` for one of its persons; `verify_email` links do not count) or `never`, in that order of precedence. These are the values of `PlatformMember.login`.
- `clubs`: the account's persons that have a coach role (`coach`, `head_coach`, `club_admin`), as in the members list, sorted by club name. `role` is the highest role (`MemberRole`), so a club admin shows as `club_admin`. An account in no club has `clubs: []` and is still listed, so orphaned accounts are visible.
- Implementation: the accounts come from one `withPlatform` query with an explicit column list (`id, email, platform_admin, login_locked, password_hash IS NOT NULL`). For each club, one `withClub` query reads its coach-role persons with an account (`id, account_id, roles`) and their open invites, and the results are merged in memory. This is the pattern of `allFeedback`, so row-level security still guards the club tables. A test asserts that the response keys equal the contract's properties, so no column leaks by accident.
- **Audit:** every call writes one `platform_audit` line: actor, area `members`, action `users.list`, text «Benutzerliste geöffnet», no target club and an empty `detail`. It records who looked, not what they saw. The web fetches the list once per page visit (no refetch on window focus), so the log is not flooded.
- There is no paging and no server search; the web filters locally. `shortcut: one request returns every account, add a cursor when the platform passes about 2000 accounts.`
- **Privacy:** the list shows the e-mail, the clubs with the highest role, and the login state of every account to platform admins. Platform admins can already see all of this per club (`listPlatformMembers`), and they can look up any address. The new route therefore adds a cross-club view and no new data. Platform admins need it to find an address across clubs, to spot accounts without a club and to check who is club admin where. Names are left out (Noah), so the list carries no `personal` data.
- The web adds a page on `/plattform` with a search field (e-mail, club). It is web only, like all of `/plattform`.

### 2. Password rule

The API is the authority. The check is in `acceptInvite`, the only place where a password is set, so it covers both invites and resets. It is one pure function `passwordProblem(pw, { minLength, words })` in `password.ts`, with a unit test.

- **Normalisation.** For every comparison, the password is NFKC-normalised and lower-cased. The hash is made of the password exactly as sent (scrypt, unchanged), so existing passwords keep verifying.
- **Length** is counted in Unicode code points of the password as sent, on the server and in the web. The minimum is setting `passwordMinLength`, default 10, unchanged (Noah). The maximum is 128. The code enforces it on v1 and v2 with 400 `validation`, and the v2 contract states it as `maxLength`. There are no composition rules: no required digits, case or symbols. Spaces and all printable characters are allowed. The password is never truncated.
- **Common.** The password is refused when its normalised form is on the list. It is also refused when its core is on the list: the normalised form with leading and trailing digits and symbols removed, so «Schatz2024!!» gives «schatz». A password that is one character repeated is refused too. The list has two parts, loaded once:
    - SecLists `10-million-password-list-top-100000` (MIT), entries of 4 or more code points;
    - a short German supplement written for this project: passwort, hallo, schatz, fussball, turnen, sommer, winter, sonne, hund, katze, schweiz, zürich, bern, geheim, liebe, familie, gym, turnverein. The supplement is meant to grow.

    The list is stored as `apps/api/src/data/common-passwords.txt`, with its sources and licences on the first lines. No password and no hash prefix leaves the server.
- **Personal.** The tokens are the e-mail's local part, the person's first and last name, the club's name and the legacy username. Each is NFKC-normalised, lower-cased and split on every non-letter. Tokens of 3 or more code points count, plus «getu». Every token is removed from the normalised password with split and join (no `RegExp`, so no user text becomes a pattern). When fewer than `passwordMinLength` code points remain, the password is refused. A passphrase that only contains one of these words still passes. `shortcut: the name check needs the plaintext names on the server; phase 4 moves the whole rule and the list into the clients.`
- **Answer.** v2 answers 400 `password_weak` with `reason`: `too_short`, `common` or `personal` (an open set). v1 answers 400 `validation` with no reason, because v1 has no new codes.
- **Clients.** Only the web sets passwords. The invite and reset page shows the rule before the user types: «Mindestens N Zeichen. Keine häufigen Passwörter, nicht deine E-Mail-Adresse oder dein Name.» It shows one message per `reason`, and «Passwort zu schwach» for a reason it does not know. The web checks only the length itself (code points, at most 128) and leaves the list to the server.
- **Existing passwords** are left alone. The rule applies at the next invite or reset. Login does not check old passwords (rejected below).
- **Phase 4.** The server never sees the password any more (ADR 0008 decision 2), so the rule and the list move into the three clients, behind the same reasons.

### 3. First name, last name, display name

**Model.** `person` gets `first_name text NOT NULL DEFAULT ''` and `last_name text NOT NULL DEFAULT ''`, both class `personal`. The defaults stay until the contract step, so the previous tag can still create people. `person.name` keeps its column and its class, and from now on it holds the **display name**. The display name is derived and stored, and nobody edits it directly. Every query that reads `p.name` therefore keeps showing the right name without a change, and the wire field `name` (`PersonRef`, `Person`, `Me`, logs) keeps its meaning of «what the screen shows». The full name is `first_name || ' ' || last_name`, trimmed.

**Rule** (per club, over all of the club's persons, archived participants included, because they show up in old attendance and exports; comparison is NFKC, trimmed and case-insensitive):

- A person whose first name no other person of the club shares: the display name is the first name.
- Otherwise: the first name, a space, the shortest prefix of the last name that no other person with the same first name shares, and a dot: «Lea Z.», «Lea Zi.» next to «Lea Zü.». Formally, the prefix length is 1 plus the longest common prefix with any other last name in that first-name group.
- When that prefix is the whole last name, there is no dot («Lea Zi» next to «Lea Zimmer.»). An empty last name gives the first name alone («Lea» next to «Lea Z.»).
- Two persons with the same full name both show the full name. `shortcut: identical full names stay identical, the admin tells them apart by editing a name.`

**Database objects** (all in the migration, all `SECURITY INVOKER`, so row-level security applies to them like any app query):

- `person_display_names(club uuid)`. A null club does nothing. Its steps:
    1. `pg_advisory_xact_lock(hashtext('person_names:' || club))`. The lock is re-entrant within a transaction, so it is harmless when the lock trigger below already holds it.
    2. `set_config('getu.names_sync', 'on', true)`.
    3. One `UPDATE person SET name = <rule> WHERE club_id = club AND name IS DISTINCT FROM <rule>`, so rows that already match are not written.
    4. `set_config('getu.names_sync', 'off', true)`.

  The flag tells both triggers that this update only writes display names, so the function is also safe to call directly, which the migration and a test do.
- Statement trigger `person_names_lock`, `BEFORE INSERT OR DELETE OR UPDATE OF name, first_name, last_name ON person FOR EACH STATEMENT`. It takes the same advisory lock before the statement locks any row.
    - Two writers of one club therefore queue on the advisory lock first. Neither can hold a row the other's recompute needs, which rules out a deadlock between the row locks and the recompute.
    - The trigger alone does not guarantee this. A path that locks a person row before writing a name column takes the row lock in an earlier statement, before the trigger runs: `SELECT … FOR UPDATE` in `updatePerson`, `removePerson`, and the participant `PATCH` and `POST`. Every such path therefore takes the same club advisory lock first, through one helper `lockNames(c)` in `people.ts`. The advisory lock is re-entrant, so the trigger's second take is harmless.
    - In READ COMMITTED the second writer then sees the first one's rows, so two new «Lea»s both end up as «Lea X.».
- Row trigger `person_split_name`, `BEFORE INSERT OR UPDATE OF name ON person FOR EACH ROW`. While `current_setting('getu.names_sync', true) = 'on'` it returns `NEW` unchanged: never NULL, which would cancel the write. Otherwise it fills `first_name` and `last_name` from `name` when one of these holds:
    - `NEW.first_name = ''`: an insert from the previous tag, which knows no first name;
    - on an update, `name` changed while `first_name` and `last_name` did not: a rename from the previous tag, or a v1 rename.

  The split is the one of `splitName`: trim, split on any run of whitespace, the first word is the first name and the rest, joined with single spaces, is the last name. This keeps the previous tag, and v1 renames in this release, working without any split code in TypeScript.
- Statement trigger `person_names_sync`, `AFTER INSERT OR DELETE OR UPDATE OF name, first_name, last_name ON person FOR EACH STATEMENT`. It does nothing while `current_setting('getu.names_sync', true) = 'on'`. Otherwise it runs `person_display_names(nullif(current_setting('app.club_id', true), '')::uuid)`.
- **Why there is no recursion.** The function's own `UPDATE … SET name` fires the triggers again, with `getu.names_sync` on:
    - `person_split_name` returns `NEW` unchanged, so the display name «Lea Z.» is never split into a last name «Z.»;
    - `person_names_sync` returns without calling the function;
    - `person_names_lock` re-takes a lock the transaction already holds.

  Each app statement therefore runs the function exactly once, and a direct call is as safe as a call from the trigger. Using the flag instead of `pg_trigger_depth()` is what makes the direct call safe: called directly, the function runs at depth 0, so its update would fire the triggers at depth 1, where a depth check would not hold them back.
- The trigger covers every write path: people, participants, `addMember`, `createClub`, seed, the CLIs and deletions, where another person's name can get shorter. Every one of them runs in `withClub` with `app.club_id` set. The CLIs (`club-cli`, `bootstrap-cli`) already write through `createClub` in a club scope. A person write in the platform scope would not update display names. None exists, and a test pins that `addMember` and `createClub` produce display names.
- Phase 4 seals the names. The rule then moves into the clients, and the triggers and the function go.

**Migration `<next>_person_names.sql`** (core, one transaction with the chain):

1. `SELECT set_config('row_security', 'off', true)`, as in `032` and `034`.
2. Add `first_name` and `last_name` (`NOT NULL DEFAULT ''`) with their class comments.
3. Backfill with the split above. A `NOTICE` counts the multi-word names (non-empty `last_name`) and the single-word ones.
4. Create the function.
5. Loop over the clubs: `set_config('app.club_id', id, true)` and `person_display_names(id)`.
6. Create the three triggers last. The backfill and the first run of the function then cannot fire them at all, independent of the flag. Created before step 5, a bug in the flag check would re-split every collided name («Lea Z.» into last name «Z.»).

**What changes for users.** `name` changes only where first names collide. The seed has unique single first names, so its v1 golden answers stay the same, except where a seeded full name such as «Test Umsteiger» becomes «Test» (the reviewer checks that the diff is only that). Release note: from this release, two people of a club with the same first name show as «Lea Z.» and «Lea M.», also in the released apps.

**Lock duration.** The migration rewrites `person` once and adds columns with constant defaults, which is metadata only. It holds a short lock on `person` and `attendance_group`. Deploy at a quiet hour, outside training evenings; both files are short.

**Editing.** First and last name can be edited where `name` can be edited today: by a club_admin (`PATCH /people/{id}`) and by a head_coach (`PATCH /participants/{id}`). v2 bodies send `firstName` and `lastName`, both required on create, `minLength: 1`, up to 100 characters, trimmed. A migrated person can keep an empty last name until it is edited, and a patch cannot clear a last name. The display name is never sent, and it cannot be edited: there are no nicknames (Noah). These operations are called by the web only, so the web and the API change together without a compatibility step. The same applies to the platform: `createPlatformClub` gets `adminFirstName` and `adminLastName` instead of `adminName`, and `addPlatformMember` gets `firstName` and `lastName` instead of `name`, needed only for a new address. A new insert writes `name = first_name`, and the statement trigger sets the display name.

**v1** keeps `name`. A v1 create or rename writes `name`, and the row trigger splits it. A v1 `PATCH` changes nothing when the sent `name` equals, case-insensitively after trimming, the person's current display name, first name or full name. An old app that sends back what it showed («Lea Z.», «Lea») therefore cannot overwrite the last name. The comparison ignores case, so a case-only correction through a v1 client («lea» to «Lea») also has no effect; v2 clients edit the first and last name directly. v1 responses carry the display name.

**Where names show** (the display name everywhere, except where marked):

- Daily screens on web, Android and iOS: plan, board, slots, absences, attendance, Leitung, log, Einsätze. These need no change, except that the three clients stop cutting a name at the first space where it names another person: «Erfasst von …», «Leitung von …», the «who» of the attendance log (`apps/web/src/Anwesenheit.tsx`, `attendance.ts`, `TrainingCard.tsx`; `AnwesendScreen.kt`, `logic/Attendance.kt`, `PlanScreen.kt`; `AnwesendCards.swift`, `PlanSheets.swift`). Greetings («Hoi …») keep cutting `Me.name`, which yields the first name.
- Admin lists and edit dialogs (web: Personen, Turner:innen, platform members): the full name, plus a hint «Nachname fehlt» while the last name is empty. `Person` and `Participant` get `firstName` and `lastName`.
- Files that leave the app use the full name. The NDS sheet export writes Nachname and Vorname from the columns (`splitName` goes). The pay CSV (`buildPayCsv`) writes the full name. The AWK file has no names.
- NDS import: it matches the file's first and last name against `first_name` and `last_name` (both orders, normalised as today), not against `name`.
- Mails: «Hoi» without a name since ADR 0012 decision 3 was accepted (2026-12-27); before that «Hoi <first_name>».
- Audit and attendance log texts: a snapshot of the display name at write time, as today.

### 4. Attendance «nicht erfasst»

**State.** `attendance_group` gets `skipped boolean NOT NULL DEFAULT false` (class `structure`). A row with `skipped` means: the training took place, but who was present was not recorded, and nobody claims it. The group is not a gap.

- There is no CHECK. A row trigger `attendance_group_empty_wins`, `BEFORE INSERT OR UPDATE`, sets `skipped := false` whenever `empty` is true. The previous tag knows only `empty`, and its writes therefore win without failing.
- **Effective state:** a group is shown and exported as skipped only when `skipped` is set **and** it has no attendance rows. Names beat skipped. This covers a save from the previous tag, which adds names but cannot clear the flag. One SQL fragment in `attendance.ts` defines this, and `nds.ts`, `js.ts` and the day view use it.

**Wire (v2).** The `saveAttendance` group gets `skipped`:

- `skipped: true` needs nobody present after the save (else 400 `validation`) and cannot be combined with `empty: true` (400 `validation`). A Leitung may be saved on a skipped group.
- **What clears it:** names added to the group, `empty: true`, or `skipped: false`.
- **What keeps it:** a save that only changes the Leitung, `empty: false`, a save without `skipped`, and saves of other groups.

The day's group gets `skipped`, and a log entry gets `skipped`. Both are optional and always sent, the house form for added fields.

**Effects:**

- Gaps, `/me/tasks`, push reminders, calendar `open`: a skipped group is not open. The current «no row» test already does this, so no query changes.
- Calendar `recorded`: counts skipped groups, which are saved.
- NDS file (AWK): skipped groups are left out, the same as `empty`. There is no participant list, and an activity with leaders only would be a false J+S report.
- Sheet export: one row with Status `nicht erfasst` and an empty Rolle and name, plus the saved Leitung rows.
- J+S course preview: a skipped group stays in `not_recorded`, because the course is missing that activity, and it is left out of the recorded counts.
- Pay: a saved Leitung on a skipped group counts as an Einsatz, because the training took place (Noah). `pay.ts` needs no change: it excludes `empty` only.
- Audit: the attendance log line reads «Marco · Tu 1: nicht erfasst» with `detail.skipped = true`. There is no `audit_log` entry, the same as for `empty`.

**v1** shows a skipped group as recorded with nobody present and `empty: false`. It does not show it as «Kein Training», because that is the claim Noah does not want. A v1 save that adds names undoes it, by the same clearing rule.

**Migration `<next>_attendance_skipped.sql`** (core): `set_config('row_security', 'off', true)`; the column with its class comment; the trigger. Existing rows are not skipped. It combines with ADR 0015's `session_id` in either order.

**Clients.** Web, Android and iOS each add a third choice to a group's card. Today a card has «Kein Training / niemand da». It gets a Segmented control with «Anwesenheit», «Kein Training», «Nicht erfasst», or a second action next to the existing one. Older v2 native builds ignore the field and show such a group as recorded with nobody present. No minimum client version is needed.

### 5. Catch-up list on Anwesenheit

`GET /me/tasks` (v2) opens to role coach and takes an optional boolean `catchUp`. Plain coaches record attendance and need the list. Their start screen does not show a task badge, because the clients keep showing it for head coaches only. v1 keeps head_coach and 14 days.

- Without `catchUp`: the last 14 days, as today. The count badge and the push reminders keep this.
- With `catchUp=true`: from the **start of the current J+S course** (Noah). This is the earliest `date_from` of the club's non-archived J+S courses whose period contains today (Europe/Zurich). With no such course, it is the beginning of the current season (club setting `season`, default 1 August, `GET /settings/season`). J+S courses follow the season, so the fallback covers the same span in a club without J+S. The start is never earlier than today minus 400 days, so a mistyped course date cannot make the query unbounded. The window ends with the sessions that have already ended, as today.
- The window is a date range for the whole club, not limited to the course's groups. Gaps are a club-wide duty, and the course scope is about to change (ADR 0015). Plain coaches cannot read J+S courses, so the server computes the start; only the date range reaches them, no course data.
- Why a flag and not `days` or a date: the client knows neither the course nor its start, and a flag is the smallest contract that lets the server decide. `gaps()` takes a start date instead of `GAP_DAYS`, and one helper (`catchUpStart`, in `attendance.ts`) computes the course or season start and the 400-day floor.

On Anwesenheit, web, Android and iOS get a switch «Kalender | Offen». «Offen» lists the open groups from `/me/tasks?catchUp=true`, newest first. «Nur meine Gruppen» uses `mine`, as on the calendar. A tap opens that date's day view. Recording a group, or marking it «nicht erfasst», removes it from the list.

### 6. Data classes

| Column or field | Class | Why |
|---|---|---|
| `person.first_name`, `person.last_name` | personal | parts of a person's name, sealed with `name` in phase 4 |
| `person.name` | personal (unchanged) | now the derived display name |
| `attendance_group.skipped` | structure | a flag on a date and group, like `empty` |
| wire `Person.firstName`, `lastName`, `Participant.firstName`, `lastName`, create and patch bodies, platform `adminFirstName`, `adminLastName`, `firstName`, `lastName` | personal | from the columns above |
| wire `PlatformUser.email`, `platformAdmin`, `login` | meta | `account` columns and login state |
| wire `PlatformUser.clubs[].clubId`, `personId`, `role`, `clubName` | meta / structure | ids, roles and club name, as in `PlatformMember` and `PlatformAdmin` |
| wire `AttendanceDay.groups[].skipped`, log `skipped`, save `skipped` | structure | the flag |
| wire problem `reason` | meta | a code, no user data |
| `platform_audit` line `users.list` | meta | actor and time only |

## Security

The review asked for a change first; everything below is now in the decisions.

- The display-name function and triggers run with the caller's rights (`SECURITY INVOKER`), act on one club named by `app.club_id`, and do nothing without one. They therefore cannot touch another club's rows, under any role, the owner included. The migration sets the club explicitly for each run.
- The password rule compares NFKC-normalised, lower-cased text and hashes the password as sent. It counts code points and enforces 128 in code on both API versions. It uses a local list (SecLists entries of 4 or more code points, plus a German supplement) and strips leading and trailing digits and symbols. It removes personal tokens with split and join, never with a user-built regular expression. Only v2 tells the reason. The name check is a pre-phase-4 shortcut: in phase 4 the rule and the list move into the clients.
- The platform user list reads an explicit column list and coach-role persons only, ignores `verify_email` links, and asserts its keys against the contract. It shows no names and logs every opening.
- `catchUp` is bounded to 400 days.
- The invite-token log leak is fixed by the commit «api: request logs carry the route pattern, not invite or device tokens», which also ships the Caddy error-log filter. It is not part of this record.
- The threat model gets the new lines listed in pull request 8.

## Releases (expand, migrate, contract)

0016 ships before ADR 0015. Migration numbers are assigned at merge: the highest applied number plus one, never filling a gap. ADR 0015's files therefore get numbers above this record's.

| Step | Ships in | Schema | Wire | Old apps see |
|---|---|---|---|---|
| Expand | the first server and web release after the v2 production release (M2), before ADR 0015's migrations | `<next>_person_names`, `<next>_attendance_skipped` | v2 additions above; web uses them in the same deploy | released v1 Android: display names («Lea Z.» for shared first names), skipped groups as recorded with nobody, no other change. v2 native builds: unchanged screens, skipped groups as recorded with nobody, ignored new fields |
| Migrate | the next Android and iOS store builds | none | none | the third state, the «Offen» list, full display names in «Erfasst von» |
| Contract | the v1 contract release of ADR 0014 decision 3 | drop `person_split_name` and the `DEFAULT ''` of `first_name` and `last_name` (v1 renames are gone) | none | 426 `client_outdated`, as planned for v1 |

### Rollback

Both files run in the one transaction of the chain (ADR 0014 decision 5). If either fails, the previous schema is intact and the previous tag runs unchanged.

Once they have run, the previous tag still runs on the new schema:

- Its inserts get `first_name` and `last_name` from the row trigger.
- Its renames split through the row trigger.
- Display names stay up to date through the statement trigger.
- Its attendance saves write `empty`, which wins over `skipped` through the trigger, and its added names beat `skipped` through the effective state.
- It never reads the new columns.

A rollback is therefore a redeploy of the previous tag, with no dump restore and no data loss. Rows written meanwhile keep their new columns, and the next forward deploy reads them as they are. While the previous tag runs, v2 fields it does not know (`skipped`, `firstName`) are not served. The web of the same tag goes back with it.

## Pull requests

In this order. A migration pull request also gets `security`, `reliability`, `privacy` and Noah's approval. Every check includes `pnpm stack:test-db && pnpm test`.

0. **Contract** (architect, done with this record): `api/v2/core.yaml`, `auth.yaml`, `platform.yaml`, the bundle; the numbering note in ADR 0015.
1. **API: names** (coder-api, Sonnet; plus `security`).
   - Owns: `apps/api/migrations/<next>_person_names.sql`, `people.ts`, `auth.ts` (people routes, the v1 rename that changes nothing), `gymnasts.ts`, `clubs.ts`, `platform.ts` (body fields), `nds.ts` (sheet columns, import match), `pay.ts` (CSV full name), the mail callers (first name), `seed.ts`, `test/migration.test.ts`, and new `test/names.test.ts`.
   - Tests:
     - Lea, Lea Z., Lea Zi./Zü., an empty last name, identical full names, case, NFKC.
     - A delete shortens other names.
     - The rule stays inside one club.
     - On the owner connection, two clubs that share a first name are each computed alone, and with no `app.club_id` nothing happens.
     - Two parallel inserts of «Lea» in one club both end disambiguated.
     - Two parallel writers of one club (an insert and a rename) both commit, without a deadlock.
     - Migration test: two persons with the same first name and different full last names keep their full last names after the migration, and their display names are «Lea Z.» and «Lea M.».
     - Calling `person_display_names` directly leaves `first_name` and `last_name` unchanged and is idempotent (a second call writes no row).
     - An insert and a rename that set only `name` (the previous tag) fill first and last.
     - The backfill splits on any whitespace.
     - A v1 PATCH with the display name, the first name or the full name in any case keeps the last name.
     - `addMember` and `createClub` produce display names.
     - The sheet export uses the columns.
     - The v1 golden diff contains name changes only.
2. **API: attendance and tasks** (coder-api, Sonnet).
   - Owns: `apps/api/migrations/<next>_attendance_skipped.sql`, `attendance.ts` (save, load, log, the effective-state fragment, `gaps(from)`, `catchUpStart`), `reminders.ts` (role coach on v2, `catchUp`), `nds.ts`, `js.ts`, and their tests including a pay test.
   - Tests:
     - `skipped` needs nobody present.
     - `skipped` plus `empty: true` is 400.
     - Added names, `empty: true` and `skipped: false` clear it.
     - A Leitung-only save and `empty: false` keep it.
     - Saving group A keeps skipped group B skipped.
     - A row written the old way (names added, `skipped` left set) is treated as recorded in the day view, the AWK file and the sheet.
     - The trigger clears `skipped` on `empty`.
     - A skipped group is not a gap and is not in the calendar's open count.
     - A skipped group is not in the AWK file, and is in the sheet as «nicht erfasst».
     - A skipped group is in `not_recorded`.
     - A Leitung on a skipped group pays.
     - v1 shows it with `empty: false`.
     - A coach gets `/me/tasks` on v2, and v1 still answers 403.
     - `catchUp`: the earliest start of the active courses, archived and ended courses ignored, the season fallback (also a changed setting), the 400-day floor, and 14 days without it. Fixed `now`, no real clock.
3. **API: password rule and platform users** (coder-api, Sonnet; plus `security`).
   - Owns: `password.ts`, `apps/api/src/data/common-passwords.txt` (sources and licences on its first lines), `auth.ts` (`acceptInvite`, the 128 limit on both versions, `password_weak` on v2 only), `platform.ts` (`GET /platform/users` and its audit line), `features.ts` (v2 route map), `test/auth.test.ts`, `test/platform.test.ts`.
   - Check also: `node tools/licence-check.mjs`.
   - Tests:
     - each `reason`;
     - «schatz2024!!» is `common`;
     - 128 and 129 code points, on v1 and v2;
     - NFKC;
     - a passphrase containing the first name passes, while «Lea.Zimmermann2024» for Lea Zimmermann is `personal`;
     - v1 answers `validation`;
     - the users list across two clubs, with an orphaned account, a `verify_email` link that is not `invited`, a participant-only person left out, and keys equal to the contract;
     - one audit line per call;
     - 403 for a caller who is not a platform admin.
4. **Web** (coder-web, Sonnet; plus `swiss`).
   - Owns: new `PlatformUsers.tsx` (one fetch per visit), `PlatformShell.tsx` navigation, `auth.tsx` (rule text, reasons, code-point length), the name fields in the Personen, Turner:innen and platform dialogs («Nachname fehlt»), `Anwesenheit.tsx` and `attendance.ts` (third state, «Kalender | Offen», no cutting of names), `TrainingCard.tsx`, the types, and their tests.
   - Check: `pnpm test`, `pnpm build`.
5. **Android** (coder-android, Sonnet; plus `swiss`).
   - Owns: `AnwesendScreen.kt`, `logic/Attendance.kt` and its test, `PlanScreen.kt`, and the regenerated client: the third state, the «Offen» list, the name display.
   - Check: `pnpm android:test`.
6. **iOS** (coder-ios, Sonnet; plus `swiss`).
   - Owns: `AnwesendCards.swift`, the attendance screen, `PlanSheets.swift`, the regenerated client, and the same tests as Android.
   - Check: `pnpm ios:test`.
7. **Privacy documents** (privacy, Sonnet), in the same push as pull request 1.
   - `docs/privacy/data-inventory.md`: rows `person.first_name, last_name` and `attendance_group.skipped`; note on `person.name` that it is the derived display name.
   - Bearbeitungsverzeichnis B1 (members: first and last name), B3 (attendance: the «nicht erfasst» state) and A1 (platform: the cross-club account list and its audit line).
   - Datenschutzvereinbarung §2 (name data: first name, last name, display name).
   - ADV §4.2 (attendance data). Also close the existing gap there: the `empty` flag was never listed.
   - Threat model §7 (metadata: `skipped`).
   - Note in the privacy docs that the password name check is a pre-phase-4 shortcut.
   - Check: `zensical build --strict`.
8. **Threat model** (security, Opus).
   - `docs/security/threat-model.md`:
     - T10/T11: password rule, local list, reason only on v2;
     - §7: the cross-club account list for platform admins and its audit line;
     - T17: the `SECURITY INVOKER` display-name trigger and its club scope.
   - Check: `zensical build --strict`.
9. **Docs** (docs, Haiku): this record in the `mkdocs.yml` nav and `docs/api.md`, plus the release note on «Lea Z.». Check: `zensical build --strict`.

## Decided by Noah

2026-12-11:

1. Password minimum: the `passwordMinLength` default stays 10, and the setting does not change.
2. Pay: a saved Leitung on a «nicht erfasst» training counts as an Einsatz.
3. Catch-up window: the whole current J+S course, back to its start. Without a course, the current season (the architect's choice, decision 5).
4. Display names are derived only: not editable, no nicknames. Whether a person can edit their own first and last name is out of scope.

2026-12-12:

5. Plattform › Benutzer shows e-mail, clubs with highest role and login status only, sorted by e-mail.
6. Opening the list writes a `platform_audit` line with the actor and no content.
7. This record's migrations ship before ADR 0015's. Numbers are the highest applied plus one at merge, never filling a gap.

## Consequences

- Every screen keeps reading `name`. Only admin lists, exports, the NDS import and mails learn the two new columns.
- A new person can change the names of others in the club («Lea» becomes «Lea Z.»). Old log lines keep the name they were written with.
- Four triggers (three on `person`, one on `attendance_group`) and one function in the core schema until phase 4; the row trigger for splitting names goes at the v1 contract step.
- Coaches can close any gap, by recording it or by marking it «nicht erfasst». The J+S preview still warns about the latter.
- Platform admins get one cross-club list, and each opening is logged.

## Alternatives

- Display name computed on every read: every query that selects `p.name` (about 50) would change. Rejected.
- Display name computed in TypeScript and called from every write path: eight call sites, easy to miss one, and the migration would need a copy in SQL. Rejected in favour of the trigger.
- A `SECURITY DEFINER` function that sees every club: it would bypass row-level security for a job that needs one club. Rejected.
- A free nickname as the display name: it needs its own uniqueness check and editing UI. Rejected by Noah.
- `first_name NOT NULL` without a default in the expand step: the previous tag could no longer create people, so a rollback would break. Rejected after the reliability review.
- A CHECK `NOT (empty AND skipped)`: the previous tag's saves would fail on a skipped group. Rejected in favour of the trigger.
- `attendance_group.state` enum replacing `empty`: touches every `empty` reader and the frozen v1 field for the same behaviour. Rejected.
- «nicht erfasst» as `empty`: falsely tells J+S and the sheet that nobody came. Rejected.
- Have I Been Pwned range API for breached passwords: a network dependency and a third party in the set-password path. Rejected in favour of a bundled list.
- Checking old passwords at login and forcing a change: needs a change-password route and screens on three platforms. Rejected.
- Hashing the NFKC form: changes the hash of existing non-ASCII passwords. Rejected; NFKC is used for comparisons only.
- A 12 or 15 character minimum: rejected by Noah. The list and the rule about personal words carry the strength.
- Names, last login and creation time in the platform user list: rejected by Noah. The per-club members list still shows names.
- Paging and server search for platform users: the data is small. Rejected until the size in decision 1.
- A new endpoint for the catch-up list: `/me/tasks` already returns that list. Rejected.
- A `days` or `from` parameter for the catch-up window: the client does not know the course start, and plain coaches cannot read courses. Rejected for the `catchUp` flag.
- A fixed 62 days: the window would end in the middle of the course. Rejected by Noah.
- Changes in v1 (`api/openapi.yaml`): v1 is frozen (ADR 0014). Rejected.
