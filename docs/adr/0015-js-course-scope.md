# ADR 0015: J+S course scope, place and leader function

Status: accepted (2026-12-21) · Date: 2026-12-08 · Deciders: the maintainers (approve migrations) · Requirement: [J+S courses: scope, place and leader function](../nds/course-scope.md), reviewed with the J+S coach on 2026-12-07

## Context

- A J+S course (`js_course`) covers **groups** (`js_course_group`) for a period. Attendance is one row per person per **day** (`attendance`, key `date, person_id`), with the recorded flag (`attendance_group`) and the Leitung (`attendance_leader`, with a snapshot of the coach function) per day and group. The AWK export writes the facility name as ORT and only a group's earliest planned session per day.
- The J+S coach accepted the proposals of the requirement as the starting point: R1 option A (a place on the course; the export refuses a course without one and names it), R2 (a course covers weekly training times; participants are the people recorded present in those sessions; attendance per session, existing days migrated), R3 (no rule change), R4 (the leader function per person in the course, falling back to the person's function). Questions 1 to 7 of the requirement stay open (below), apart from the first half of question 6, which R4 settles. The member list keeps today's roster (decision 2), so R2's «participants are the people recorded present» is not the decision.
- Attendance is also recorded on days **without a session** (Wettkampf, Trainingstag, Lagertag: `GET /attendance` lists every group when nothing is planned). Pay counts Leitung and Fahrt on those days, so they must survive the change.
- A training time can be deleted; its sessions keep existing with `training_time_id` set to null. A head coach can move one session (`PATCH /sessions/{id}`); it keeps its training time. A training time has no validity range since `003`: it exists or it is deleted.
- Pay (`pay.ts`) counts one Einsatz per person, date and distinct planned start time on a Training day, so groups with the same start merge; the start is that of the group's earliest planned session of the date. On other kinds of day it counts one Einsatz per person and date.
- v1 is frozen: no new path, field or enum value until it is retired; v1 gets fixes only (ADR 0014 decisions 4 and 11). Released Android builds have the attendance screen and an Admin J+S screen on v1. v2 is written after the move, once, per module (`api/v2/js.yaml`, `api/v2/core.yaml`); the native ports carry the daily tasks only and drop the admin screens.
- Server migrations are frozen until the production release of the move (`031` to `035`, ADR 0014 decision 9). A merged migration is never edited.

## Decision

1. **Attendance per session.** `attendance`, `attendance_group` and `attendance_leader` gain `session_id uuid` (nullable). A row with a session belongs to that session's group session; a row without one is a day row, as today. `date` stays on every row.
    - Keys: `UNIQUE NULLS NOT DISTINCT (club_id, date, session_id, person_id)` on `attendance`, `(club_id, date, session_id, group_id)` on `attendance_group`, `(club_id, date, session_id, group_id, person_id)` on `attendance_leader`; the old primary keys go (a nullable column cannot be in a primary key; `NULLS NOT DISTINCT` needs Postgres 15 or later, compose uses 17).
    - Foreign keys `(club_id, session_id, group_id)` to `group_session` and `(club_id, session_id, date)` to `session` (new unique indexes on both targets), so a row's group is in its session and its date is the session's. No cascade: a session or group session with attendance is never deleted; plan rebuild keeps it and reports it in `conflicts`, like an edited one.
    - Rows never move between sessions. A v2 save names the session, or the day rows, which it may write only when the group has no planned session that date; a v1 save writes to the v1 session (decision 6). A session cancelled after recording keeps its rows (they leave the export, as today). A session created or un-cancelled on a date with day rows leaves those day rows as they are: v2 shows them as their own entry of the group, and they are in no export.
    - Adding a person to a group of a session removes them from every other row of that date whose session overlaps it in time, and from the day rows (touching sessions do not overlap). Rows of cancelled sessions are left out of this rule. A person can so be present at 18:30 to 20:00 in one group and at 20:00 to 21:30 in another. This replaces «present once per date» (decision for Noah 2).
    - The save keeps its `pg_advisory_xact_lock` per date (`attendance.ts`, as plan generation locks), so concurrent saves of one date, the move rule included, run one after the other; the v2 save takes the same lock.
    - Unchanged: `attendance_day` (kind and duration per day; `session.kind` replaces it later, ADR 0001), `attendance_driver` (Fahrt per day), `attendance_log` (date and group; ADR 0012 reworks it).
    - Pay keeps its Einsatz key: person, date and start time on a Training day. The start time comes from the session of the Leitung row when that session is planned; a row of a cancelled session, and a day row, use the group's earliest planned session that date, as today. Migrated data gives the same Einsätze. A leader who leads a second session of the same group at another start time that date gains an Einsatz (decision for Noah 1).

2. **A course covers weekly training times**, stored as values: `js_course_time (club_id, course_id, training_id, weekday, start_time)`, primary key all five, replaces `js_course_group`. A session is in the course when its date is in the course period and its slot is one of the course's times. The slot of a session is the training, weekday and start time of its training time; for a session without one (a one-off, or one whose time was deleted), its own training, weekday and start time. One SQL fragment in `js.ts` defines this and every reader uses it.
    - Values instead of `training_time_id`: deleting a training time would drop its past sessions from the course, or, if refused, block the delete for as long as an archived course covers it. With values, a moved session stays in (it keeps its training time), a one-off at a covered slot is in, and a deleted time's sessions stay in.
    - A **current training time** is a `training_time` row of a training that is not archived, read in the write's transaction. No date is involved (training times have no validity range), so nothing depends on the client's clock. A v2 course create or patch checks only the times it adds: each must be a current training time. Times the course already has pass unchanged (those copied by `<n+1>` from deleted times or one-off slots included), and a patch to `archived: true` skips the check. A v1 `groupIds` write that changes the list sets every current training time of the groups' trainings. Otherwise 400 `validation`, as is another active course with an overlapping period that covers the same time (today's group rule, per time).
    - `PATCH /training-times/{id}` that changes the weekday or start time moves the course rows with the old values, in the same transaction, only when no other training time row of that training still has the old values: insert the new values with `ON CONFLICT DO NOTHING`, then delete the old ones. A moved row that now overlaps another active course with an overlapping period at the new values is 400 `validation` and rolls back; a patch that moves nothing is never refused for an older overlap.
    - Members, as today with the scope by time: the active participants of the groups of the covered trainings, the regular coaches of those groups at a covered time, and everyone recorded present or as Leitung in a covered session in the period. A person who leads is listed as a leader, as today. The roster keeps feeding `missingNumbers`, so people can get their J+S number before they are first recorded, and v1 `GET /js/courses/{id}/people` keeps its meaning.
    - A session that no course covers is in no course export. The v2 export preview counts the planned sessions of its period that no active course covers, only of trainings that some course of the club has ever covered (archived courses included), as a warning only (question 4 stays open).

