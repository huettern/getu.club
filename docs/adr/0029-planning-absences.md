# ADR 0029: Recurring regular coaches, group closures and planned participant absences

Status: accepted (2026-12-30, decision 4 amended 2026-12-31, stealth phase: Noah's standing approval of 2026-12-23) · Date: 2026-12-30 · Deciders: the maintainers · Builds on: [ADR 0001](0001-object-model.md), [ADR 0020](0020-encryption-schema.md) · Reviews needed: privacy, security, reliability (in the final v1 review)

## Context

- `regular_coach` applies every week. Groups whose coaches take turns need many manual assignments.
- A calendar entry covers everything, one training or one hall, but not a single group.
- Attendance accepts no future date, so a gymnast's announced absence has no place.

## Decision

### 1. Recurrence of a regular coach

`regular_coach` gets `every_weeks` (1 to 52, default 1), `starts_on` and `ends_on` (both nullable). A coach is due on a date of the training time when the date lies in `starts_on`..`ends_on` and

`(Monday of the date − Monday of starts_on) / 7` is divisible by `every_weeks`.

- Weeks are counted, never read from the week number: 2026 has 53 weeks, so «even weeks» would flip at New Year. Holidays do not shift the count.
- `every_weeks` above 1 needs `starts_on`, because the count needs an anchor.
- Existing rows stay weekly. A request without the new fields keeps what is stored, so an older client cannot reset a rule by saving the list.
- Two coaches who take turns are two rules whose start dates are in different weeks. When nobody is due and the group needs a coach, the slot is open.
- One rule per group, time and person. Rejected: a full iCalendar RRULE (several weekdays, «first Friday»); a training time already fixes the weekday.

### 2. Calendar entries for single groups

`calendar_entry_group (entry_id, group_id)` limits an entry to groups. An entry has at most one kind of scope: training, facility or groups.

- A `no_training` entry with groups skips those group sessions only: no row, no slot, no clash, and the rotation does not advance.
- When every active group of a training is skipped, the date counts as closed for the training and no empty session is created.
- «An Regeln anpassen» (`rebuild`) removes an existing group session of a skipped group, unless it is edited, recorded, or has a claimed or assigned slot; then it is `kept`. «Nur Lücken füllen» (`fill`) changes nothing that exists.
- Version 1 has no field for groups. `GET /plan` of version 1 sends such an entry with `noTraining: false`, so old apps show a note instead of a closed day.

### 3. Planned absences of participants

`participant_absence (person_id, date, kind)` with `A` (absent) and `E` (maybe). Every coach may write it for every active participant, as with attendance.

- It is a table of its own: `absence` belongs to coaches, releases their slots and feeds the generator, and one person can be both.
- It is a hint. Attendance, its counts, the J+S and NDS export and pay never read it.
- Clients show it on the training day and in the attendance list. «Alle» leaves out whoever is announced as absent.
- Rows are deleted 90 days after their date: once attendance is recorded they have no use.

**Data class:** `structure`, plaintext by member id, as `absence` and `participation` (threat model §7). The server sees that a member id is announced as absent on a date, not the name. No reason can be entered: a reason could be health data. Rejected for now: sealing the entries as `attendance_group.present_ct` is, which would need a merge rule for concurrent edits of a list in three clients.

### 4. Coach overview

Web only, for head coaches, from `GET /plan` and `GET /people`. Days are rows. Two views:

- **«Nach Gruppe»**, the default: groups as columns. A cell names the coaches of the group session and shows «Offen» for each open slot. One column per coach left most cells empty.
- **«Nach Person»**: coaches as columns.

Assigning uses `PUT /coach-slots/{id}/assignee` with its conflict check. No new route.

## Consequences

- Migration `058_planning_absences.sql` only adds; the server before it keeps working on the new schema.
- Regular coach rules and calendar entries are edited in the web only (ADR 0005, ADR 0006). The apps show their effect in the plan.
