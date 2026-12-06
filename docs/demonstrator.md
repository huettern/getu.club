# MVP scope: stack + Trainingsplan

One feature only: the Trainingsplan (training schedule). Everything not listed here is out of scope (elements, knowledge base, jobs/queues, e-mail, pagination).

## Vocabulary

| Club word (UI, German) | Code name | Meaning |
| --- | --- | --- |
| Training | `training` | The recurring unit: name, e.g. "Tu Jugend". Several run in parallel, also overlapping in time. |
| Trainingszeit | `training_time` | A weekly rule of a training: weekday (1 = Monday), start, end, hall. No validity range. |
| Gruppe | `training_group` | Belongs to exactly one training. Level, `coachesNeeded`, discipline rotation (ordered codes) and how many per session. |
| Stammleiter | `regular_coach` | A person who regularly coaches a group at one training time. |
| Kalender | `calendar_entry` | A date range with a label (holidays, events); optionally "no training", optionally for one training only. |
| Termin | `session` | One training on one date: start, end, hall, status. Generated from a training time, or a one-off (no training time). |
| Gruppentermin | `group_session` | One group within a session: disciplines, status, coach slots. |
| Leiterplatz | `coach_slot` | Belongs to a group session; open or filled; several per group session. |
| Turner:in | `person` with role `gymnast` | A gymnast: a person with `gymnast_group_id` (package 06). No login unless the same person is also a coach. |
| Anwesenheit | `attendance*` | Which gymnasts were present on a date, per group, plus who recorded it and a change log (package 06). |

UI labels: "Trainingsplan" (the schedule) and "Leiterplanung" (the board of open slots).

## Domain

- **Person**: name, optional login (username + password hash), roles (`coach`, `head_coach`, `admin`, `gymnast`), section (`Tu` or `Ti`). A gymnast is the same record with role `gymnast` and a group (`gymnast_group_id`, `gymnast_archived`); a person can be gymnast and coach/admin at once (package 06).
- **Discipline**: code + name (`Ba` Barren, `Re` Reck, `Bo` Boden, `SSB` Schulstufenbarren, `SR` Schaukelringe, `Sp` Sprung).
- **Session / group session**: see the vocabulary. Unique per (training, date, start time) and per (session, group). `status` is `planned` or `cancelled` on both levels. `edited` is true once a head coach changed the row through the API (PATCH, adding or removing a slot, assigning a coach); claiming and releasing by coaches does not set it.
- **Coach slot**: `person` is null (open, shown on the board) or a person. `origin`: `regular` (from the plan), `claimed` (coach took it on the board), `assigned` (head coach set it), null when open. A person holds at most one slot per group session.
- **Absence**: person + date + kind (`A` absent, `E` maybe).

Dates are plain `YYYY-MM-DD`, times plain `HH:MM`, both meant in Europe/Zurich. Ids are UUIDs.

## Generation: preview, then apply

The schedule is never generated automatically. A head coach edits the rules, previews, and generates for a range (`from` not before today, at most 366 days). The computation is one pure function (`apps/api/src/plan.ts`: rules + existing rows + range in, diff out).

- Expected sessions: every date in the range and every training time of a non-archived training whose weekday matches, unless a `no_training` calendar entry covers it (for that training or for all).
- Expected group sessions: one per non-archived group of the training. Disciplines: the group's `rotation` as a ring, continuing after the last discipline of its most recent earlier planned group session (cancelled group sessions and sessions do not advance it), `perSession` entries. Slots: one `regular` slot per regular coach of that group and time (open instead when the person has an absence `A` that date), padded with open slots up to `coachesNeeded`.
- `mode: "fill"` (default) only creates what is missing. `mode: "rebuild"` also updates existing future rows to the rules: edited rows are kept (reported as `kept`), claimed/assigned slots are kept, regular and open slots are replaced, orphaned generated sessions are removed or, when edited or holding claimed/assigned slots, reported as `conflicts`. One-off sessions are never removed.
- `POST /plan/generate` recomputes the diff in one transaction; if its hash differs from the preview `token` nothing changes and the answer is 409 `preview_stale`.