3. **Place on the course (R1 A).** `js_course.place text` (nullable, 1 to 100 characters, trimmed). The NDS file of a course writes the place as ORT on every Training line, in v1 and v2. A course without a place: v2 refuses its NDS file with 409 `js_place_missing`, and the client names the course in the message; v1, which cannot set a place, writes the facility name as before. The spreadsheet format is not affected.

4. **Export: every covered session.** One activity per date, start time and ORT, today's key (`byKey` in `nds.ts`). Activities are the covered sessions that are planned (session and group session), recorded and not empty, on a day of kind Training, instead of a group's earliest session per day. Leiter/in: the Leitung rows of the activity's group sessions; Teilnehmer/in: the people present there; a person is one line per activity, Leiter/in wins. FUNKTION stays `Leiter/in` for every leader until the NDS form for Hilfsleiter/innen is known (question 6). The club-wide NDS file (`GET /attendance/export`) stays in v1 and v2, per session, with the facility name as ORT.

5. **Leader function per person in the course (R4).** `js_course_function (club_id, course_id, person_id, function)`, primary key `(club_id, course_id, person_id)`, `function` `leiter` or `hilfsleiter`, one row only where the course differs from the person's own function. A saved Leitung copies the function of the person in the active course covering the session, else the person's own function (`person.coach_function`). The snapshot rule stays: a Leitung keeps the function it was saved with (decision for Noah 4). The course member list shows the function in the course.

