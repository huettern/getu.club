# ADR 0012: Text the server writes (audit log, mail, push, feedback)

Status: accepted (2026-12-27, stealth phase: Noah's standing approval of 2026-12-23) · Date: 2026-12-03, made buildable 2026-12-27 · Deciders: the maintainers · Reviews needed: security, privacy, reliability (in the final v1 review)

## Context

The server composes German sentences that contain names and club words, and stores or sends them in plaintext:

- `audit_log.text`/`actor` («Person «Name» angelegt (Leitung)», «Login «x@y» nach 5 Fehlversuchen gesperrt»), `attendance_log.text`, `platform_audit.text`, built with `nameOf`, `sessionLabel`, `groupSessionLabel` in `audit.ts`.
- `mail_outbox.subject/text_body/html_body`: invites («<Vorname> hat dir ein Login … eingerichtet»), reset and verify mails with the recipient's name; bodies are kept after sending.
- Push: «Anwesenheit / 3 Anwesenheiten offen», «Leitung gesucht / Heute haben 2 Gruppen keine Leitung» (no names today, good) through FCM and APNs.
- `feedback.text`, `page_title`, `client`, and an optional `screenshot` (PNG/JPEG of the user's screen), readable by platform admins across clubs (`/platform/feedback`, `/feedback-export`).

After the contract release (ADR 0020 pull request 11) the server holds no person names and no club words, and these logs would otherwise be the largest plaintext leak. Two values that ADR 0020 seals also leak through `detail` today: the pay rates (`pay.rates`, class `js`) and who was present on a date (`attendance_log.detail.added`, `removed`, class `personal`).

## Decision

1. **Audit and attendance logs are structured.** `audit_log` stores `person_id` (who acted), `area`, `action` and `detail`; `attendance_log` stores `person_id`, `group_id`, `date` and `detail`. `detail` holds ids, codes, counts, dates and changed field names, never a name, an address, an amount or free text. The client renders the sentence with names from the lists it opens. Details: «Audit log» and «Attendance log».
2. **Platform audit** keeps its text, because it describes platform actions on platform metadata (club created, admin added, grant opened). It names clubs and e-mail addresses, never a person's name; `actor` is the acting account's e-mail address.
3. **Mail** carries no name at all, the recipient's included: the greeting is «Hoi». The invite says «Ein Vereinsadmin hat dir ein Login für GeTu.club eingerichtet». The club's name may appear (`meta`). A sent or failed mail is deleted 7 days after its last attempt, the whole row: nothing reads an older one. This replaces «Hoi <first_name>» in [ADR 0016](0016-walk-follow-ups.md).
4. **Push**: fixed texts and counts only (as today), or a body sealed to the device key (crypto spec §8) when a message needs content. Never a name in the clear.
5. **Feedback** is sealed to the platform's feedback key after a visible notice; screenshots are opt-in: [ADR 0024](0024-support-grants.md) decision 5.
6. **Lockout entries** never hold the tried login. The entry in a club's log names the member of that club whose account was locked (`detail.personId`), because clients can resolve a member id and no list of the club carries account ids. An unknown login writes no entry (as today). Note (2026-12-31): since then `GET /people` (v2) also returns `accountId` to club admins ([ADR 0020](0020-encryption-schema.md)), so their list does carry account ids; the decision stands.
7. **On the platform an account is named by its e-mail address** (`account.email`, `meta`), never by a person's name: no platform page holds a club key.
    - `Backup.person` is the e-mail address of the platform admin who started a manual backup. The property and its type stay; the file name already carries the account id.
    - `PlatformFeedback.person`: the contract release answers null on `/platform/feedback` and `/feedback-export`. The platform sees the club, not the sender; it replies through the feedback mail's `Reply-To`. The club's own `GET /feedback` keeps the sender's id, which club admins resolve. ADR 0024 does not cover this property.
    - `accountName` in `clubs.ts` returns `COALESCE(email, username)`. That also covers `PlatformAdmin.name`, `platform_audit.actor` and `account_name` in the support access log (ADR 0024 decision 3).

### Audit log

`audit(c, who, area, action, detail)` loses its `text` parameter. `who` is the user, or `platform` (a platform admin or the command line) or `system` (mail worker, backup timer, lockout); for the last two it writes `person_id` null and `detail.by`.

Person column: `personId` resolved, with `detail.actingPersonId` (the person acted for, [ADR 0025](0025-acting-person.md) decision 6) as «N als P»; any action done while acting carries that key; `by: platform` → «Plattform»; `by: system` → «System»; none of them → «Gelöschte Person».

Keys marked + are new; the others are written today. `fields` is the list of changed request field names without `…Ct` and `…Bidx`; the client translates them with the `FIELDS` dictionary that moves from `audit.ts` to the web, and shows an unknown one as it is. T, G, H, P stand for the resolved training, group, facility and person.

| Action | `detail` | Sentence |
|---|---|---|
| `session.create` | `sessionId`+, `trainingId`+, `date`+ | Termin «T» 13.11.2026 angelegt |
| `session.update` | `sessionId`, `trainingId`+, `date`+, `fields`+ | Termin «T» 13.11.2026 geändert: Beginn, Halle |
| `group_session.update` | `groupSessionId`, `trainingId`+, `groupId`+, `date`+, `fields`+ | Gruppentermin «T» · G · 13.11.2026 geändert: Geräte |
| `slot.add`, `slot.remove` | `groupSessionId`, `trainingId`+, `groupId`+, `date`+ | Leitungsplatz zu «T» · G · 13.11.2026 hinzugefügt / Leitungsplatz von … entfernt |
| `slot.assign`, `slot.unassign` | `slotId`, `personId` (+ on unassign), `trainingId`+, `groupId`+, `date`+ | «P» in «T» · G · 13.11.2026 eingeteilt / «P» aus … ausgetragen |
| `slot.until` | as `slot.assign`, `until`+ (`HH:MM` or null) | Leitung von «P» in «T» · G · 13.11.2026 bis 19:30 / … ohne Endzeit |
| `plan.generate` | `from`, `to`, `mode`, `summary` | Plan generiert: 01.08.2026 bis 31.12.2026 (fehlende Termine ergänzt / an die Regeln angepasst): 12 neu, 3 überschrieben, 1 entfernt |
| `hall.create`, `hall.update` | `hallId` (+ on create), `fields`+ on update | Halle «H» angelegt / geändert: Geräte |
| `training.create`, `training.update` | `trainingId` (+ on create), `fields`+ on update | Training «T» angelegt / geändert: Name |
| `training_time.create` | `trainingId`, `weekday`+, `startTime`+, `endTime`+ | Trainingszeit (Montag 18:00–20:00) zu «T» hinzugefügt |
| `training_time.update`, `training_time.delete` | `timeId`, `trainingId`+, `fields`+ on update | Trainingszeit von «T» geändert: Beginn / entfernt |
| `group.create` | `groupId`, `trainingId`+ | Gruppe «G» zu «T» hinzugefügt |
| `group.update` | `groupId`, `fields`+ | Gruppe «G» geändert: Stufe |
| `group.regular_coaches` | `groupId`, `count`+ | Stammleitung von Gruppe «G» geändert (2 Einträge) |
| `calendar.create`, `calendar.update`, `calendar.delete` | `entryId`, `from`+, `to`+ (after the change; of the deleted entry), `fields`+ on update | Kalendereintrag 01.02.2027 bis 14.02.2027 angelegt / geändert: Bezeichnung / entfernt |
| `calendar_feed.create`, `calendar_feed.update`, `calendar_feed.delete`, `calendar_feed.sync` | `feedId`, `fields`+ on update, `entries` (`keep`, `delete`) on delete; never the link or the name | Kalender abonniert / Kalender-Abo geändert: Link / Kalender-Abo entfernt, Einträge behalten / Abonnierter Kalender aktualisiert |
| `person.create` | `personId`, `roles`+ | Person «P» angelegt (Hauptleitung, J+S-Coach) |
| `person.update` | `personId`, `fields`+, `roles`+ and `loginLocked`+ when changed | Person «P» geändert: Name, E-Mail, Rolle (Leitung), Login gesperrt |
| `person.delete` | `personId`+ | Person «P» entfernt while the row stays; else Eine Person entfernt |
| `person.reset`, `invite.create`, `invite.revoke` | `personId` | Passwort von «P» zurückgesetzt, neuer Einmal-Link erzeugt / Einmal-Link für «P» erzeugt / widerrufen |
| `person.js_import` | `count` | J+S-Nummern eingelesen: 12 gesetzt |
| `gymnast.create` | `personId`, `groupId` | Turner:in «P» in «G» angelegt |
| `gymnast.move` | `personId`, `from`, `to` (group ids or null) | Turner:in «P» von «G» nach «G» verschoben (null: «–») |
| `gymnast.archive` | `personId`, `archived`+ | Turner:in «P» archiviert / wiederhergestellt |
| `js.course.create`, `js.course.update`, `js.course.archive` | `courseId`, `archived`+ on archive | J+S-Kurs angelegt / geändert / archiviert / wiederhergestellt |
| `js.course.function` | `courseId`, `personId` | Funktion von «P» in einem J+S-Kurs geändert |
| `js.export` | `courseId`, `from`, `to`, `lines`, `format` where known | J+S-Kurs exportiert (01.08.2026 bis 31.12.2026) |
| `club.create` | `slug` | Verein angelegt |
| `club.logo_set`, `club.logo_delete` | `type`, `bytes` / – | Vereinslogo geändert / entfernt |
| `settings.update` | `keys` | Einstellungen geändert: Vereinsname |
| `season.update` | `from`, `to` (`startMonth`, `startDay`) | Saisonbeginn geändert: 1. August zu 1. September |
| `pay.rates` | `fields`+ (`leiter`, `hilfsleiter`, `fahrt`), never the amounts | Ansätze geändert: Leitung, Fahrt |
| `escrow.on`, `escrow.off` | – | Hinterlegung des Wiederherstellungsschlüssels bei der Plattform eingeschaltet / ausgeschaltet |
| `roster.sheet_release` | – | Neuer Schlüssel mit dem Vereins-Wiederherstellungsblatt freigegeben |
| `backup.auto` | `ok` | Automatische Sicherung: erfolgreich / fehlgeschlagen |
| `sessions.logout_all` | `removed` | Alle anderen Sitzungen abgemeldet (4) |
| `acting.start`, `acting.end` | `actingPersonId` | Handelt als «P» / Ansicht als «P» beendet |
| `acting.write` | `method`, `route`, `params` (ids and dates), `actingPersonId` | by `route`: Abwesenheit geändert (`absences`), Hinweis geändert (`hints`), Liste geändert (`element-lists`), Wettkampf geändert (`/contests…`), Anwesenheit gespeichert (`/attendance…`); else `method` and `route` |
| `auth.lockout` | `personId`+, `failures`, `lockMinutes` | Login von «P» nach 5 Fehlversuchen für 15 Minuten gesperrt |
| `mail.failed` | `mailId`, `kind`+, `attempts`+ | E-Mail (Einladung) konnte nach 4 Versuchen nicht gesendet werden |
| `mail.verify_queued`, `mail.invite_queued`, `mail.reset_queued`, `mail.member_queued` | `personId` | E-Mail-Bestätigung an «P» / Einladung an «P» / Passwort-Link an «P» / Hinweis auf die Mitgliedschaft an «P» in die Warteschlange gestellt |
| `email.confirmed`, `password_reset.requested` | – / `personId` | E-Mail-Adresse bestätigt / «Passwort vergessen» angefordert, Link gesendet |
| `elements.import` | `created`, `changed`, `withdrawn`, `restored` | Elemente importiert: 3 neu, 1 geändert, 0 zurückgezogen, 0 wiederhergestellt |
| `abbreviations.update` | `count` | Abkürzungen geändert (40 Einträge) |
| `list.create`, `list.delete` | `listId`, `kind`+ (`routine`, `list`) | Liste angelegt / Übung gelöscht |
| `hint.delete` | `hintId`, `elementId`, `authorId` | Hinweis von «P» zu Element 123 gelöscht |

An unknown action shows its code.

What does not resolve:

- A deleted person is «gelöschte Person» without quotes. Its random id stays in `detail` and leads to nobody, so erasing a person needs no manual step on the log any more.
- Trainings, groups and facilities are archived, never deleted, so they resolve. A missing one is «gelöschtes Training», «gelöschte Gruppe», «gelöschte Halle».
- Calendar entries are named by their dates, element lists and J+S courses by their kind. No lookup, so a deleted one reads the same, and a club admin without `js_coach` cannot read courses anyway.
- Sessions, group sessions and slots can be deleted by a plan rebuild; that is why their entries carry training, group and date.

### Attendance log

The presence of a person is sealed (`attendance_group.present_ct`), and after the contract release the server receives only a list it cannot read and its count. So the log says how many were present after a save, not who was added or removed. Leaders and drivers stay ids, like the rows they describe (ADR 0020 decision for Noah 1).

Both kinds carry `actingPersonId` when saved while acting; the sentences with P then read «N als P», as in the change log (the Fahrt sentence names no actor).

`detail` of a group entry: `present` (only when the save changed the group's attendance), `empty`, `skipped`, `leaders` (person ids, only when the Leitung changed). Of a Fahrt entry: `drivers` (person ids).

| Fields | Sentence (parts joined with «; ») |
|---|---|
| `present` above 0 | P hat G erfasst: 12 anwesend |
| `present` 0, neither `empty` nor `skipped` | P hat die Erfassung von G aufgehoben |
| `empty` | P hat G als «Kein Training» erfasst |
| `skipped` | P hat G als «Nicht erfasst» markiert |
| `leaderIds` | P hat die Leitung von G auf L1, L2 gesetzt / entfernt |
| `driverIds` | Fahrt: D1, D2 / Fahrt: keine Fahrt erfasst |

### Which clients

- Change log (`GET /audit`): web only (`SystemAdmin.tsx`). Android and iOS generate the types and never call it: no work.
- Attendance log (`AttendanceDay.log`): web, Android and iOS, each with a `logSentence`.
- Platform log: web, shows the server's text: no work.

### Contract

In `api/v2/core.yaml` and `platform.yaml` with this record; only additions, deprecations and descriptions. Requests do not change.

- `AuditEntry.actor` and `text`: deprecated, always empty. `detail` described and classed.
- `AttendanceDay.log[]`: new `present`, `leaderIds`, `driverIds`, `actingPersonId`. `added` and `removed` deprecated and always empty; `leaders`, `drivers` and `text` deprecated and built from the ids when the day is read, for apps that do not know the new fields.
- `/audit.csv` deprecated.
- `Backup.person`, `PlatformAdmin.name`, `PlatformAuditEntry.actor`: descriptions only.

## Data classes

| Column or field | Class | Note |
|---|---|---|
| `audit_log.detail`, API `AuditEntry.detail` | structure | was personal; ids, codes, counts, dates, field names; also the acting role codes a person got, which are `meta` in `person.roles` |
| `attendance_log.detail` | structure | was personal; count and ids of leaders and drivers |
| API `AttendanceDay.log[].present` | structure | as `attendance_group.present_count` |
| API `AttendanceDay.log[].leaderIds`, `driverIds` | structure | as `attendance_leader.person_id`, `attendance_driver.person_id` |
| API `AttendanceDay.log[].actingPersonId` | structure | as `attendance_log.detail.actingPersonId` |
| `audit_log.actor`, `audit_log.text`, `attendance_log.text` | structure | always empty from `053` on; dropped by the contract release |
| `mail_outbox.*` | meta | was meta / personal; no names, rows deleted 7 days after the last attempt |
| `platform_audit.actor`, `text`; API `Backup.person` | meta | e-mail addresses and club names |

`docs/privacy/data-inventory.md` takes these rows in the server pull request. The record of processing loses «Namen in Protokolltexten» and the manual erasure step.

## Migration: expand, migrate, contract

**`053_log_ids.sql`** (core):

1. `DELETE FROM audit_log; DELETE FROM attendance_log;` The old rows cannot be converted: many have no ids, and their texts, `detail.leaders`, `detail.added` and the pay amounts are what must go.
2. `audit_log.actor`, `audit_log.text` and `attendance_log.text` get `DEFAULT ''`; the server stops writing them. Class comments for these and both `detail` columns.
3. `platform_audit` keeps its rows without names: `actor` becomes the account's e-mail (else username), «Gelöschtes Konto» where the account is gone and the actor is not the command line or the system; the texts of `member.add`, `member.update` and `member.remove` become «Mitglied hinzugefügt», «Mitglied geändert», «Mitglied entfernt»; `club.create` loses «, erster Admin: …».

**What this destroys, for good:** the change log and the attendance «Verlauf» of every club up to this release (production: testers only). Attendance, plan, people and the platform log stay. Backups taken before it keep the old rows until `backupKeepDays` has passed.

| Step | Ships in | Schema | Wire | Released apps see |
|---|---|---|---|---|
| Expand and migrate | the next server release, server and web together | `053` | new log fields, old ones empty or built on read | builds without the new fields show the server's `text` («Lea · Tu 1: 12 anwesend») in the «Verlauf»; a web tab opened before the release shows an empty «Was» column until it is reloaded |
| Apps | the next Android and iOS builds | none | none | the sentences above |
| Contract | ADR 0020 pull request 11 (R3) | its `<m+3>` also drops `audit_log.actor`, `audit_log.text`, `attendance_log.text` | the removals below | below the minimum: 426 |

Rollback: `053` only relaxes columns, so the previous tag runs on it. It would write names again; after rolling forward, the two `DELETE` lines of `053` are run once more by hand.

## What the contract release may drop

ADR 0020 pull request 11 waits for nothing here once the pull requests below are in. As a result of this record it may drop:

- `GET /audit.csv`, in v2 and on the server. `GET /platform/audit.csv` stays: its text is platform metadata.
- `AuditEntry.actor`, `AuditEntry.text`; `AttendanceDay.log[].text`, `added`, `removed`, `leaders`, `drivers`, and the names in `by` and `group`.
- `PlatformFeedback.person` is answered as null (decision 7).
- Five more names the server cannot produce after R3, which ADR 0020 does not list one by one: `Me.name` (the client opens its own entry of `GET /people`; before a club is chosen it shows the e-mail address), `PlatformMember.name` (the e-mail is next to it), `PlatformClub.admins[].name` (becomes the e-mail address), `name` in `GET /platform/accounts` (the caller typed the e-mail), and `name` in the answer to `GET /auth/invites/{token}` (the page greets with «Hoi»).

## Pull requests

In this order; 1 and 2 are pushed together, because the web shows an empty log without 2.

1. **Logs and mail on the server** (coder-api, Sonnet). Owns `apps/api/migrations/053_log_ids.sql`; `audit.ts` (signature; `nameOf`, `sessionLabel`, `groupSessionLabel`, `FIELDS`, `clubActor` go, one helper returns `trainingId`, `groupId`, `date` of a group session) and every `audit(` call; `people.ts` (`updatePerson` returns the `detail` or null, `removePerson` no name); `clubs.ts` (`accountName`), `platform.ts` (platform texts with the e-mail address); `attendance.ts` (log rows and the read); `mail.ts` (`linkMail` without `name`; `purgeMail(pool, now)`: `DELETE FROM mail_outbox WHERE status <> 'pending' AND last_attempt_at < now - 7 days`), `server.ts` (hourly on the owner connection, next to `purgeClosedAcceptances`); `auth.ts` (invite intro, lockout); tests, `test/class-comment-allowlist.txt`, the two v1 attendance goldens (their `log` only), the inventory rows. Leaves `feedback.ts` alone (ADR 0024 pull request 3). Check: `pnpm stack:test-db && pnpm test`, `pnpm build`; tests: after the write routes have run, no `detail`, mail body or `platform_audit.text` contains a name of the seed's people, groups, trainings or facilities; a lockout entry holds no typed login; `pay.rates` holds no amount; an attendance save logs the count and no id of a present person; a sent and a failed mail go after 7 days, a pending one stays; the migration test for `053`.
2. **Logs in the web** (coder-web, Sonnet; `swiss`). Owns `apps/web/src/SystemAdmin.tsx`, new `apps/web/src/audit.ts` (`auditSentence(entry, names)` and the field dictionary) with its test (one case per row of the table, a deleted person, an unknown action), `attendance.ts` (`logSentence`), `Anwesenheit.tsx` (the notice uses `logSentence`; `logKey` from `at`, `by.id` and group id), `api.ts`. «Als CSV herunterladen» walks `listAudit` to the last page with the current filters and builds the file, same columns as `/audit.csv`, a leading `=`, `+`, `-` or `@` escaped as `csv` in `system.ts` does. Check: `pnpm test`, `pnpm build`.
3. **Attendance log on Android** (coder-android, Sonnet). `logic/Attendance.kt` (`logSentence`), `logKey` in `AnwesendScreen.kt`, names by id from the people list, tests. Check: `pnpm android:test`. 4. **On iOS** (coder-ios, Sonnet): `Logic/Attendance.swift`, `Screens/AnwesendView.swift`, tests. Check: `pnpm ios:test`. Both before the contract release.

## Decisions for Noah

Taken by default under the standing approval; each can be reversed before its pull request.

1. **Old log rows are deleted**, not converted. The other answer keeps them with empty text, as entries that say only who and when.
2. **The «Verlauf» no longer says who was marked present or absent**, only how many. Keeping it needs the client to seal the change next to the list (a `people` ciphertext per log row, on three clients); it can be added later without a migration of old rows.
3. **Lockout entries name the member, not the account id** (decision 6): the club cannot resolve an account id.
4. **Mails greet with «Hoi» only.** The other answer sends the first name along with each invite; reset and verify mails could not have one either way.
5. **Whole mail rows are deleted after 7 days**, not only the bodies.
6. **Platform feedback shows no sender**; the other answer is the sender's e-mail address.
7. **Club admins see the e-mail address of the support person** in the support access log, since there is no name to show.

## Consequences

- The club's «Protokoll» page and its CSV render in the client; search by person works on ids, as today.
- A log entry shows today's names, not those of the time: a renamed group is renamed in the log.
- The server keeps no German text about club data except push texts and the short attendance line for old apps, which goes with the contract release.

## Alternatives

- `actor` as a new code column: `detail.by` says the same without a schema or contract change.
- Structured platform audit: its text holds no club data, and there is no key to protect it with.
- A sealed sentence per entry, written by the client: the client could forge the log, and the server's own entries have no author with a key.
- Ids of the people marked present in the log: gives the server the attendance list that ADR 0020 seals.