## Discipline clashes

A group session's disciplines are ordered blocks: the session's duration is split evenly into one block per discipline. Two group sessions clash when they are on the same date in the same hall (`hall` id), both planned (session and group session), and blocks of the same discipline overlap in time; touching block ends do not overlap. Groups of one session and of different trainings are checked alike. The check is the GeTu packet's `clashes` (`packets/getu/plan.ts`), called through the wrapper `findClashes` (`apps/api/src/plan.ts`), which every caller uses:

- Preview: `clashes: [{ date, hall, discipline, from, to, groups: [{ training, group }] }]` for the plan as it would be after applying (existing rows of the range included), counted in `summary.clashes`. `POST /plan/generate` with clashes returns 409 `discipline_clash` and writes nothing, unless the body has `allowClashes: true`.
- `PATCH /group-sessions/{id}`, `PATCH /sessions/{id}` and `POST /sessions` succeed and return `clashes` for that date next to the object.
- `GET /plan`: every `Day` has `clashes` (empty array when none).

## Rules

1. Claim: `UPDATE coach_slot SET person_id = $me WHERE id = $id AND person_id IS NULL` decides the race; zero rows means `slot_taken`. A coach who already holds a slot in a group session whose session overlaps in time on the same date gets `already_coaching` (touching sessions do not overlap). A slot of a cancelled session or group session cannot be claimed (`training_cancelled`).
2. Release: a coach may release their own slot until 48 hours before the session starts (`too_late` after that). A head coach may release or reassign any slot at any time.
3. Setting an absence of kind `A` for a date releases all of that person's slots on that date (no 48 h limit) and returns how many were released.
4. Roles: everything below needs a login. `coach` can read the plan, the board, claim/release, and manage own absences. `head_coach` (or `admin`) can additionally change sessions and group sessions, assign slots, manage the rules (trainings, times, groups, regular coaches, calendar) and generate the schedule; a plain coach gets 403 `forbidden` there. `admin` can additionally create invite links. `gymnast` accounts cannot log in (no username); a person who is a gymnast and also a coach logs in as the coach. Attendance (`/attendance`) is open to every `coach`, `head_coach` and `admin`; managing gymnasts (`/gymnasts` writes) needs `head_coach` or `admin`.

## Login without e-mail

- Username + password. Passwords are stored with `node:crypto` scrypt (salt + hash), never in plain text.
- Session: random 32-byte token in an HttpOnly, SameSite=Lax cookie `getu_session` (Secure when `PUBLIC_URL` is https); only its SHA-256 is stored. 30 days.
- An admin creates an invite link for a person (`POST /people/{id}/invite`). The link (`{PUBLIC_URL}/einladung/{token}`) is shown once to the admin, who passes it on by any channel. Opening it lets the person choose a username (prefilled, changeable only if they have none yet) and a password. Tokens are stored hashed, expire after 7 days, and are single-use. A new invite invalidates older ones for that person.
- Dev seed only: every coach gets username = their key (e.g. `lea`, `marco`) and password `getu-dev`. Never in prod.
- Login attempts: shortcut — no rate limit in the demonstrator; add before exposing to the internet.

## API (prefix `/api/v1`, JSON)

Errors: `application/problem+json` `{ type, title, status, code }` with stable `code` (`unauthenticated`, `forbidden`, `not_found`, `validation`, `invalid_credentials`, `slot_taken`, `already_coaching`, `too_late`, `training_cancelled`, `invite_invalid`, `username_taken`, `preview_stale`, `discipline_clash`). The full contract is `api/openapi.yaml`; this table is the overview of the base endpoints (package 04 adds people, settings, audit, backups and status endpoints there).