6. **API version: v2 carries the new fields; v1 keeps its shapes and shows a projection.** Per-session attendance cannot be added to v1: a released client sends a group without a session and could not tell two sessions of one group apart. A place and course functions as new v1 fields would break the freeze for routes that are deleted with v1. So:
    - **v1 session**, per group and date: the earliest session of the group whose session and group session are both planned and that has any row in `attendance`, `attendance_group` or `attendance_leader`; else its earliest planned session; else the day rows. When the group has a planned session that date, rows of its cancelled sessions never appear in v1. When it has none, v1 shows all rows of the group and date (day rows and rows of cancelled sessions), as before, and its adds go to the day rows. For migrated data the v1 session is the earliest planned session, exactly what the export used until now. A later session of the same group is not visible in v1. The v1 session can move back to an earlier session when a v1 save removes the last row of the later one; that is intended.
    - Everything v1 says about a group and date uses the v1 session: the attendance day it shows, the rows its save writes, v1 Tasks (`gaps`), the push reminders and the calendar counts (`open`, `openMine`, `plannedMine`, `recorded`). v2 lists gaps per session.
    - The move rule of decision 1 applies to v1 saves too (decision for Noah 2); rows of cancelled sessions take no part in it.
    - v1 `JsCourse.groupIds` is derived: the non-archived groups of the trainings of the course's times. A v1 create, or a v1 change of `groupIds`, sets the times as in decision 2; a v1 `PATCH` whose `groupIds` equals the derived list leaves the times as they are, so a rename from an old app does not undo a selection made in v2.
    - v1 descriptions say this (contract change of this ADR, in `api/openapi.yaml`); no v1 field, path or enum value changes.
    - v2 (written in the v2 contract pull request of ADR 0014 step 3): `JsCourse` with `times: [{ trainingId, weekday, startTime }]` instead of `groupIds`, and `place` (string, absent when none; in the patch body `place: [string, 'null']`, not required, null clears); `JsCoursePerson.courseFunction` (present only when the course sets one); `PUT /js/courses/{id}/functions/{personId}` with `{ function }` and `DELETE` of the same path to fall back; `JsExportPreview.uncoveredSessions`; problem code `js_place_missing`. Attendance: one `groups` entry per planned group session with `sessionId`, plus one without `sessionId` for a group's day rows; the same in the save body.
    - **Amendment (2026-12-22, v2 contract): attendance per session is opt-in on v2.** v2 and its Android build are released before this ADR's release (M2.2 ships from the commit before `042`), and those builds key attendance by group: two entries of one group would merge their diffs into wrong saves. So `GET /attendance`, `PUT /attendance/{date}`, `GET /attendance/calendar` and `GET /me/tasks` take `perSession` (boolean query, default false). With it: per session as above, plus `readOnly` on the entries a save may not name (a cancelled session's, and day rows beside a planned session); without it: the v1 projection, with `sessionId` added as information, and a `sessionId` in the save body is 400 `validation`. `Tasks` entries gain `sessionId` and `startTime` in both modes. The J+S routes change without opt-in: only the web uses them, and it deploys with the server.

7. **Data classes** (a `COMMENT ON COLUMN … IS 'class: <class>'` on each, ADR 0001 decision 4):

    | Column | Class | Why |
    |---|---|---|
    | `attendance.session_id`, `attendance_group.session_id`, `attendance_leader.session_id` | structure | id of a session; the rows keep their own classes |
    | `js_course.place` | js | free text of a J+S course, sealed with `name` and `nds_number` in phase 4. The requirement proposed structure; privacy confirmed js |
    | `js_course_time.course_id`, `training_id`, `weekday`, `start_time` | structure | ids, a weekday and a time, as `js_course_group` was |
    | `js_course_function.course_id` | structure | id |
    | `js_course_function.person_id`, `function` | js | who leads in which J+S course and as what, like `person.coach_function`; sealed per course in phase 4 |

    `js_course_group` and its inventory row go.

## Migrations

Numbering: `038` is taken by `request_count_day` (ADR 0014), and ADR 0016's migrations ship first. The two files below are therefore placeholders, `<n>_attendance_session.sql` and `<n+1>_js_course_time.sql`. At merge each gets the highest applied number plus one (never filling a gap), above ADR 0016's.