| Method and path | Who | Body → Result |
| --- | --- | --- |
| `GET /healthz` | anyone | → `{ status: "ok", env, version }` |
| `POST /auth/session` | anyone | `{ username, password }` → `Me`, sets cookie; 401 `invalid_credentials` |
| `DELETE /auth/session` | logged in | → 204 |
| `GET /me` | logged in | → `Me` = `{ id, name, username, roles, section }` |
| `GET /auth/invites/{token}` | anyone | → `{ name, username, expiresAt, passwordMinLength }` (username null if none yet); 404 `invite_invalid` |
| `POST /auth/invites/{token}` | anyone | `{ username?, password }` (password min `passwordMinLength`, setting) → 200 `Me`, sets cookie; 404 `invite_invalid`, 409 `username_taken` |
| `GET /people` | coach | → `Person[]` = `{ id, name, roles, section, hasLogin }` sorted by name |
| `POST /people/{id}/invite` | admin | → `{ url, expiresAt }` |
| `GET /gymnasts`, `POST /gymnasts`, `PATCH /gymnasts/{id}` | coach / head_coach | Gymnasts and their group (package 06) |
| `GET /attendance?date=`, `PUT /attendance/{date}` | coach | Attendance of a day for all groups; the PUT sends per-group `added`/`removed` deltas (package 06) |
| `GET /groups` | coach | → plain `GroupBase[]` (no regular coaches) |
| `GET /disciplines` | coach | → `{ code, name }[]` |
| `GET /plan?from=&to=` | logged in | → `Day[]`, dates inclusive, max range 62 days (`validation` otherwise) |
| `POST /plan/preview` | head_coach | `{ from, to, mode? }` → `{ token, summary, items, clashes }`, writes nothing |
| `POST /plan/generate` | head_coach | `{ from, to, mode?, token, allowClashes? }` → `summary`; 409 `preview_stale` / `discipline_clash` |
| `POST /sessions` | head_coach | one-off `{ trainingId, date, startTime, endTime, hall }` → `Session` + `clashes` (201), sets `edited` |
| `PATCH /sessions/{id}` | head_coach | any of `{ startTime, endTime, hall, status }` → `Session` + `clashes`, sets `edited` |
| `PATCH /group-sessions/{id}` | head_coach | any of `{ disciplines, status }` → `GroupSession` + `clashes`, sets `edited` |
| `POST /group-sessions/{id}/slots` | head_coach | → `GroupSession` with one more open slot (201), sets `edited` |
| `DELETE /coach-slots/{id}` | head_coach | only an open slot → 204, sets `edited` |
| `GET /coach-slots?state=open&from=&to=` | coach | → `BoardEntry[]` = `{ slot, session, groupSession }` sorted by date, start time, group; cancelled sessions and group sessions excluded; `to` defaults to `from` + 61 days, `from` to today |
| `POST /coach-slots/{id}/claim` | coach | → `CoachSlot`; 409 `slot_taken` / `already_coaching` / `training_cancelled` |
| `POST /coach-slots/{id}/release` | coach (own) or head_coach | → `CoachSlot` (now open); 403 `forbidden`, 409 `too_late` |
| `PUT /coach-slots/{id}/assignee` | head_coach | `{ personId }` (null = open) → `CoachSlot`; 409 `already_coaching`; sets `edited` |
| `GET /me/absences?from=&to=` | coach | → `{ date, kind }[]` |
| `PUT /me/absences/{date}` | coach | `{ kind }` → `{ date, kind, releasedSlots }` |
| `DELETE /me/absences/{date}` | coach | → 204 |
| `GET /trainings` | head_coach | → `Training[]`, the full rule set in one response |
| `POST /trainings`, `PATCH /trainings/{id}` | head_coach | `{ name, pos }` / `{ name, pos, archived }` → `Training` |
| `POST /trainings/{id}/times`, `PATCH`/`DELETE /training-times/{id}` | head_coach | `TrainingTime` fields; deleting keeps the sessions (their `training_time_id` becomes null) |
| `POST /trainings/{id}/groups`, `PATCH /groups/{id}` | head_coach | `{ name, level, coachesNeeded, rotation, perSession, pos, archived, trainingId }` → `Group` |
| `PUT /groups/{id}/regular-coaches` | head_coach | `[{ timeId, personId }]` replaces the list; `timeId` must belong to the group's training, person must have role `coach` → `Group` |
| `GET /calendar?from=&to=`, `POST /calendar`, `PATCH`/`DELETE /calendar/{id}` | head_coach | `{ from, to, label, noTraining?, trainingId? }` → `CalendarEntry` |