8. **`<n>_attendance_session.sql`** (core). Adds `session_id` to the three tables and sets it to the group's earliest planned group session of that date (planned session and planned group session, earliest start time; unique, because a group has one session per training, date and start time). No planned one: null, a day row. Then the new keys, the foreign keys and the indexes. `NOTICE` counts the day rows per table. Existing data keeps one row per person and day, so every v1 answer and every export of it stays the same.

9. **`<n+1>_js_course_time.sql`** (core). Adds `js_course.place`; creates `js_course_time` and `js_course_function` with the club pattern (`club_id` default, composite keys with `ON DELETE CASCADE` to `js_course`, `training` and `person`, `ENABLE` and `FORCE ROW LEVEL SECURITY`, `club_isolation`, explicit `GRANT` to `getu_app`); copies the courses; drops `js_course_group`.
    - Copy, with `SELECT DISTINCT`, per course: every training time of the trainings of its groups, and the slot (decision 2) of every existing session in the course period that has a group session of one of its groups. The second part keeps one-offs and the sessions of deleted or changed times in the course.
    - A course cut by group (it covers a group of a training but not another non-archived group of that training that has a group session in the course period) is copied like any other, and gains that group's sessions; `NOTICE` names its id and the training id. No exception: whether such a cut must stay is question 2, and the J+S coach's answer is needed before this release (decision for Noah 3).
    - No further `NOTICE`: the copy covers every session of the course's groups in its period by construction, so no session with attendance is lost.