Nothing that has sessions is deleted: trainings and groups are archived.

```
Day          = { date, calendar: { label, noTraining }[], absences: { person: {id, name}, kind }[], sessions: Session[], clashes: Clash[] }
Clash        = { date, hall, discipline, from, to, groups: { training, group }[] }
Session      = { id, training: { id, name }, date, startTime, endTime, hall, status, groups: GroupSession[] }
GroupSession = { id, group: { id, name, level }, disciplines: string[], status, slots: CoachSlot[] }
CoachSlot    = { id, groupSessionId, person: { id, name } | null, origin: "regular" | "claimed" | "assigned" | null }
Training     = { id, name, pos, archived, times: TrainingTime[], groups: Group[] }
TrainingTime = { id, trainingId, weekday, startTime, endTime, hall: { id, name } }
Group        = { id, trainingId, name, level, coachesNeeded, rotation, perSession, pos, archived, regularCoaches: { timeId, person }[] }
```

`GET /plan` returns only days that have a session, a calendar entry or an absence. Sessions are sorted by start time, then training position; groups by position; slots with a person first.

## Seed

Two hand-editable files in `seed/`:

- `trainings.json`: the rule set (trainings, times, groups with rotation). A placeholder until the club supplies the real list. Tu group rotations are the ring Ba, Re, Bo, SR, Sp rotated to each group's own start as in the sheet (Tu 1 Bo first, Tu 2 Re, Tu 3 Ba, Tu/Ti Sp), 3 per session, so they start clash-free: "Tu Jugend", "Tu/Ti K5+", "Ti Jugend 1" (Fri 17:15 to 18:45), "Ti Jugend 2".
- `leiterplanung.json`, generated from the club's spreadsheet by `tools/import_leiterplanung.py`: `{ disciplines, groups, people, trainings: [{date, group, disciplines, coaches: [personKey]}], absences, dayNotes, regularCoaches: [{group, weekday, coaches}], calendar: [{from, to, label, noTraining}] }`. The tool also accepts an existing `.json` and re-derives `regularCoaches` and `calendar` only. Group and person keys tie the two files together.

The seed loads the rules, then every sheet occurrence as a session (time and hall from the training time of that weekday) and a group session with `max(coachesNeeded, coaches)` slots: one `regular` slot per listed coach, the rest open. It never calls the generator. Seeding is idempotent: it runs only when the `person` table is empty.

## Environments and the database wall

- `APP_ENV` is `dev`, `test` or `prod` (required).
- Table `app_environment(env text)` holds exactly one row. On start the API (and the seed CLI) checks the marker BEFORE running migrations: if `app_environment` exists and its row differs from `APP_ENV`, it logs a clear error and exits with code 1 without writing anything; if the table is missing and the schema already holds other tables, it refuses the same way (an unmarked, non-empty database). Only an empty database or a matching (or empty) marker is migrated; the marker row is then inserted if absent.
- `SEED_ON_START=true` seeds on start; the seed function throws when the marker is `prod`.
- Tests read `TEST_DATABASE_URL` (default `postgres://getu_test:getu_test@127.0.0.1:54329/getu_test`), set `APP_ENV=test`, and for each test file create a fresh schema or database, run migrations and seed fixtures. Before touching anything, the test setup refuses any database whose `app_environment` marker exists and is not `test`, and refuses when the URL's database name does not contain `test`.
- Local dev database: `postgres://getu:getu-dev@127.0.0.1:54320/getu` (published by `compose.dev.yaml`).
- Non-prod builds of the web app show a small fixed banner with the environment name ("DEV").