10. **Expand, migrate, contract.** The database changes in one step per migration, as in ADR 0014 decision 2 (one instance, no old server reads the new schema); expand and contract across releases is kept for the released apps:

    | Step | Ships in | Schema | Wire | Released Android builds see |
    |---|---|---|---|---|
    | Expand | the first server release after the production release of the move, with or before the v2 expand release; nothing before it | `<n>`, `<n+1>` | v1 shapes unchanged, projection of decision 6 | the v1 session of each group per date; a person present in two groups of a day; a course listing every group of its trainings |
    | Migrate | the release with pull requests 4 and 5 (one release: the web's J+S page breaks on v2 between them); then the store releases of the v2 apps that send `perSession=true` | none | v2 `js` changed; attendance per session behind `perSession` | no change: v1 builds keep v1, v2 builds before `perSession` get the projection |
    | Contract | the v1 contract step of ADR 0014 decision 3 | none | the projection code goes with v1; the platform minimums (`minAndroidVersion`, `minIosVersion`) rise to the first builds that send `perSession=true`, and v2 answers per session whatever the parameter says | 426 `client_outdated` (v1 builds and v2 builds before `perSession`) |

    `<n>` and `<n+1>` run in one transaction with any other pending file (ADR 0014 decision 5), so a failing start leaves the previous release's schema intact and the previous tag runs. Once they have succeeded, the previous tag cannot run: `js_course_group` is gone and its attendance save conflicts on `(date, person_id)`. The rollback is then the dump restore of ADR 0014 decision 9, allowed only until the next club write; after that, fixes go forward.

## Pull requests

In this order, after the production release of the move. Every migration pull request also gets `security`, `reliability`, `privacy` (rows of `docs/privacy/data-inventory.md` named below) and Noah's approval. Checks: `pnpm stack:test-db && pnpm test`, plus the named golden rule.

1. **Attendance per session** (`api:`; coder-api, Sonnet). Owns `apps/api/migrations/<n>_attendance_session.sql`, `attendance.ts` (v1 projection, move rule, conflict targets, the per-date lock kept), `nds.ts` (`buildAwk` and `buildSheet` per session), `pay.ts` (start time from the row's session), `reminders.ts`, `gaps` and the attendance calendar (the v1 session of decision 6), `planning.ts` (a session or group session with attendance is kept as a conflict), `js.ts` (queries keyed by session; scope still by group), their tests, `apps/api/test/migration.test.ts` (a day row, a cancelled-only day, a group with two sessions on a date). Golden v1 answers unchanged. Tests, one each:
    - v1 session, display equals write target: for a group with two planned sessions where only the later has rows, `GET` shows the later and a `PUT` writes to it; with no rows, both use the earlier;
    - v1 session, gaps follow it: for the same dates, v1 Tasks, the push reminders and the calendar's `open` count report the group by its v1 session only;
    - a session cancelled after recording, no other planned session that date: v1 still shows its rows, the export leaves them out;
    - the earliest session recorded and then cancelled while a later session of the group is planned: v1 shows the later session and not the cancelled rows, v2 still shows them; an add elsewhere leaves them alone;
    - a session created on a date with day rows: the day rows stay and are not shown in v1 (it shows the v1 session), v2 shows both entries;
    - a session un-cancelled on a date with day rows: the same;
    - a person added at 20:00 who is present at 18:30 in another group stays in both; added to an overlapping session, they move;
    - two saves of one date in parallel merge;
    - pay: a leader of two sessions of one group at different start times has two Einsätze; a Leitung row of a cancelled session counts as a day row; migrated rows give the same Einsätze as before;
    - v1 Tasks: one entry per date and group.
    Inventory rows: `attendance_group`, `attendance`, `attendance_leader`.
2. **Courses by training time, place, function** (`api:`; coder-api, Sonnet). Owns `apps/api/migrations/<n+1>_js_course_time.sql`, `js.ts` (session fragment, members, current training times, overlap rule, v1 `groupIds` projection), `nds.ts` (ORT from the place, else the facility), `attendance.ts` (function lookup on save), `rules.ts` (`PATCH /training-times/{id}` moves course rows), their tests (also: a patch of a course holding a time copied by `<n+1>` that is no longer current passes when it adds no time, and archiving that course passes), `apps/api/test/migration.test.ts` (a course cut by group copies with its notice; a one-off, a deleted time's session and a changed time's session in a course period stay covered). Tests also: a time patched while another time keeps the old values leaves the course rows; a time patched onto values the course already has merges; a time of an archived training is refused. Golden: only `js-course-*` may change (the fixture course of one group now covers its training, so its answers gain that training's other groups and their people; the member list keeps its definition); the reviewer checks the diff is that and nothing else. Inventory rows: `js_course.name, nds_number` (add `place`), `js_course_group` (replace by `js_course_time`), new `js_course_function`.
3. **v2 contract** (architect, part of ADR 0014 step 3 pull request 1): `api/v2/js.yaml` and the attendance part of `api/v2/core.yaml` as in decision 6.
4. **v2 routes** (coder-api): the J+S and attendance routes of the v2 contract, `perSession` on the four attendance routes, `js_place_missing`, the course function routes, `uncoveredSessions` (test: a session of a training no course ever covered is not counted). Golden: v2 answers without `perSession` gain only `sessionId`, `readOnly` and the `Tasks` fields.
5. **Web** (coder-web, Sonnet; `swiss` for the text): `JsAdmin.tsx` and `jsCourse.ts` (times picked from the current training times, with one action for all times of a training; place; function per person with a reset; NDS download disabled with a hint while the place is missing; the uncovered-sessions warning), `Anwesenheit.tsx` (one card per group session with its start time, and one for a group's day rows), their tests, on the v2 routes. Check: `pnpm test`, `pnpm build`.
6. **Android and iOS** (coder-android, coder-ios, after 4): the attendance screen, calendar and tasks send `perSession=true`, key entries by group and `sessionId`, show the start time on each card and `readOnly` entries greyed; the save names `sessionId`. No J+S screens. Check: `pnpm android:test`, `pnpm ios:test`.

Outside the code repository: `reliability` adds to `tools/migration-drill.sh` a read-only query, run on the production host before the release, that lists the courses cut by group (decision 9: a course covering a group of a training but not another non-archived group of that training with a group session in the course period; ids only), and runs the drill for this release as for the move (expected v1 diffs: none in attendance, `js-course` answers only for the courses that query lists or that `<n+1>` names). `docs` adds this ADR to the `mkdocs.yml` nav, drops «(draft)» from the course-scope entry, and changes ORT in `docs/nds/reference.md` to the course's place.

## Decisions

Noah accepted all four on 2026-12-21, as written.

1. **Pay.** A leader who leads a second session of the same group at another start time on one date gains an Einsatz (today one row per group and date allows only one). The Einsatz key (person, date, start time) does not change, and migrated data pays the same.
2. **v1 behaviour change.** v1 keeps its shapes, but its content changes: a person can be present in two groups of one day, and the «present once per date» text of `PUT /attendance/{date}` is rewritten. ADR 0014 decision 11 allows v1 fixes only. The risk: a released Android build may assume one group per person per day and show or count such a person wrongly; a v1 save cannot delete the other row, because it only removes what it sends. Keeping the old rule in v1 instead would let an old app's save delete a presence recorded in v2 in a session that does not overlap: data loss.
3. **Courses cut by group.** `<n+1>` copies them and widens them to the whole training. Two courses that today split one training by group both widen to the whole training: they then overlap and count the same people twice, in two NDS files. The drill query lists them on production; each needs the J+S coach's answer to question 2 and a course edit before the release.
4. **Saved Leitungen keep their function.** Setting a course function changes only Leitungen saved afterwards, so pay of past sessions stays as it was, as with the person's function today.

On 2026-12-22 the coordinator accepted, under Noah's standing approval of ADRs, the `perSession` opt-in (platform minimums raised at the v1 contract step) and the refusal of saves to a cancelled session's rows (`readOnly`; un-cancel the session to fix them).

## Open questions

From the requirement, not settled by the review:

- Question 1: the source for ORT matching the course's locality, and whether a course is ever held in two localities.
- Question 2: settled 2026-12-22: the J+S coach approved the course scope by training time as decided here (decision 2, decision for Noah 3).
- Question 3: the J+S coach's use case behind «Trainings instead of participant lists». The web offers all times of a training in one action; nothing else depends on it.
- Question 4: a session no course covers: export, warn or ignore. Until answered: counted as a warning in the preview, not exported.
- Question 5: where the 90-minute limit comes from and whether it applies to every course (R3, no change).
- Question 6, second half: how NDS wants Hilfsleiter/innen in the AWK file; FUNKTION stays `Leiter/in`.
- Question 7: the official AWK specification and template file, to close «To verify» in the [reference](../nds/reference.md), including ORT as the course's place.

For Noah: is there a date by which the club must export a course with the new ORT? It cannot happen before the web's J+S page runs on v2.

## Consequences

- A person who trains in two evening sessions is in both courses on the same day, and every covered session is an activity.
- v1 clients keep working; until the v2 apps ship, a session of a group other than its v1 session can only be recorded on the web.
- The course export takes its ORT from the course, not the facility.
- Two more tables in the J+S module and three keys with a nullable column; every attendance query names the session.

## Alternatives

- R1 B, a locality per facility: a course with halls in two localities would export two places, and the J+S coach chose the course's place. Rejected.
- Course to `training_time_id`: deleting a time drops its sessions from the course, or the delete is blocked as long as an archived course covers it. Rejected.
- Course to whole Trainings (the J+S coach's suggestion): cannot put one training's 20:00 time and its 18:30 time into different courses. Rejected as the model; offered as a shortcut in the web.
- A row per course and session: every generated session must be assigned, and plan rebuild must keep it in step. Rejected.
- Attendance keyed by `group_session_id` only: loses the day rows of Wettkampf, Trainingstag and Lagertag days. Rejected.
- Moving day rows into a session that appears later: guesses which session they meant. Rejected; v2 shows them for a coach to re-record.
- New fields in v1 (place, times, functions, `sessionId`): breaks ADR 0014 decision 11 for routes that go with v1, and old clients could not tell sessions apart. Rejected.
- Migrating day rows to every planned session of the group that date: invents presence in sessions nobody recorded and changes exports already sent to NDS. Rejected.
- v2 attendance per session without opt-in, and the minimum client version raised in the same release: the released v2 Android build would corrupt saves until the store build that understands sessions is out, and that build cannot be released before the server. Rejected.
- New paths for per-session attendance (`/attendance/sessions`): doubles the schemas for what one query parameter selects. Rejected.
- Switching on the `X-Client` version: behaviour hidden from the contract. Rejected.
- `RAISE` in `<n+1>` for a course cut by group: blocks the whole release on a question only the J+S coach can answer; the drill query finds them earlier. Rejected.
